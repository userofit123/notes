<script setup>
// (R) The quick switcher and the command list, one box: Ctrl+O lists the notes and folders (newest first, by title as
// you type), Ctrl+P lists every action by name, with its shortcut. Typing ">" in the switcher turns it into the command
// list, and deleting it turns it back. Up and Down move, Enter runs, Esc closes. It opens at the top of the window,
// under the search box, and nothing behind it moves.
import { computed, nextTick, onMounted, ref, watch } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";

const props = defineProps({ mode: { type: String, default: "notes" }, notes: Array, folders: Array, commands: Array });
const emit = defineEmits(["close", "note", "folder", "run"]);
useBack(() => true, () => emit("close"));
const q = ref(props.mode === "commands" ? ">" : ""), at = ref(0), input = ref(null), list = ref(null);
onMounted(() => nextTick(() => input.value?.focus()));
const commanding = computed(() => q.value.startsWith(">"));
const words = computed(() => q.value.replace(/^>/, "").trim().toLowerCase().split(/\s+/).filter(Boolean));
const hit = (text) => { const t = String(text ?? "").toLowerCase(); return words.value.every((w) => t.includes(w)); };
// a title that starts with what's typed comes first, then one that has it as a word, then the rest
const rank = (text) => { const t = String(text ?? "").toLowerCase(), w = words.value[0] ?? ""; return !w ? 0 : t.startsWith(w) ? 0 : t.includes(" " + w) ? 1 : 2; };
const rows = computed(() => {
  if (commanding.value) return props.commands.filter((c) => !c.off && hit(c.label + " " + (c.also ?? ""))).map((c) => ({ ...c, kind: "command", key: "c:" + c.id }));
  const notes = props.notes.filter((n) => hit(n.title + " " + (n.where ?? ""))).map((n) => ({ ...n, kind: "note", key: "n:" + n.id }));
  const folders = words.value.length ? props.folders.filter((f) => hit(f.name)).map((f) => ({ ...f, kind: "folder", key: "f:" + f.id })) : [];
  return [...folders.sort((a, z) => rank(a.name) - rank(z.name)), ...notes.sort((a, z) => rank(a.title) - rank(z.title))].slice(0, 60);
});
watch(q, () => (at.value = 0));
watch(at, () => nextTick(() => list.value?.querySelector(".pal-i.on")?.scrollIntoView({ block: "nearest" })));
function go(r) {
  if (!r) return;
  emit("close");
  if (r.kind === "note") emit("note", r.id); else if (r.kind === "folder") emit("folder", r.id); else emit("run", r.id);
}
function key(e) {
  if (e.key === "ArrowDown") { e.preventDefault(); at.value = Math.min(rows.value.length - 1, at.value + 1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); at.value = Math.max(0, at.value - 1); }
  else if (e.key === "Enter") { e.preventDefault(); go(rows.value[at.value]); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); emit("close"); }
}
</script>

<template>
  <div class="pal-catch" @pointerdown.self="emit('close')">
    <section v-trap class="pal glass-pop" role="dialog" aria-modal="true" :aria-label="commanding ? 'Commands' : 'Go to a note'">
      <label class="pal-in"><Icon :name="commanding ? 'command' : 'search'" :size="17" />
        <input ref="input" v-model="q" type="text" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="pal-list" :aria-activedescendant="rows[at] ? 'pal-' + rows[at].key : undefined"
               :placeholder="commanding ? 'Type a command' : 'Go to a note or folder. Type > for commands'" spellcheck="false" autocomplete="off" @keydown="key" /></label>
      <ul id="pal-list" ref="list" class="pal-list" role="listbox">
        <li v-for="(r, i) in rows" :id="'pal-' + r.key" :key="r.key" class="pal-i" :class="{ on: i === at }" role="option" :aria-selected="i === at" @pointermove="at = i" @click="go(r)">
          <Icon :name="r.kind === 'folder' ? 'folder' : r.kind === 'command' ? r.icon ?? 'command' : r.locked ? 'lock' : 'file'" :size="16" class="pal-ic" />
          <span class="pal-t" dir="auto">{{ r.kind === "folder" ? r.name : r.kind === "command" ? r.label : r.title || "Untitled" }}</span>
          <span v-if="r.kind === 'note' && r.where" class="pal-w" dir="auto">{{ r.where }}</span>
          <span v-else-if="r.kind === 'folder' && r.where" class="pal-w" dir="auto">{{ r.where }}</span>
          <kbd v-if="r.keys" class="pal-k">{{ r.keys }}</kbd>
        </li>
        <li v-if="!rows.length" class="pal-none" role="presentation">{{ commanding ? "No command by that name" : "No note or folder by that name" }}</li>
      </ul>
      <p class="pal-foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></p>
    </section>
  </div>
</template>

<style>
/* (review) the switcher keeps the dim it had before 0.1.23 (only the Ctrl+K search has none) */
.pal-catch { position: fixed; inset: 0; z-index: 80; display: grid; justify-items: center; align-items: start; padding: 64px 16px 16px; background: var(--scrim-soft); }
.pal { width: min(620px, 100%); max-height: min(520px, calc(100dvh - 96px)); display: grid; grid-template-rows: auto minmax(0, 1fr) auto; border-radius: var(--r-lg, 16px); overflow: hidden; }
.pal-in { display: flex; align-items: center; gap: 10px; padding: 0 16px; height: 52px; border-bottom: 1px solid var(--ol); color: var(--tx2); }
.pal-in input { flex: 1; min-width: 0; height: 100%; border: 0; background: none; color: var(--tx); font: inherit; font-size: var(--fs-row); outline: none; }
.pal-list { margin: 0; padding: 6px; list-style: none; overflow-y: auto; }
.pal-i { display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 6px 10px; border-radius: var(--r-sm); cursor: pointer; color: var(--tx); }
.pal-i.on { background: color-mix(in srgb, var(--acc) 12%, transparent); }
.pal-ic { flex: none; color: var(--tx2); }
.pal-i.on .pal-ic { color: var(--acc); }
.pal-t { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-row); }
.pal-w { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tx2); font-size: var(--fs-label); }
.pal-k { margin-inline-start: auto; flex: none; padding: 1px 6px; border: 1px solid var(--ol); border-radius: 6px; color: var(--tx2); font: inherit; font-size: var(--fs-label); }
.pal-none { padding: 18px 12px; color: var(--tx2); text-align: center; }
.pal-foot { display: flex; gap: 16px; margin: 0; padding: 8px 16px; border-top: 1px solid var(--ol); color: var(--tx2); font-size: var(--fs-label); }
.pal-foot kbd { margin-inline-end: 3px; padding: 0 5px; border: 1px solid var(--ol); border-radius: 5px; font: inherit; }
.pal-catch { animation: pal-dim calc(140ms * var(--motion-scale, 1)) var(--ease-out); }
.pal { animation: pal-in calc(160ms * var(--motion-scale, 1)) var(--ease-out); transform-origin: 50% 0; }
@keyframes pal-dim { from { opacity: 0; } }
@keyframes pal-in { from { opacity: 0; transform: translateY(-6px) scale(.985); } }
html.phone .pal-catch { padding-top: calc(var(--st, 0px) + 8px); }
html.phone .pal-i { min-height: 48px; }
html.phone .pal-foot { display: none; }
@media (prefers-reduced-motion: reduce) { .pal { animation: pal-dim calc(120ms * var(--motion-scale, 1)) ease; } }
</style>
