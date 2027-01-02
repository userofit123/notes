<script setup>
// (R) Find and replace in the open note: a small box under its button in the note's bar, over the note (it moves and
// pushes nothing; earlier a bar under the note's bar that pushed the note down). Ctrl+F finds, Ctrl+H also replaces (on a
// phone: Find in note, in the note's menu). It finds as you type and shows "3 of 12"; Enter and Shift+Enter (or the
// arrows) go to the next and the one before; Esc closes. While only viewing a note, it finds but doesn't replace.
import { nextTick, onMounted, ref, watch } from "vue";
import Icon from "../Icon.vue";

const props = defineProps({ info: Object, replacing: Boolean, canReplace: Boolean, start: String });
const emit = defineEmits(["find", "step", "replace", "replaceAll", "close", "replacing", "undo"]);
// (R) a phone: one line (the words, the arrows, close) so the box covers little of the note; Match case and Replace are
// on a second line that its first button shows
const phone = document.documentElement.classList.contains("phone");
const q = ref(props.start ?? ""), r = ref(""), cs = ref(false), qEl = ref(null), rEl = ref(null);
onMounted(() => nextTick(() => { qEl.value?.focus(); qEl.value?.select(); }));
// (with Replace shown, only words written the very same way are found: "All" must not change an accented word too)
watch([q, cs, () => !!(props.replacing && props.canReplace)], ([text, caseSensitive, exact]) => emit("find", text, { caseSensitive, exact }), { immediate: true });
defineExpose({ focus: () => { qEl.value?.focus(); qEl.value?.select(); } });
// Ctrl+Z right after a Replace takes the replace back in the note (the fields' own undo has nothing to undo there)
let replaced = false;
// (a button that has nothing left to do turns off and would drop the focus: it goes to the Replace field instead)
const did = (k, v) => { replaced = true; emit(k, v); nextTick(() => { if (!document.activeElement?.closest?.(".nb-findbar") || document.activeElement.disabled) rEl.value?.focus(); }); };
watch([q, r], () => (replaced = false));
const undoKey = (e) => { if (replaced && (e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) { e.preventDefault(); emit("undo", e.shiftKey); return true; } return false; };
const keyQ = (e) => {
  if (e.key === "Enter") { e.preventDefault(); emit("step", e.shiftKey ? -1 : 1); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); emit("close"); }
};
const keyR = (e) => {
  if (e.key === "Enter") { e.preventDefault(); (e.ctrlKey || e.metaKey) ? did("replaceAll", r.value) : did("replace", r.value); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); emit("close"); }
};
</script>

<template>
  <div class="nb-findbar glass-pop" role="search" aria-label="Find in this note" @keydown="undoKey">
    <div class="nb-find-row">
      <button v-if="canReplace || phone" class="ib sm nb-find-tog" :class="{ on: replacing }" :aria-expanded="replacing" :aria-label="phone ? (replacing ? 'Fewer options' : 'More options') : replacing ? 'Hide Replace' : 'Replace too'" :data-tip="phone ? (replacing ? 'Fewer options' : 'More options') : replacing ? 'Hide Replace' : 'Replace too'" @click="emit('replacing', !replacing)"><Icon name="chevron" :size="15" :class="{ down: replacing }" /></button>
      <label class="nb-find-in"><Icon name="search" :size="15" />
        <input ref="qEl" v-model="q" type="text" placeholder="Find in this note" aria-label="Find in this note" spellcheck="false" autocomplete="off" @keydown="keyQ" />
        <span class="nb-find-n" aria-live="polite">{{ !q ? "" : info.count ? `${info.current} of ${info.count}` : "None" }}</span>
      </label>
      <button v-if="!phone" class="ib sm" :class="{ on: cs }" :aria-pressed="cs" aria-label="Match case" data-tip="Match case" @click="cs = !cs"><span class="nb-find-aa">Aa</span></button>
      <button class="ib sm" aria-label="Previous match" data-tip="Previous · Shift+Enter" :disabled="!info.count" @click="emit('step', -1)"><Icon name="arrowup" :size="16" /></button>
      <button class="ib sm" aria-label="Next match" data-tip="Next · Enter" :disabled="!info.count" @click="emit('step', 1)"><Icon name="arrowdown" :size="16" /></button>
      <button class="ib sm" aria-label="Close find" data-tip="Close · Esc" @click="emit('close')"><Icon name="close" :size="16" /></button>
    </div>
    <div v-if="replacing && (canReplace || phone)" class="nb-find-row">
      <span v-if="!phone" class="nb-find-gap" />
      <button v-if="phone" class="ib sm" :class="{ on: cs }" :aria-pressed="cs" aria-label="Match case" data-tip="Match case" @click="cs = !cs"><span class="nb-find-aa">Aa</span></button>
      <template v-if="canReplace">
        <label class="nb-find-in"><Icon name="swap" :size="15" />
          <input ref="rEl" v-model="r" type="text" placeholder="Replace with" aria-label="Replace with" spellcheck="false" autocomplete="off" @keydown="keyR" /></label>
        <button class="btn ghost sm" :disabled="!info.count" @click="did('replace', r)">Replace</button>
        <button class="btn ghost sm" :disabled="!info.count" @click="did('replaceAll', r)">All</button>
      </template>
    </div>
  </div>
