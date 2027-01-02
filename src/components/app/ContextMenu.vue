<script setup>
import { EASE, motionMs } from "../../core/motion.js";
import { vSheet } from "../../lib/sheetSwipe.js";
import { ref, computed, watch, nextTick } from "vue";
import { useBack } from "../../core/back.js";
import { menu, closeMenu, justOpened } from "../../core/menu.js";
import Icon from "../Icon.vue";

// Window places, drawn here (they are only ever menu rows): an item asks with glyph: "left" | "right" | "center".
// An item with icon: null has no icon, only its place, so its label still lines up with the others.
const GLYPH = {
  left: "M5 5h14v14H5zM12 5v14M5 8.5h7M5 12h7M5 15.5h7",
  right: "M5 5h14v14H5zM12 5v14M12 8.5h7M12 12h7M12 15.5h7",
  center: "M5 5h14v14H5zM9 9h6v6H9z",
};

const el = ref(null), subEl = ref(null);
const pos = ref({ left: 0, top: 0, origin: "top left" });
const sub = ref(null); // the open submenu: { n, items, left, top, origin }
let before = null;
const size = (x) => ({ width: x.offsetWidth, height: x.offsetHeight }); // its laid-out size, whatever the opening scale // what had the focus before the menu opened, to give it back

const inset = (k) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(k)) || 0;
const phone = () => document.documentElement.classList.contains("phone");

// Open where the pointer is, growing from that corner; flipped to the other side of the pointer when it wouldn't
// fit. With an anchor (a ⋯ button), below it and centred, growing from its middle, as menus open on a computer; above
// it when there's no room below, and at the pointer when there's room on neither side.
function place(r, x, y, anchor) {
  if (phone()) return { left: 0, top: 0, origin: "50% 100%" }; // a bottom sheet (menu.css): its place is set there
  const M = 8, T = M, B = innerHeight - M;
  if (anchor) {
    // (D-20, D-21) the menu lines up with its button's start edge (its end edge when there's no room that way), so it
    // stays over the pane the button is in; RTL mirrors it
    const rtl = document.documentElement.dir === "rtl";
    const fromStart = rtl ? anchor.right - r.width : anchor.left, fromEnd = rtl ? anchor.left : anchor.right - r.width;
    const fits = (l) => l >= M && l + r.width <= innerWidth - M;
    const left = Math.max(M, Math.min(fits(fromStart) ? fromStart : fits(fromEnd) ? fromEnd : fromStart, innerWidth - r.width - M));
    const ox = `${anchor.left + anchor.width / 2 - left}px`;
    if (anchor.bottom + 8 + r.height <= B) return { left, top: anchor.bottom + 8, origin: `${ox} top` };
    if (anchor.top - r.height - 8 >= T) return { left, top: anchor.top - r.height - 8, origin: `${ox} bottom` };
    return { left, top: Math.max(T, anchor.top - r.height - 8), origin: `${ox} bottom` };
  }
  const fx = x + r.width > innerWidth - M && x - r.width >= M, fy = y + r.height > B && y - r.height >= T;
  const left = Math.max(M, Math.min(fx ? x - r.width : x, innerWidth - r.width - M));
  const top = Math.max(T, Math.min(fy ? y - r.height : y, B - r.height));
  return { left, top, origin: `${fy ? "bottom" : "top"} ${fx ? "right" : "left"}` };
}
watch(() => menu.open && menu.at, async (on) => {
  sub.value = null;
  if (!on) { if (before?.isConnected) before.focus?.({ preventScroll: true }); before = null; return; }
  before ??= document.activeElement;
  pos.value = { left: phone() ? 0 : menu.x, top: menu.y, origin: "top left" }; // (a phone's is measured at full width)
  await nextTick();
  if (!el.value) return;
  pos.value = place(size(el.value), menu.x, menu.y, menu.anchor);
  // The menu itself takes the focus, so the arrow keys work at once and no row looks picked until one is hovered or
  // reached by key (focusing the first row made the browser mark it as keyboard-focused).
  if (!menu.keep) el.value.focus({ preventScroll: true });
});

