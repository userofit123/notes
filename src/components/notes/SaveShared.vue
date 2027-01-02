<script setup>
// (R, Round B) "Save to Notes": what another app shared (text, a link, pictures, a file of text), saved as a new note in a folder of
// your choice, or added to the end of a note you pick. A window over the app (a sheet on a phone), like Settings.
import { computed, nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";
import { openMenu } from "../../core/menu.js";
import { notebook, newNote, editNote, addPicture, noteById, isShut, ensureNotebook } from "../../stores/notebook.js";
import { toast } from "../../stores/notes.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { phone } from "../../core/device.js";
import { byEdited, nameOf, snippet } from "../../lib/notebook.js";
import { fold } from "../../lib/fold.js";
import { sharedBody, sharedTitle } from "../../core/incoming.js";
import { chainOf } from "../../lib/settings.js";

const props = defineProps({ item: Object, folder: { type: String, default: null }, next: { type: String, default: "" } }); // next: what opens after this, in words
const emit = defineEmits(["close", "saved"]);
const box = ref(null);
useBack(() => true, () => emit("close"));
const swipe = useSheetSwipe(() => (phone.value ? box.value : null), () => emit("close"), { handle: ".set-head" });
onMounted(async () => { await ensureNotebook(); nextTick(() => box.value?.querySelector(".ss-title")?.focus({ preventScroll: true })); });

const mode = ref("new"); // "new" | "add"
const title = ref(sharedTitle(props.item));
const where = ref(props.folder && notebook.folders.some((f) => f.id === props.folder && !f.gone) ? props.folder : null);
const search = ref(""), busy = ref(false);
const folderPath = (id) => (id ? [...chainOf(id, notebook.folders)].reverse().map((f) => f.name).join(" › ") : "All notes");
const pics = computed(() => props.item.pictures ?? []);
const text = computed(() => String(props.item.text ?? ""));
const preview = computed(() => text.value.trim().slice(0, 240));
const folderMenu = (e) => openMenu(e, [{ label: "All notes", icon: !where.value ? "check" : "inbox", run: () => (where.value = null) },
  ...notebook.folders.filter((f) => !f.gone && !f.link).sort((a, z) => folderPath(a.id).localeCompare(folderPath(z.id))).map((f) => ({ label: folderPath(f.id), icon: where.value === f.id ? "check" : "folder", run: () => (where.value = f.id) }))], { at: e.currentTarget.getBoundingClientRect() });
const choices = computed(() => {
  const q = fold(search.value).trim();
  return notebook.notes.filter((n) => !n.gone && !n.link && !n.readonly && !isShut(n) && !n.sealed && (!q || fold(nameOf(n)).includes(q))).sort(byEdited).slice(0, 30);
});
// the pictures, put in this device's store (they go to the server with the note)
async function pictures() {
  const out = [];
  for (const p of pics.value) {
    try {
      const bytes = Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0));
      const src = await addPicture(new File([bytes], p.name || "picture", { type: p.type || "image/jpeg" }));
      if (src) out.push(src);
    } catch { /* a picture that can't be read is left out */ }
  }
  return out;
}
async function saveNew() {
  busy.value = true;
  const id = newNote({ folder: where.value }), n = noteById(id);
  const srcs = await pictures();
  editNote(id, { title: title.value.trim() || sharedTitle(props.item), body: sharedBody(text.value, srcs, n.type !== "plain") });
  busy.value = false;
  toast("Saved to Notes", { message: `In ${folderPath(where.value)}.`, key: "shared" });
  emit("saved", id);
}
async function addTo(n) {
  busy.value = true;
  const srcs = await pictures(), more = sharedBody(text.value, srcs, n.type !== "plain");
  editNote(n.id, { body: n.type === "plain" ? [n.body.trimEnd(), more].filter(Boolean).join("\n\n") : (n.body || "") + more });
  busy.value = false;
  toast("Added to the note", { message: `At the end of “${nameOf(n)}”.`, key: "shared" });
  emit("saved", n.id);
}
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section v-trap ref="box" class="set glass-pop ss" role="dialog" aria-modal="true" aria-labelledby="ss-t" tabindex="-1" @keydown.esc.stop="emit('close')" @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
      <header class="set-head">
        <h2 id="ss-t">Save to Notes</h2>
        <button class="ib sm" aria-label="Close" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="set-body ss-body">
        <div class="ss-what">
          <p v-if="preview" class="ss-text" dir="auto">{{ preview }}<template v-if="text.trim().length > 240">…</template></p>
          <p v-if="pics.length" class="ss-pics"><Icon name="image" :size="16" />{{ pics.length === 1 ? "1 picture" : `${pics.length} pictures` }}</p>
          <p v-if="item.skipped" class="ss-skip">{{ item.skipped === 1 ? "1 file was left out" : `${item.skipped} files were left out` }}: Notes takes links, text up to 1 MB and up to 10 pictures of 10 MB each.</p>
          <p v-if="item.notText" class="ss-skip">{{ item.notText === 1 ? "1 file was left out: it isn't plain text." : `${item.notText} files were left out: they aren't plain text.` }}</p>
        </div>
        <div class="seg ss-seg" role="tablist" aria-label="Save as">
          <button role="tab" :aria-selected="mode === 'new'" :class="{ on: mode === 'new' }" @click="mode = 'new'">New note</button>
          <button role="tab" :aria-selected="mode === 'add'" :class="{ on: mode === 'add' }" @click="mode = 'add'">Add to a note</button>
        </div>
        <template v-if="mode === 'new'">
          <label class="ss-lab"><span>Name</span><input v-model="title" class="ss-title" maxlength="200" dir="auto" enterkeyhint="done" @keydown.enter.prevent="saveNew" /></label>
          <div class="ss-lab"><span id="ss-fl">Folder</span><button type="button" class="ss-folder" aria-haspopup="menu" aria-labelledby="ss-fl ss-fv" @click="folderMenu"><Icon :name="where ? 'folder' : 'inbox'" :size="17" /><b id="ss-fv" dir="auto">{{ folderPath(where) }}</b><Icon name="chevron" :size="16" /></button></div>
        </template>
        <template v-else>
          <input v-model="search" class="ss-search" type="search" placeholder="Find a note" aria-label="Find a note" dir="auto" />
          <ul class="ss-list">
            <li v-for="n in choices" :key="n.id"><button type="button" class="ss-note" :disabled="busy" @click="addTo(n)"><Icon name="file" :size="16" /><span><b dir="auto">{{ nameOf(n) }}</b><small dir="auto">{{ snippet(n) || folderPath(n.folder) }}</small></span><Icon name="plus" :size="16" /></button></li>
            <li v-if="!choices.length" class="ss-none">No note by that name</li>
          </ul>
        </template>
        <p class="ss-next" role="status">{{ next }}</p>
      </div>
      <footer v-if="mode === 'new'" class="rd-foot ss-foot"><button class="btn filled" :disabled="busy" @click="saveNew"><Icon name="check" :size="16" />Save</button></footer>
    </section>
  </div>
