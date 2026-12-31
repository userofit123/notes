<script setup>
// (R) Find and replace in the open note: a bar under the note's own bar. Ctrl+F finds, Ctrl+H also replaces (on a
// phone: Find in note, in the note's menu). It finds as you type and shows "3 of 12"; Enter and Shift+Enter (or the
// arrows) go to the next and the one before; Esc closes. While only viewing a note, it finds but doesn't replace.
import { nextTick, onMounted, ref, watch } from "vue";
import Icon from "../Icon.vue";

const props = defineProps({ info: Object, replacing: Boolean, canReplace: Boolean, start: String });
const emit = defineEmits(["find", "step", "replace", "replaceAll", "close", "replacing", "undo"]);
const q = ref(props.start ?? ""), r = ref(""), cs = ref(false), qEl = ref(null), rEl = ref(null);
onMounted(() => nextTick(() => { qEl.value?.focus(); qEl.value?.select(); }));
watch([q, cs], () => emit("find", q.value, { caseSensitive: cs.value }), { immediate: true });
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
  <div class="nb-findbar" role="search" aria-label="Find in this note" @keydown="undoKey">
    <div class="nb-find-row">
      <button v-if="canReplace" class="ib sm nb-find-tog" :class="{ on: replacing }" :aria-expanded="replacing" :aria-label="replacing ? 'Hide Replace' : 'Replace too'" :data-tip="replacing ? 'Hide Replace' : 'Replace too'" @click="emit('replacing', !replacing)"><Icon name="chevron" :size="15" :class="{ down: replacing }" /></button>
      <label class="nb-find-in"><Icon name="search" :size="15" />
        <input ref="qEl" v-model="q" type="text" placeholder="Find in this note" aria-label="Find in this note" spellcheck="false" autocomplete="off" @keydown="keyQ" />
        <span class="nb-find-n" aria-live="polite">{{ !q ? "" : info.count ? `${info.current} of ${info.count}` : "None" }}</span>
      </label>
      <button class="ib sm" :class="{ on: cs }" :aria-pressed="cs" aria-label="Match case" data-tip="Match case" @click="cs = !cs"><span class="nb-find-aa">Aa</span></button>
      <button class="ib sm" aria-label="Previous match" data-tip="Previous · Shift+Enter" :disabled="!info.count" @click="emit('step', -1)"><Icon name="arrowup" :size="16" /></button>
      <button class="ib sm" aria-label="Next match" data-tip="Next · Enter" :disabled="!info.count" @click="emit('step', 1)"><Icon name="arrowdown" :size="16" /></button>
      <button class="ib sm" aria-label="Close find" data-tip="Close · Esc" @click="emit('close')"><Icon name="close" :size="16" /></button>
    </div>
    <div v-if="replacing && canReplace" class="nb-find-row">
      <span class="nb-find-gap" />
      <label class="nb-find-in"><Icon name="swap" :size="15" />
        <input ref="rEl" v-model="r" type="text" placeholder="Replace with" aria-label="Replace with" spellcheck="false" autocomplete="off" @keydown="keyR" /></label>
      <button class="btn ghost sm" :disabled="!info.count" @click="did('replace', r)">Replace</button>
      <button class="btn ghost sm" :disabled="!info.count" @click="did('replaceAll', r)">All</button>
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
.nb-find-aa { font-size: 13px; font-weight: var(--fw-medium); }
.nb-findbar .ib.on { color: var(--acc); background: color-mix(in srgb, var(--acc) 12%, transparent); }
.nb-findbar .ib .down { transform: rotate(90deg); }
.nb-find-tog .icon { transition: transform calc(160ms * var(--motion-scale, 1)) var(--ease-out); }
.nb-find-gap { width: 36px; flex: none; }
html.phone .nb-findbar .ib { width: 44px; height: 44px; position: relative; }
html.phone .nb-find-in { height: 44px; }
@media (prefers-reduced-motion: reduce) { .nb-findbar { animation: none; } }
/* (review RA-2) one field, one ring: the words box inside the field draws no box or ring of its own */
.nb-findbar .nb-find-in input, .nb-findbar .nb-find-in input:focus, html.phone .nb-findbar .nb-find-in input:focus { width: auto; height: 100%; padding: 0; border: 0 !important; border-radius: 0; background: none !important; box-shadow: none !important; outline: none !important; }
/* the bar comes and goes by growing and shrinking (NotesApp: findIn / findOut), so the note glides, never jumps */
.nb-findbar { animation: none; }
/* a phone: the words get the whole first line; Replace, Aa, the arrows and close sit on the line under it */
html.phone .nb-findbar .nb-find-row:first-child { flex-wrap: wrap; row-gap: 2px; }
html.phone .nb-findbar .nb-find-row:first-child > .nb-find-in { flex: 1 1 100%; order: -1; }
html.phone .nb-findbar .nb-find-row:first-child > .nb-find-tog { margin-inline-end: auto; }
html.phone .nb-findbar .nb-find-row:first-child > .ib:not(.nb-find-tog):first-of-type, html.phone .nb-findbar .nb-find-row:first-child:not(:has(.nb-find-tog)) > .ib:first-of-type { margin-inline-start: auto; }
html.phone .nb-findbar .nb-find-gap { display: none; }
</style>