// On a phone there's no room beside the menu: the submenu takes the menu's place, with Back at its top. Its rows
// slide in from the side it leads to (and back the other way on Back). The menu keeps its place: the edge nearest the
// finger stays put while its height changes, re-centred for its new width, and held on the screen.
const slide = ref(null); // "in" | "out" | null: which way the rows just moved
watch(() => menu.at, () => (slide.value = null));
function stay(r, was) {
  const T = 8 + inset("--st"), B = innerHeight - 8 - inset("--sb");
  const up = /bottom$/.test(pos.value.origin); // it opened above the finger: keep its bottom edge
  const top = Math.max(T, Math.min(up ? was.bottom - r.height : was.top, B - r.height));
  return { left: Math.max(8, Math.round((innerWidth - r.width) / 2)), top };
}
// (M-31) a phone's menu sheet grows or shrinks to the submenu's height (no jump), while its rows slide
function glideHeight(h0) {
  const e = el.value; if (!e || !h0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const h1 = e.offsetHeight; if (Math.abs(h1 - h0) < 2) return;
  e.animate([{ height: `${h0}px`, overflow: "hidden" }, { height: `${h1}px`, overflow: "hidden" }], { duration: motionMs(240), easing: EASE.drawer });
}
async function backOut(k) {
  const h0 = phone() ? el.value?.offsetHeight : 0;
  const was = el.value && { top: pos.value.top, bottom: pos.value.top + el.value.offsetHeight };
  slide.value = "out";
  sub.value = null;
  await nextTick();
  if (phone()) glideHeight(h0);
  if (el.value && was && !phone()) pos.value = { ...stay(size(el.value), was), origin: pos.value.origin };
  el.value?.querySelector(`[data-n="${k}"]`)?.focus({ preventScroll: true });
}
const inPlace = computed(() => !!sub.value?.inPlace);
// The submenu beside the menu, from `y` down; higher when the rows it has now would run past the window's edge
function beside(y) {
  const m = el.value.getBoundingClientRect(), r = size(subEl.value);
  const right = m.right - 4 + r.width <= innerWidth - 8;
  const left = right ? m.right - 4 : Math.max(8, m.left - r.width + 4);
  sub.value = { ...sub.value, left, top: Math.max(8, Math.min(y, innerHeight - r.height - 8)), origin: `top ${right ? "left" : "right"}` };
}
async function openSub(n, btn, focus = false) {
  const it = menu.items[n];
  if (phone()) {
    const h0 = el.value?.offsetHeight;
    slide.value = "in";
    sub.value = { n, items: it.items, inPlace: true };
    await nextTick();
    glideHeight(h0);
    el.value?.querySelector("button")?.focus({ preventScroll: true });
    return;
  }
  if (sub.value?.n === n) { if (focus) subEl.value?.querySelector("button")?.focus(); return; }
  sub.value = { n, items: it.items, left: 0, top: 0, origin: "top left" };
  await nextTick();
  beside(btn.getBoundingClientRect().top - 6);
  if (focus) subEl.value.querySelector("button")?.focus();
}
// Resting on an item opens its submenu after a moment (and closes another one), so passing over doesn't flicker.
let hoverT = /** @type {any} */ (0);
const keepSub = () => clearTimeout(hoverT);
function hover(n, e) {
  clearTimeout(hoverT);
  if (inPlace.value || e.pointerType === "touch") return;
  const it = menu.items[n], btn = e.currentTarget;
  hoverT = setTimeout(() => { if (it.items) openSub(n, btn); else sub.value = null; }, it.items ? 90 : 220);
}

// An item works once a new touch or click has started on the menu (or from the keyboard),
// so lifting the finger that opened it never presses one by chance.
let armed = false;
watch(() => menu.at, () => (armed = false));
// A tap outside the menu only closes it: the menu's catch stays under the finger until the tap is over (it closes on
// the click, not as the finger goes down), so nothing behind it is pressed, opened or scrolled. The tap must also
// start outside: the finger that opened the menu with a hold, lifting, isn't one.
let downOutside = false;
// (audit C-22) a finger tapping outside a menu (a phone's sheet) only closes it: the tap doesn't also land on what's
// under it (the browser's click for that tap is called off), so it can't open something else there
let shutByTouch = false;
watch(() => menu.open, () => (downOutside = false));
// (D-14) a press outside starts the menu's fade at once (the press itself), as Escape does; the click that follows
// lands on the fading catch, not on what's behind it
function clickOutside(e) {
  if (e.target !== e.currentTarget || !downOutside || !menu.open) return;
  downOutside = false;
  closeMenu();
}
// (R) a submenu inside a submenu (More > Save as): it opens in the same place, with Back to the one before
async function deeper(it) {
  const h0 = phone() ? el.value?.offsetHeight : 0;
  slide.value = "in";
  sub.value = { ...sub.value, items: it.items, prev: sub.value };
  await nextTick();
  if (phone()) glideHeight(h0);
  else beside(sub.value.top);
  (inPlace.value ? el.value : subEl.value)?.querySelector("button")?.focus({ preventScroll: true });
}
async function shallower() {
  const h0 = phone() ? el.value?.offsetHeight : 0;
  slide.value = "out";
  sub.value = sub.value.prev;
  await nextTick();
  if (phone()) glideHeight(h0);
  (inPlace.value ? el.value : subEl.value)?.querySelector("button")?.focus({ preventScroll: true });
}
function run(it, e, n) {
  if (!armed && e.detail !== 0) return;
  if (it.back) return sub.value?.prev ? shallower() : backOut(sub.value?.n);
  // an item of a submenu (no place in the first menu): its own submenu opens in the submenu's place
  if (it.items && (n === undefined || inPlace.value)) return deeper(it);
  if (it.items) return openSub(n, e.currentTarget, e.detail === 0);
  closeMenu();
  it.run?.();
}

// Typing letters jumps to the next item that starts with them ("r" Rename, "re" Remove...), as in a system menu.
let typed = "", typedT = /** @type {any} */ (0);
function typeAhead(e, items) {
  if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || (e.key === " " && !typed)) return false;
  clearTimeout(typedT);
  typedT = setTimeout(() => (typed = ""), 700);
  typed += e.key.toLowerCase();
  const name = (b) => b.querySelector(".ctx-l")?.textContent.trim().toLowerCase() ?? "";
  const at = items.indexOf(document.activeElement);
  // the same letter again moves on to the next item with it; more letters narrow down from where it is
  const again = typed.length > 1 && [...typed].every((c) => c === typed[0]);
  const q = again ? typed[0] : typed;
  const start = again || typed.length === 1 ? at + 1 : Math.max(0, at);
  for (let k = 0; k < items.length; k++) {
    const b = items[(start + k) % items.length];
    if (name(b).startsWith(q)) { e.preventDefault(); b.focus(); return true; }
  }
  return true;
}

