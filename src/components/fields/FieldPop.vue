<script setup>
import { nextTick, onMounted, onUnmounted, ref } from "vue";
import { useBack } from "../../core/back.js";
import { phone } from "../../core/device.js";
import { vSheet } from "../../lib/sheetSwipe.js";

// The popup a form field opens: the day and time pickers and the lists that stand in for the browser's own.
// The browser's pickers open as separate windows that hang outside the app; this one is drawn in the page, so it stays
// inside the app and has its look. It opens under the field (over it when there is more room above), at least as wide
// as the field, `width` and its own content (a choice and its tick never cut), lined up with the field's start, or with
// its end when it is wider than the room after the start (as the browser's menus do), kept 8px inside the screen, no
// taller than the room it has: on a phone that room ends at the bar under the app (or the on-screen keyboard), not under it.
// It stays on its field: the field can move with nothing to tell (the page scrolls, the window or keyboard changes,
// something above it loads and pushes it down), so its place is checked every frame while it is open and redone when
// the field or the screen has moved.
// A press outside it and its field, Escape or Back closes it (close(true) on Escape: the focus goes back to the field).
// Tab goes through it as if it sat right after its field: past its last control the focus goes back to the field and on
// to what follows it; Shift+Tab before its first control goes back to the field. Either way it closes (close(true)).
// focus: what in it takes the focus when it opens (none: the field keeps it, as the time picker's typing does).
const props = defineProps({ anchor: /** @type {import("vue").PropType<any>} */ (Object), width: Number, label: String, role: { type: String, default: "dialog" }, focus: String });
const emit = defineEmits(["close"]);
defineOptions({ inheritAttrs: false });
const pop = ref(null), up = ref(false);
// placed by hand: its natural height (without the room limit of the last placing) decides above or under
// (R "as a bottom popup") a phone: the choices come up from the bottom as a sheet, in front of everything (the dialog
// it was opened from too), its list scrolling inside it; swiped down, a tap outside, Back or Escape closes it
const sheet = phone.value;
function place() {
  if (sheet) return;
  const a = props.anchor?.getBoundingClientRect(), el = pop.value;
  if (!a || !el) return;
  // the phone's bar under the app, or the on-screen keyboard, covers the bottom of the screen: the room ends on its top edge
  const seen = visualViewport ? visualViewport.offsetTop + visualViewport.height : innerHeight;
  const floor = seen; // (audit C-26) the bottom bar it once measured is gone
  const below = floor - a.bottom - 14, above = a.top - 14;
  const kept = el.scrollTop; // without the room limit for a moment it may not scroll: where its list was is put back after
  el.style.removeProperty("--fp-room");
  el.style.minWidth = Math.min(Math.max(props.width ?? 0, a.width), innerWidth - 16) + "px";
  up.value = el.offsetHeight > below && above > below;
  // lined up with the field's start; when that runs off the screen, with its end (right to left: the same, mirrored)
  const W = el.offsetWidth, rtl = getComputedStyle(props.anchor).direction === "rtl";
  const start = rtl ? a.right - W : a.left, end = rtl ? a.left : a.right - W, fits = (x) => x >= 8 && x + W <= innerWidth - 8;
  const x = Math.max(8, Math.min(fits(start) || !fits(end) ? start : end, innerWidth - W - 8));
  el.style.setProperty("--fp-ox", a.left + a.width / 2 - x + "px"); // it grows out of its field (emil-design-eng: origin-aware)
  Object.assign(el.style, { left: x + "px",
    top: up.value ? "" : a.bottom + 6 + "px", bottom: up.value ? innerHeight - a.top + 6 + "px" : "" });
  el.style.setProperty("--fp-room", (up.value ? above : below) + "px");
  el.scrollTop = kept;
}
const outside = (e) => { if (!pop.value?.contains(e.target) && (sheet || !props.anchor?.contains(e.target))) { if (sheet) { e.preventDefault(); e.stopPropagation(); } emit("close", false); } };
// the focus leaving for something else on the page (a press on it) closes it too
function left(e) { if (e.relatedTarget && !pop.value?.contains(e.relatedTarget) && !props.anchor?.contains(e.relatedTarget)) emit("close", false); }
// Tab at its edges: the field takes the focus back (before the Tab moves on from it, going forward)
function tab(e) {
  const all = [...pop.value.querySelectorAll("button, input, [tabindex]")].filter((x) => x.tabIndex >= 0 && !x.disabled);
  const i = all.indexOf(document.activeElement);
  if (e.shiftKey ? i > 0 : i >= 0 && i < all.length - 1) return;
  if (e.shiftKey) e.preventDefault();
  emit("close", true);
}
// where the field and the screen were when it was last placed; any change places it again
let frame = 0, was = "";
function follow() {
  const a = props.anchor?.getBoundingClientRect(), v = visualViewport;
  const now = a ? [a.left, a.top, a.width, a.height, innerWidth, innerHeight, v?.offsetTop, v?.height].join() : "";
  if (now !== was) { was = now; place(); }
  frame = requestAnimationFrame(follow);
}
onMounted(async () => {
  follow();
  addEventListener("pointerdown", outside, true);
  await nextTick();
  if (props.focus) pop.value?.querySelector(props.focus)?.focus({ preventScroll: true });
});
onUnmounted(() => { cancelAnimationFrame(frame); removeEventListener("pointerdown", outside, true); });
useBack(() => true, () => emit("close", false));
defineExpose({ el: pop });
</script>