</template>

<style>
.nb-findbar { position: sticky; top: var(--nb-bar); z-index: 2; display: grid; gap: 4px; padding: 6px 10px; border-bottom: 1px solid var(--ol); background: var(--bar-bg, var(--bg)); -webkit-backdrop-filter: var(--bar-fx); backdrop-filter: var(--bar-fx); animation: nb-find-in calc(160ms * var(--motion-scale, 1)) var(--ease-out); }
@keyframes nb-find-in { from { opacity: 0; transform: translateY(-4px); } }
.nb-find-row { display: flex; align-items: center; gap: 4px; min-width: 0; }
.nb-find-in { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--tx) 6%, transparent); color: var(--tx2); }
.nb-find-in input { flex: 1; min-width: 0; height: 100%; border: 0; background: none; color: var(--tx); font: inherit; font-size: var(--fs-small); outline: none; }
.nb-find-in:focus-within { box-shadow: 0 0 0 2px color-mix(in srgb, var(--acc) 45%, transparent); }
.nb-find-n { flex: none; font-size: var(--fs-label); color: var(--tx2); font-variant-numeric: tabular-nums; }
.nb-find-aa { font-size: .8125rem; font-weight: var(--fw-medium); }
.nb-findbar .ib.on { color: var(--acc); background: color-mix(in srgb, var(--acc) 12%, transparent); }
.nb-findbar .ib .down { transform: rotate(90deg); }
.nb-find-tog .icon { transition: transform calc(160ms * var(--motion-scale, 1)) var(--ease-out); }
.nb-find-gap { width: 36px; flex: none; }
html.phone .nb-findbar .ib, html.phone .nb .nb-findbar .ib.sm.sm { width: 44px; height: 44px; position: relative; }
html.phone .nb-find-in { height: 44px; }
@media (prefers-reduced-motion: reduce) { .nb-findbar { animation: none; } }
/* (review RA-2) one field, one ring: the words box inside the field draws no box or ring of its own */
.nb-findbar .nb-find-in input, .nb-findbar .nb-find-in input:focus, html.phone .nb-findbar .nb-find-in input:focus { width: auto; height: 100%; padding: 0; border: 0 !important; border-radius: 0; background: none !important; box-shadow: none !important; outline: none !important; }
/* the bar comes and goes by growing and shrinking (NotesApp: findIn / findOut), so the note glides, never jumps */
.nb-findbar { animation: none; }
/* a phone: one line (the words, the arrows, close); Match case and Replace on the line its first button shows */
html.phone .nb-findbar .nb-find-row { gap: 0; }
html.phone .nb-findbar .nb-find-row > .nb-find-in { margin-inline: 2px; }
html.phone .nb-findbar .btn.sm { min-height: 44px; }

/* (R) a small box under the find button, its right edge under the button's (--find-r, set by useFind.js), over the note:
   it moves nothing. It opens from the button: a quick fade and a small grow from its top right corner, and leaves
   quicker than it came */
.nb-findbar { position: absolute; top: calc(100% + 4px); right: var(--find-r, 8px); left: auto; z-index: 40; width: min(400px, calc(100vw - 16px)); margin: 0;
  padding: 6px; border: 1px solid var(--pop-bd); border-radius: var(--r-md); background: var(--pop); -webkit-backdrop-filter: var(--pop-fx); backdrop-filter: var(--pop-fx);
  box-shadow: var(--pop-hl), 0 24px 60px -18px #0008, 0 2px 8px -2px #0003; transform-origin: top right; }
html.phone .nb-findbar { left: 8px; right: 8px; width: auto; top: calc(100% + 4px); }
/* the bar that holds it comes in front of the note (a computer's note bar sits in its own row, before the note) */
.nb .n-rbar.n-rbar.n-rbar:has(> .nb-findbar) { z-index: 60; }
.nb.desk > .nb-notebar:has(.nb-findbar) { position: relative; z-index: 6; overflow: visible; }
/* solid, as the formatting bar over the note's words (R: "too transparent"): nothing under it shows through */
.nb-findbar.glass-pop { background: color-mix(in srgb, var(--bg), var(--tx) 3%); -webkit-backdrop-filter: none; backdrop-filter: none; }
.findpop-enter-active { transition: opacity calc(150ms * var(--motion-scale, 1)) var(--ease-out), transform calc(150ms * var(--motion-scale, 1)) var(--ease-out); }
.findpop-leave-active { pointer-events: none; transition: opacity calc(110ms * var(--motion-scale, 1)) var(--ease-out), transform calc(110ms * var(--motion-scale, 1)) var(--ease-out); }
.findpop-enter-from, .findpop-leave-to { opacity: 0; transform: scale(.97); }
@media (prefers-reduced-motion: reduce) { .findpop-enter-active, .findpop-leave-active { transition: opacity calc(110ms * var(--motion-scale, 1)) linear; } .findpop-enter-from, .findpop-leave-to { transform: none; } }
</style>