// Arrow keys move through the items, Home and End jump to the ends, → opens a submenu and ← leaves it,
// a letter jumps to an item, Tab closes the menu (Escape too: see useBack).
function keys(e, inSub) {
  const panel = inSub ? subEl.value : el.value;
  if (!panel) return;
  const items = [...panel.querySelectorAll("button")], at = items.indexOf(document.activeElement);
  const go = (i) => { e.preventDefault(); items[(i + items.length) % items.length]?.focus(); };
  if (e.key === "ArrowDown") go(at + 1);
  else if (e.key === "ArrowUp") go(at < 0 ? items.length - 1 : at - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(items.length - 1);
  else if (e.key === "Tab") { e.preventDefault(); closeMenu(); }
  else if (typeAhead(e, items)) return;
  else if (!inSub && e.key === "ArrowRight" && at >= 0) {
    const n = Number(items[at].dataset.n);
    if (menu.items[n]?.items) { e.preventDefault(); openSub(n, items[at], true); }
  } else if (inSub && e.key === "ArrowLeft") {
    e.preventDefault();
    const n = sub.value.n;
    sub.value = null;
    el.value.querySelector(`[data-n="${n}"]`)?.focus();
  }
}
const outsideMenu = () => { if (!justOpened()) closeMenu(); };
useBack(() => menu.open, closeMenu);
</script>

<template>
  <Transition name="menu">
    <div v-if="menu.open" class="menu-catch" @pointerdown="downOutside = true; $event.target === $event.currentTarget && $event.button === 0 && (shutByTouch = $event.pointerType === 'touch', closeMenu())" @touchend="shutByTouch && ($event.preventDefault(), shutByTouch = false)" @click="clickOutside" @contextmenu.prevent="outsideMenu">
      <div ref="el" :key="menu.at" class="ctx glass-pop" :class="slide && 'ctx-slide-' + slide" :style="{ left: pos.left + 'px', top: pos.top + 'px', '--menu-origin': pos.origin }"
           role="menu" tabindex="-1" aria-orientation="vertical" v-sheet="{ close: closeMenu, handOff: true }" @pointerdown.stop="armed = true" @keydown="keys($event, false)">
        <template v-for="(it, n) in inPlace ? [{ label: 'Back', back: true }, '-', ...sub.items] : menu.items" :key="(inPlace ? 's' : '') + n">
          <hr v-if="it === '-'" />
          <!-- a group's heading: what the rows under it act on -->
          <div v-else-if="it.head" class="ctx-head" role="presentation">{{ it.head }}</div>
          <!-- a row of choices side by side (Small · Medium · Large): one row instead of three -->
          <div v-else-if="it.seg" class="ctx-segrow" role="group" :aria-label="it.label">
            <span class="ctx-cap" aria-hidden="true">{{ it.label }}</span>
            <div class="ctx-seg seg">
              <button v-for="(c, k) in it.seg" :key="k" role="menuitemradio" tabindex="-1" :aria-checked="!!c.on" :class="{ on: c.on }" @click="run(c, $event)">{{ c.label }}</button>
            </div>
          </div>
          <button v-else-if="it.back" role="menuitem" tabindex="-1" class="ctx-back" @click="run(it, $event)"><Icon name="chevron" :size="17" class="flip" /><span class="ctx-l">Back</span></button>
          <!-- a line that says why there is nothing to choose (an empty submenu) -->
          <component :is="it.why ? 'button' : 'div'" v-else-if="it.note" class="ctx-note" :type="it.why ? 'button' : null" :role="it.why ? 'menuitem' : 'presentation'" :tabindex="it.why ? -1 : null" :data-why="it.why || null" :data-why-open="it.why ? '' : null">{{ it.note }}</component>
          <!-- (R) an outline's heading: no icon, indented by its level, the one in sight marked -->
          <button v-else-if="it.ol" role="menuitem" tabindex="-1" class="ctx-ol" :class="['l' + (it.lvl ?? 0), { on: it.on }]" :aria-current="it.on ? 'location' : undefined" :data-n="n" @click="run(it, $event, n)" @pointerenter="hover(n, $event)"><span class="ctx-l"><bdi>{{ it.label }}</bdi></span></button>
          <button v-else-if="inPlace" role="menuitem" tabindex="-1" :class="{ danger: it.danger }" @click="run(it, $event)">
            <span v-if="it.swatch" class="icon ctx-sw" :style="{ '--sw': it.swatch }" aria-hidden="true" />
            <span v-else-if="it.icon === null" class="icon ctx-noic" aria-hidden="true" />
            <Icon v-else :name="it.icon ?? 'app'" :size="17" /><span class="ctx-l">{{ it.label }}</span>
          </button>
          <button v-else :role="it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'" :aria-checked="it.checked" tabindex="-1" :data-n="n" :aria-keyshortcuts="it.keys" :class="{ danger: it.danger, open: sub?.n === n }"
                  :aria-haspopup="it.items ? 'menu' : undefined" :aria-expanded="it.items ? sub?.n === n : undefined"
                  @click="run(it, $event, n)" @pointerenter="hover(n, $event)">
            <span v-if="it.swatch" class="icon ctx-sw" :style="{ '--sw': it.swatch }" aria-hidden="true" />
            <svg v-else-if="it.glyph" class="icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="GLYPH[it.glyph]" /></svg>
            <span v-else-if="it.icon === null" class="icon ctx-noic" aria-hidden="true" />
            <Icon v-else :name="it.icon ?? 'app'" :size="17" /><span class="ctx-l">{{ it.label }}<small v-if="it.about">{{ it.about }}</small></span>
            <kbd v-if="it.hint" class="ctx-k" aria-hidden="true">{{ it.hint }}</kbd>
            <Icon v-if="it.checked" class="ctx-on" name="check" :size="16" />
            <Icon v-if="it.items" class="ctx-more" name="chevron" :size="15" />
          </button>
        </template>
      </div>
      <div v-if="sub && !inPlace" ref="subEl" :key="'s' + sub.n" class="ctx ctx-sub glass-pop" :style="{ left: sub.left + 'px', top: sub.top + 'px', '--menu-origin': sub.origin }"
           role="menu" aria-orientation="vertical" @pointerdown.stop="armed = true" @keydown="keys($event, true)" @pointerenter="keepSub">
        <template v-for="(it, n) in sub.prev ? [{ label: 'Back', back: true }, '-', ...sub.items] : sub.items" :key="(sub.prev ? 'd' : '') + n">
          <hr v-if="it === '-'" />
          <button v-else-if="it.back" role="menuitem" tabindex="-1" class="ctx-back" @click="run(it, $event)"><Icon name="chevron" :size="17" class="flip" /><span class="ctx-l">Back</span></button>
          <component :is="it.why ? 'button' : 'div'" v-else-if="it.note" class="ctx-note" :type="it.why ? 'button' : null" :role="it.why ? 'menuitem' : 'presentation'" :tabindex="it.why ? -1 : null" :data-why="it.why || null" :data-why-open="it.why ? '' : null">{{ it.note }}</component>
          <button v-else role="menuitem" tabindex="-1" :class="{ danger: it.danger }" :aria-keyshortcuts="it.keys" @click="run(it, $event)">
            <span v-if="it.swatch" class="icon ctx-sw" :style="{ '--sw': it.swatch }" aria-hidden="true" />
            <svg v-else-if="it.glyph" class="icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="GLYPH[it.glyph]" /></svg>
            <span v-else-if="it.icon === null" class="icon ctx-noic" aria-hidden="true" />
            <Icon v-else :name="it.icon ?? 'app'" :size="17" /><span class="ctx-l">{{ it.label }}</span>
            <kbd v-if="it.hint" class="ctx-k" aria-hidden="true">{{ it.hint }}</kbd>
            <Icon v-if="it.items" class="ctx-more" name="chevron" :size="15" />
          </button>
        </template>
      </div>
    </div>
  </Transition>
</template>

<style>
/* a quiet line in a menu, when there is nothing to choose */
.ctx .ctx-note { padding: 8px 12px; color: var(--tx2); max-width: 260px; }
/* A note with a reason is a button, so the arrow keys reach it; it looks like any note, and tints only on keyboard focus. */
.ctx button.ctx-note { display: block; min-height: 0; font: inherit; text-align: start; white-space: normal; }
.ctx button.ctx-note:hover:not(:focus-visible) { background: none; }
</style>
