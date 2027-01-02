<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick, watch } from "vue";
import { useBack, useBackTrail } from "../../core/back.js";
import Icon from "../Icon.vue";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { phone } from "../../core/device.js";
import { vSegGlide } from "../../core/segGlide.js";
import LookSection from "./LookSection.vue";
import AccountSection from "./AccountSection.vue";
import AboutSection from "./AboutSection.vue";
import BackupSection from "./BackupSection.vue";
import NotesSection from "./NotesSection.vue";
import SecuritySection from "./SecuritySection.vue";

// One place for every setting, in pages: how it looks, the account, backups, and about Notes. Each page's sections are
// listed under it in the side, to go straight to one. The gear and Ctrl+, open it where it was last left.
const props = defineProps({ tab: { type: String, default: "" } });
const emit = defineEmits(["close"]);
// (parts: the sections' headings, as each page writes them)
const TABS = [
  { id: "notes", label: "Notes and folders", icon: "file", about: "The defaults for every folder and note. A folder or note can set its own.", parts: ["Defaults", "View", "Spelling"] },
  { id: "security", label: "Security", icon: "lock", about: "Encryption, and locking Notes, folders and notes.", parts: ["Encryption", "Notes password", "Locks"] },
  { id: "look", label: "Appearance", icon: "palette", about: "Light or dark, colours, wallpaper and motion.", parts: ["Colours", "Wallpaper", "Surfaces and shapes", "Motion"] },
  { id: "account", label: "Account", icon: "user", about: "Your sign-in and where your notes are kept.", parts: ["Your account", "Where notes live"] },
  { id: "backup", label: "Backup", icon: "download", about: "Save every note to a file, put a backup back, export Markdown files, or add notes from files.", parts: ["Everything", "Markdown files", "Add notes from files"] },
  { id: "about", label: "About", icon: "info", about: "Notes' version, updates, and where it comes from.", parts: ["Notes", "Updates", "Source and license"] },
];
const OLD = {}; // (a page that was renamed: where it went)
const KEY = "notes.settingsTab";
const asked = OLD[props.tab] ?? props.tab, kept = localStorage.getItem(KEY), start = TABS.some((t) => t.id === asked) ? asked : OLD[kept] ?? kept;
const onTab = ref(TABS.some((t) => t.id === start) ? start : "look");
const current = computed(() => TABS.find((t) => t.id === onTab.value));
function pick(id) { if (onTab.value !== id) part.value = ""; onTab.value = id; localStorage.setItem(KEY, id); nextTick(() => body.value?.scrollTo({ top: 0 })); }
// A section under a page: that page, scrolled to the section (its heading at the top), once the page has drawn it.
const part = ref("");
const headOf = (label) => [...(body.value?.querySelectorAll("h3:not(.set-pane-t)") ?? [])].find((h) => h.textContent.trim() === label);
async function goPart(t, label) {
  if (onTab.value !== t.id) { pick(t.id); await nextTick(); await new Promise((r) => setTimeout(r, 60)); }
  const h = headOf(label);
  if (!h) return;
  part.value = label;
  following = false;
  body.value.scrollTo({ top: h.getBoundingClientRect().top - body.value.getBoundingClientRect().top + body.value.scrollTop - 8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  setTimeout(() => (following = true), 600);
}
// While scrolling, the section at the top is the one marked in the side.
let following = true;
function onScroll() {
  if (!following) return;
  const b = body.value, top = b.getBoundingClientRect().top + 24;
  // at the very end, the last sections can't come to the top: the one chosen stays marked while it's in sight
  if (b.scrollTop + b.clientHeight >= b.scrollHeight - 2) {
    const h = part.value && headOf(part.value);
    if (h && h.getBoundingClientRect().top < b.getBoundingClientRect().bottom) return;
  }
  let at = "";
  for (const h of body.value.querySelectorAll("h3:not(.set-pane-t)")) if (h.getBoundingClientRect().top <= top) at = h.textContent.trim();
  part.value = at;
}
watch(onTab, () => (part.value = ""));
// The open page lists only the sections it shows now (a section can wait on something, like a server): the side
// never offers a link to nothing. Other pages list theirs as written.
const shown = ref(null);
let headWatch = null;
function readHeads() { shown.value = body.value ? [...body.value.querySelectorAll("h3:not(.set-pane-t)")].map((h) => h.textContent.trim()) : null; }
const partsOf = (t) => (t.id === onTab.value && shown.value ? t.parts.filter((p) => shown.value.includes(p)) : t.parts);
onMounted(() => { headWatch = new MutationObserver(readHeads); if (body.value) headWatch.observe(body.value, { childList: true, subtree: true }); readHeads(); });
onBeforeUnmount(() => headWatch?.disconnect());

useBack(() => true, () => emit("close"));
// A phone shows the pages as a list first (each with its name and what it holds), and a page on its own with Back.
const home = ref(phone.value && !props.tab);
useBack(() => phone.value && !home.value, () => (home.value = true));
function openPage(id) { pick(id); moved.value = true; home.value = false; }
// (M-3) on the phone a page pushes in from the right and Back slides the list in from the left, as a note does;
// nothing slides when Settings itself opens (the sheet does that). Elsewhere a page change fades the new page in.
const moved = ref(false);
// (M-3) the list and the page move together: the one going out is held where it was, out of the sheet's flow, while
// the other comes in (in from the right; Back: the list in from the left while the page goes out to the right)
function holdOut(el) { const r = el.getBoundingClientRect(), p = el.parentElement.getBoundingClientRect(); Object.assign(el.style, { position: "absolute", top: `${r.top - p.top}px`, left: "0", width: `${r.width}px`, height: `${r.height}px` }); }
const letGo = (el) => { el.style.cssText = ""; };
watch(home, () => { moved.value = true; });
watch(onTab, () => { if (phone.value) return; nextTick(() => body.value?.animate?.([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }],
  { duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 120 : 180 * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-scale")) || 0), easing: "cubic-bezier(.23, 1, .32, 1)" })); });
// Back goes to the tab you were on before, then closes Settings. (On a phone the list is the one step back from a page.)
useBackTrail(() => (phone.value ? "" : onTab.value), () => onTab.value, (t) => pick(t));
const box = ref(null), body = ref(null);
// On a phone this is a sheet from the bottom: a drag down closes it, from its title bar always, from anywhere else
// while the tab under the finger is scrolled to its top
const swipe = useSheetSwipe(() => (phone.value ? box.value : null), () => emit("close"), { handle: ".set-head" });
onMounted(() => box.value?.focus({ preventScroll: true }));

// A narrow window's tab strip scrolls sideways: a mouse's wheel turns it too (no Shift needed).
function navWheel(e) {
  const n = e.currentTarget;
  if (n.scrollWidth <= n.clientWidth + 1 || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return;
  e.preventDefault();
  n.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 19 : 1);
}
// Arrow keys move between the tabs, as in any tab list.
function navKey(e) {
  const i = TABS.findIndex((t) => t.id === onTab.value);
  const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const next = TABS[(i + d + TABS.length) % TABS.length];
  pick(next.id);
  nextTick(() => document.getElementById(`set-tab-${next.id}`)?.focus());
}
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section v-trap ref="box" class="set set-wide glass-pop" role="dialog" aria-modal="true" :aria-labelledby="phone && !home ? undefined : 'set-t'" :aria-label="phone && !home ? `Settings: ${TABS.find((t) => t.id === onTab)?.label ?? ''}` : undefined" tabindex="-1" @keydown.esc.stop="emit('close')" @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
      <header class="set-head">
        <button v-if="phone && !home" class="s-back set-back" @click="home = true"><Icon name="chevron" :size="18" class="flip" />Settings</button>
        <h2 v-else id="set-t">Settings</h2>
        <button class="ib sm" aria-label="Close settings" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <!-- the phone's list of pages -->
      <Transition :name="phone && moved ? (home ? 'set-pop' : 'set-push') : 'set-none'" :css="phone && moved" @before-leave="holdOut" @after-leave="letGo">
      <nav v-if="phone && home" class="set-list" aria-label="Settings">
        <button v-for="t in TABS" :key="t.id" type="button" class="set-row" @click="openPage(t.id)">
          <span class="set-row-ic"><Icon :name="t.icon" :size="19" /></span>
          <span class="set-row-t"><b>{{ t.label }}</b><small>{{ t.about }}</small></span>
          <Icon name="chevron" :size="16" class="set-row-c" />
        </button>
      </nav>
      <div v-else class="set-split">
        <nav v-if="!phone" v-seg-glide class="set-nav" role="tablist" aria-label="Settings" aria-orientation="vertical" @keydown="navKey" @wheel="navWheel">
          <template v-for="t in TABS" :key="t.id">
            <button :id="`set-tab-${t.id}`" role="tab" type="button" class="set-navb" :class="{ on: onTab === t.id }"
              :aria-selected="onTab === t.id" :aria-controls="`set-pane-${t.id}`" :tabindex="onTab === t.id ? 0 : -1" @click="pick(t.id)">
              <Icon :name="t.icon" :size="17" /><span>{{ t.label }}</span>
            </button>
            <!-- the open page's sections only, folding open under it, along a thin line; the one in sight marked. A shortcut
                 for the mouse: a list of tabs holds only tabs, and a screen reader has the page's own headings -->
            <div class="set-parts" :class="{ open: onTab === t.id }" aria-hidden="true">
              <div class="set-parts-in">
                <button v-for="p in partsOf(t)" :key="p" type="button" class="set-part" :class="{ here: onTab === t.id && part === p }" tabindex="-1" @click="goPart(t, p)">{{ p }}</button>
              </div>
            </div>
          </template>
        </nav>
        <div ref="body" :id="`set-pane-${onTab}`" class="set-body" role="tabpanel" :aria-labelledby="phone ? undefined : `set-tab-${onTab}`" :aria-label="phone ? TABS.find((t) => t.id === onTab)?.label : undefined" @scroll.passive="onScroll">
          <div class="set-pane-h"><h3 class="set-pane-t">{{ current.label }}</h3><p class="set-pane-d">{{ current.about }}</p></div>
          <NotesSection v-if="onTab === 'notes'" />
          <SecuritySection v-else-if="onTab === 'security'" />
          <BackupSection v-else-if="onTab === 'backup'" />
          <LookSection v-else-if="onTab === 'look'" />
          <AccountSection v-else-if="onTab === 'account'" />
          <AboutSection v-else />
        </div>
      </div>
      </Transition>
    </section>
  </div>
</template>