<template>
  <Teleport to="body">
    <div v-if="sheet" class="fp-scrim" aria-hidden="true" />
    <div v-if="sheet" ref="pop" v-sheet="{ close: () => emit('close', false) }" class="fp fp-sheet" :role="role" :aria-label="label" v-bind="$attrs" @keydown.esc.prevent.stop="emit('close', true)" @keydown.tab="tab">
      <div class="fp-grab" aria-hidden="true" />
      <div class="fp-sheet-body"><slot /></div>
    </div>
    <div v-else ref="pop" class="fp glass-pop" :class="{ up }" :role="role" :aria-label="label" v-bind="$attrs" @keydown.esc.prevent.stop="emit('close', true)" @keydown.tab="tab" @focusout="left">
      <slot />
    </div>
  </Teleport>
</template>

<style>
.fp { position: fixed; z-index: calc(var(--z-ask) + 5); box-sizing: border-box; width: max-content; max-width: calc(100vw - 16px); display: grid; align-content: start; padding: 6px; border-radius: var(--r-md);
  max-height: var(--fp-room, 100dvh); overflow-y: auto; overscroll-behavior: contain; transform-origin: var(--fp-ox, 50%) top; animation: fp-in var(--d-s) var(--ease-out) both; }
/* its choices are read over the form they belong to, often lines of text: a solid ground. The frost of the other floating
   surfaces (.glass-pop: 78% ground with the glass cards) let the rows behind show through, sharp, between its own. */
.fp.glass-pop { background: var(--bg); -webkit-backdrop-filter: none; backdrop-filter: none; }
.fp.up { transform-origin: var(--fp-ox, 50%) bottom; --fp-dy: 4px; }
@keyframes fp-in { from { opacity: 0; transform: translateY(var(--fp-dy, -4px)) scale(.98); } }
html[data-motion="off"] .fp { animation: none; }
@media (prefers-reduced-motion: reduce) { .fp { animation-name: fp-fade; } }
@keyframes fp-fade { from { opacity: 0; } }
/* a row to pick in it: the context menu's rows, the one chosen marked with a tick */
.fp-opt { display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 0 12px; border: 0; border-radius: max(2px, calc(var(--r-md) - 6px)); background: none;
  color: var(--tx); font: inherit; text-align: start; cursor: pointer; transition: background-color var(--d-hover) ease; }
.fp-opt > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fp-opt .icon { color: var(--acc); flex: none; }
.fp-opt[aria-selected="true"] { font-weight: var(--fw-medium); }
.fp-opt.on { background: color-mix(in srgb, var(--acc) 16%, transparent); }
@media (hover: hover) and (pointer: fine) { .fp-opt:hover { background: color-mix(in srgb, var(--acc) 16%, transparent); } }
html.phone .fp-opt { min-height: 44px; }
/* a phone: a sheet from the bottom, like the app's other sheets (the menu's), over a dim, in front of any dialog */
.fp-scrim { position: fixed; inset: 0; z-index: calc(var(--z-ask) + 4); background: var(--scrim, color-mix(in srgb, #000 30%, transparent)); animation: fp-dim var(--d-m, 240ms) var(--ease-out) both; }
@keyframes fp-dim { from { opacity: 0; } }
.fp.fp-sheet { inset: auto 0 0 0; width: auto; max-width: none; min-width: 0; max-height: min(70dvh, calc(100dvh - var(--st, 0px) - 48px)); padding: 0;
  display: flex; flex-direction: column; overflow: hidden; border-radius: 20px 20px 0 0; background: var(--bg); box-shadow: 0 -12px 40px color-mix(in srgb, #000 22%, transparent);
  animation: fp-up var(--dur-3, 320ms) var(--ease-drawer, cubic-bezier(.32, .72, 0, 1)) both; touch-action: none; }
@keyframes fp-up { from { transform: translateY(100%); } }
.fp-grab { flex: none; width: 36px; height: 4px; margin: 8px auto 4px; border-radius: 2px; background: color-mix(in srgb, var(--tx) 22%, transparent); }
.fp-sheet-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; padding: 4px 8px calc(12px + var(--sb, 0px)); }
html[data-motion="off"] :is(.fp.fp-sheet, .fp-scrim) { animation: none; }

/* the field that opens it: looks like the text fields around it, its value and an icon at the end */
.pf { display: flex; align-items: center; gap: 8px; width: 100%; height: 42px; padding: 0 12px 0 14px; border-radius: var(--r-sm); border: 1px solid var(--ol);
  background: var(--s1); color: var(--tx); font: inherit; font-size: var(--fs-body); text-align: start; cursor: pointer;
  transition: border-color var(--d-hover) ease, box-shadow var(--d-hover) ease; }
.pf > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pf .icon { color: var(--tx2); flex: none; }
.pf:focus-visible, .pf[aria-expanded="true"] { outline: none !important; border-color: var(--acc); box-shadow: 0 0 0 3px color-mix(in srgb, var(--acc) 22%, transparent); }
</style>
