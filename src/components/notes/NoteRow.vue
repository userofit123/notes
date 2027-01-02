<script setup>
import { computed, ref } from "vue";
import { haptic } from "../../core/haptic.js";
// One note in the list, on its own (D-1): it draws again only when its own props change, not on every key typed in
// the open note (the list holds hundreds; drawing them all each key made typing lag). `ver` is the note's edit time,
// so a change to the note shows once the list takes it in (useList.js: listTick).
import Icon from "../Icon.vue";
import { ago } from "../../lib/when.js";
import { nameOf, snippet, textDir } from "../../lib/notebook.js";
import { longPress } from "../../core/menu.js";
import BookCover from "./BookCover.vue";
import { bookShown } from "../../lib/books.js";
const props = defineProps({ n: Object, ver: Number, on: Boolean, pinSec: Boolean, showPath: Boolean, query: String, desk: Boolean, stack: Boolean, nowAt: Number, fx: Object });
const hold = longPress((e) => props.fx.menu(e, props.n));
// (audit P-M1) a phone: the row follows a sideways swipe; past a third of its width it pins (right) or deletes (left).
// An up-and-down move stays a scroll; a short swipe springs back.
const dx = ref(0), swiping = ref(false);
let sx = 0, sy = 0, axis = null, w = 1;
function sStart(e) { if (!props.stack || props.fx.selecting?.() || e.touches.length !== 1) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; axis = null; w = e.currentTarget.getBoundingClientRect().width || 1; }
function sMove(e) {
  if (!props.stack || axis === "y") return;
  const x = e.touches[0].clientX - sx, y = e.touches[0].clientY - sy;
  if (!axis) { if (Math.abs(x) < 10 && Math.abs(y) < 10) return; axis = Math.abs(x) > Math.abs(y) * 1.3 ? "x" : "y"; if (axis === "y") return; }
  swiping.value = true; dx.value = Math.max(-w, Math.min(w, x)); if (e.cancelable) e.preventDefault();
}
function sEnd() {
  if (!swiping.value) return;
  const d = dx.value; swiping.value = false;
  if (Math.abs(d) > w / 3) { haptic(); if (d > 0) { dx.value = 0; props.fx.pin?.(props.n); } else { dx.value = -w; setTimeout(() => props.fx.del?.(props.n), 160); } }
  else dx.value = 0;
}
// (R) a book: its cover beside its name
const book = computed(() => (props.n?.type === "book" && !props.n.sealed ? bookShown(props.n) : null));
// (audit P-M5) a note with a checklist shows how far along it is: "2 of 5"
const progress = computed(() => {
  const b = props.n?.sealed ? "" : String(props.n?.body ?? "");
  let all = (b.match(/data-type="taskItem"/g) ?? []).length, done = (b.match(/data-checked="true"/g) ?? []).length;
  if (!all) { all = (b.match(/^\s*[-*+] \[[ xX]\]/gm) ?? []).length; done = (b.match(/^\s*[-*+] \[[xX]\]/gm) ?? []).length; }
  return all ? { done, all } : null;
});
// the words a search found, as pieces of text: [{ t, m }]
function found(text) {
  const words = (props.query ?? "").trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
  const s = String(text ?? "");
  if (!words.length || !s) return [{ t: s, m: false }];
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return s.split(re).filter(Boolean).map((t) => ({ t, m: words.includes(t.toLowerCase()) }));
}
</script>

<template>
  <li :class="{ 'in-pinned': pinSec, swiped: dx !== 0 }" :style="dx ? { '--dx': dx + 'px' } : null" @contextmenu="fx.menu($event, n)" v-bind="hold" @touchstart.passive="sStart" @touchmove="sMove" @touchend="sEnd" @touchcancel="sEnd">
    <span v-if="stack && dx" class="n-swipe" :class="dx > 0 ? 'pin' : 'del'" aria-hidden="true"><Icon :name="dx > 0 ? 'pin' : n.link ? 'unlink' : 'trash'" :size="20" /><span>{{ dx > 0 ? (n.pinned ? "Unpin" : "Pin") : n.link ? "Unlink" : "Delete" }}</span></span>
    <span v-if="fx.selecting?.()" class="n-pick" :class="{ on: fx.picked?.(n) }" aria-hidden="true"><Icon v-if="fx.picked?.(n)" name="check" :size="14" /></span>
    <button class="n-item unread" :class="{ on: on || fx.picked?.(n), swiping, picking: fx.selecting?.(), 'n-book': !!book }" :aria-pressed="fx.selecting?.() ? !!fx.picked?.(n) : undefined" :dir="textDir(fx.title(n))" :aria-current="on ? 'true' : undefined" :draggable="desk" @dragstart="fx.drag($event, n)" @click="fx.click($event, n.id)" @dblclick="fx.full?.(n.id)" @auxclick.prevent="$event.button === 1 && fx.tab(n.id)">
      <BookCover v-if="book" :cover="book.cover" :kind="book.kind" size="row" />
      <span class="n-title"><bdi :data-rn="'n:' + n.id"><template v-if="query"><template v-for="(p, i) in found(fx.title(n))" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template></template><template v-else>{{ fx.title(n) }}</template></bdi></span>
      <span v-if="!n.thin && !fx.shut(n) && snippet(n) && snippet(n) !== nameOf(n)" class="n-sum" dir="auto"><template v-if="query"><template v-for="(p, i) in found(snippet(n))" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template></template><template v-else>{{ snippet(n) }}</template></span>
      <span class="n-meta"><Icon v-if="n.pinned && !pinSec" name="pin" :size="13" class="nb-pinmark" aria-label="Pinned" /><bdi class="n-when">{{ ago(n.at, nowAt) }}</bdi><span v-if="progress" class="n-prog" :class="{ all: progress.done === progress.all }" :aria-label="`${progress.done} of ${progress.all} ticked`"><Icon name="checklist" :size="12" /><bdi dir="ltr">{{ progress.done }} of {{ progress.all }}</bdi></span><template v-if="showPath && fx.path(n.folder)"><span aria-hidden="true">·</span><bdi>{{ fx.path(n.folder) }}</bdi></template><span v-if="n.missing" class="nb-missing">File missing</span>
        <span v-if="fx.marks(n).length" class="nb-marks"><template v-for="m in fx.marks(n)" :key="m.label"><span v-if="m.text" class="nb-mark-t" :aria-label="m.label">{{ m.text }}</span><Icon v-else :name="m.icon" :size="13" :aria-label="m.label" /></template></span></span>
    </button>
  </li>
</template>