</template>

<style>
.set.ss { width: min(520px, 100%); height: auto; max-height: min(640px, 100%); grid-template-rows: auto minmax(0, 1fr) auto; }
.ss .set-head .ib { position: relative; }
.ss-body { display: grid; align-content: start; gap: 14px; }
.ss-what { display: grid; gap: 6px; padding: 12px 14px; border-radius: var(--r-md); background: color-mix(in srgb, var(--tx) 5%, transparent); }
.ss-what p { margin: 0; }
.ss-text { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--tx); font-size: var(--fs-small); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
.ss-pics { display: flex; align-items: center; gap: 6px; color: var(--tx2); font-size: var(--fs-label); }
.ss-skip, .ss-next { color: var(--tx3, var(--tx2)); font-size: var(--fs-label); }
.ss-next { margin: 0; overflow-wrap: anywhere; }
.ss-next:empty { display: none; }
.ss-seg { justify-self: stretch; display: grid; grid-template-columns: 1fr 1fr; }
.ss-lab { display: grid; gap: 6px; }
.ss-lab > span { color: var(--tx2); font-size: var(--fs-label); font-weight: var(--fw-medium); }
.ss-folder { display: flex; align-items: center; gap: 10px; width: 100%; height: var(--field-h); padding: 0 12px 0 14px; border: 1px solid var(--ol); border-radius: var(--r-sm); background: none; color: var(--tx); font: inherit; text-align: start; cursor: pointer; transition: border-color var(--dur-1) var(--ease-out); }
.ss-folder:hover { border-color: color-mix(in srgb, var(--tx) 28%, transparent); }
.ss-folder > .icon { flex: none; color: var(--tx2); }
.ss-folder b { flex: 1; min-width: 0; font-weight: var(--fw-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ss-list { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
.ss-note { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 52px; padding: 6px 10px; border: 0; border-radius: var(--r-sm); background: none; color: var(--tx); font: inherit; text-align: start; cursor: pointer; transition: background var(--dur-1) var(--ease-out); }
.ss-note:hover, .ss-note:focus-visible { background: color-mix(in srgb, var(--tx) 6%, transparent); }
.ss-note > .icon { flex: none; color: var(--tx2); }
.ss-note > span { flex: 1; min-width: 0; display: grid; gap: 1px; }
.ss-note b { font-weight: var(--fw-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ss-note small { color: var(--tx2); font-size: var(--fs-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ss-none { padding: 16px; color: var(--tx2); text-align: center; }
.ss-foot .btn { gap: 6px; }
html.phone .set.ss { width: 100%; }
html.phone .ss-foot .btn { flex: 1; min-height: 46px; justify-content: center; }
</style>
