<script setup>
import { vSheet } from "../../lib/sheetSwipe.js";
import { computed, nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";
import { noServer } from "../../core/server.js";
import { serverRoots, deviceRoots, list, pickOnDevice, linkFile, linkFolder, canLinkHere, deviceName, readFile, bookFrom } from "../../core/linked.js";
import { importFiles, pickFiles } from "../../core/importFiles.js";
import { copyTree, entriesOf, pickFolderInBrowser } from "../../core/importFolder.js";
import { toast } from "../../stores/notes.js";
import { openMenu } from "../../core/menu.js";
import { phone } from "../../core/device.js";

// Files on the server and on this device, to bring into Notes: Copy (a note of its own; the file stays as it is) or
// Link (it stays where it is, Notes shows it and saves changes back to it). Files or a whole folder, either way: a copied
// folder keeps the folders in it (Obsidian too: src/core/importFolder.js). Each way is a block holding its own buttons
// (R: "the blocks could be buttons themselves or have buttons in them").
const props = defineProps({ folder: { type: String, default: null } });
const emit = defineEmits(["close", "open", "folder"]);
useBack(() => true, () => emit("close"));
const box = ref(null);
const tab = ref(noServer() ? "device" : "server");
const roots = ref({ server: [], device: [] });
const at = ref(null); // { where, root, name, trail: [{ name, path }] }
// (audit N-12) Back (and Esc) inside a folder goes up one level, as in the notes list; at the list of places it closes Files
// (review 7) one level at a time: a folder inside it goes back to its parent, the shared folder itself to the places
useBack(() => at.value && `${at.value.root}:${at.value.trail.length}`, () => (at.value.trail.length ? go(at.value.where, at.value.root, at.value.name, at.value.trail.slice(0, -1)) : (at.value = null)));
const items = ref([]), busy = ref(false), err = ref("");
onMounted(async () => { nextTick(() => box.value?.focus({ preventScroll: true })); roots.value = { server: await serverRoots(), device: await deviceRoots() }; if (!roots.value.server.length) tab.value = "device"; /* nothing shared on the server: this device is where files come from */ });
const path = computed(() => at.value?.trail.at(-1)?.path ?? "");
async function go(where, root, name, trail = []) {
  at.value = { where, root, name, trail };
  busy.value = true; err.value = "";
  try { items.value = await list(where, root, trail.at(-1)?.path ?? ""); } catch { items.value = []; err.value = "This folder can't be opened."; }
  busy.value = false;
}
const into = (it) => go(at.value.where, at.value.root, at.value.name, [...at.value.trail, { name: it.name, path: it.path }]);
const up = (k) => (k < 0 ? (at.value = null) : go(at.value.where, at.value.root, at.value.name, at.value.trail.slice(0, k + 1)));
const size = (b) => (b == null ? "" : b < 1024 ? `${b} B` : b < 1_048_576 ? `${Math.round(b / 1024)} KB` : `${(b / 1_048_576).toFixed(1)} MB`);

// A file: a tap asks what to do with it, and says what each choice means
const fileMenu = (e, it) => openMenu(e, [
  { head: it.name },
  { label: "Import into Notes: a note of its own, the file stays as it is", icon: "copy", run: () => copy(it) },
  (at.value?.where === "server" || canLinkHere()) && { label: "Link: stays where it is, your edits are saved back to it", icon: "linkfile", run: () => link(it) },
].filter(Boolean), { at: e.currentTarget.getBoundingClientRect() });
async function copy(it) {
  busy.value = true;
  try {
    const l = { where: at.value.where, root: at.value.root, path: it.path, name: it.name };
    // (R) a book is read in pieces, so one over the documents' 30 MB comes in too
    const { isBookName } = await import("../../lib/books.js");
    const file = isBookName(it.name) ? (await bookFrom(l)).file : new File([(await readFile(l)).bytes], it.name);
    const ids = await importFiles([file], { folder: props.folder });
    if (ids.length) { toast(`Imported “${it.name}” into Notes`); emit("open", ids[0]); }
  } catch (e) { toast("It wasn't imported", { message: e?.message ?? "", level: "error" }); }
  busy.value = false;
}
async function link(it) {
  const id = await linkFile(at.value.where, { ...it, root: at.value.root }, { folder: props.folder, root: at.value.root });
  toast(`“${it.name}” is linked`, { message: "It stays where it is. Changes you make in Notes are saved back to it." });
  emit("open", id);
}
async function linkHere() {
  const name = at.value.trail.at(-1)?.name ?? at.value.name;
  await linkFolder(at.value.where, { name, root: at.value.root, path: path.value }, { parent: null });
  toast(`The folder “${name}” is linked`, { message: "Its files show in Notes, and stay where they are." });
  emit("close");
}
// A whole folder copied in, with what's inside it: { name, done, total } while it runs
const copying = ref(null);
async function copyFolder(name, entries) {
  if (!entries?.length) { toast(`“${name}” has nothing Notes can open`, { level: "warn" }); return; }
  copying.value = { name, done: 0, total: 0 };
  try {
    const got = await copyTree(entries, { name, parent: props.folder, onProgress: (done, total) => (copying.value = { name, done, total }) });
    toast(`Imported “${name}” into Notes`, { message: [`${got.notes} ${got.notes === 1 ? "note" : "notes"}, in its own folders. The files stay as they were.`, got.skipped.length ? `${got.skipped.length} ${got.skipped.length === 1 ? "file wasn't" : "files weren't"} added: ${got.skipped.slice(0, 3).join(", ")}${got.skipped.length > 3 ? "…" : ""}` : ""].filter(Boolean).join(" "), level: got.skipped.length ? "warn" : "info", life: 10000 });
    emit("folder", got.folder);
  } catch (e) { toast("The folder wasn't imported", { message: e?.message ?? "", level: "error" }); }
  copying.value = null;
}
async function copyHere() {
  const name = at.value.trail.at(-1)?.name ?? at.value.name;
  copying.value = { name, done: 0, total: 0 };
  const entries = await entriesOf(at.value.where, at.value.root, path.value);
  await copyFolder(name, entries);
}
async function pickCopyFolder() {
  if (canLinkHere()) {
    const [f] = await pickOnDevice(true);
    if (!f) return;
    copying.value = { name: f.name, done: 0, total: 0 };
    await copyFolder(f.name, await entriesOf("device", f.root, ""));
  } else {
    const got = await pickFolderInBrowser();
    if (got) await copyFolder(got.name, got.entries);
  }
}
async function pickLinkFolder() {
  const [f] = await pickOnDevice(true);
  if (!f) return;
  const id = await linkFolder("device", { name: f.name, root: f.root, path: "" }, { parent: props.folder });
  toast(`The folder “${f.name}” is linked`, { message: "Its files show in Notes, and stay where they are." });
  emit("folder", id);
}
// this device
async function pickCopy() {
  const { ACCEPT } = await import("../../lib/docFiles.js");
  const { pickAccept } = await import("../../lib/books.js");
  const ids = await importFiles(await pickFiles(pickAccept(ACCEPT)), { folder: props.folder });
  if (ids.length) emit("open", ids[0]);
}
async function pickLink() {
  const got = await pickOnDevice(false);
  let first = null;
  for (const it of got) first ??= await linkFile("device", it, { folder: props.folder, root: "" });
  if (first) { toast(got.length === 1 ? `“${got[0].name}” is linked` : `${got.length} files are linked`); emit("open", first); }
}
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section v-trap ref="box" class="set glass-pop fb" v-sheet="{ close: () => emit('close'), handle: '.set-head' }" role="dialog" aria-modal="true" aria-labelledby="fb-t" tabindex="-1" @keydown.esc.stop="emit('close')">
      <header class="set-head">
        <h2 id="fb-t">Files</h2>
        <button class="ib sm" aria-label="Close" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="set-body">
        <div v-if="!at" class="seg even fb-tabs" role="tablist" aria-label="Where">
          <button v-if="!noServer()" role="tab" :class="{ on: tab === 'server' }" :aria-selected="tab === 'server'" @click="tab = 'server'"><Icon name="server" :size="16" />On the server</button>
          <button role="tab" :class="{ on: tab === 'device' }" :aria-selected="tab === 'device'" @click="tab = 'device'"><Icon name="devices" :size="16" />On {{ deviceName() }}</button>
        </div>
        <p v-if="!at" class="muted fb-where">{{ tab === "server" ? "Folders on your Notes server that whoever runs it has shared with Notes. Open one to copy or link what's in it." : `Files on ${deviceName()}. Notes only opens what you pick, and never moves or deletes it.` }}</p>
        <!-- copying a folder: how far it has got -->
        <div v-if="copying" class="fb-busy" role="status" aria-live="polite">
          <span class="fb-spin" aria-hidden="true" /><span><b>Importing “{{ copying.name }}”</b><small>{{ copying.total ? `${copying.done} of ${copying.total} files` : "Looking through its folders…" }}</small></span>
          <span v-if="copying.total" class="fb-bar" aria-hidden="true"><i :style="{ transform: `scaleX(${copying.done / copying.total})` }" /></span>
        </div>
        <!-- this device: the two ways in, each a block with its own buttons -->
        <div v-if="!at && tab === 'device'" class="fb-ways">
          <section class="fb-way" aria-labelledby="fb-copy">
            <header><Icon name="copy" :size="18" /><span><b id="fb-copy">Import into Notes</b><small>New notes of their own, on all your devices. The files stay as they were.</small></span></header>
            <button class="fb-act" :disabled="!!copying" @click="pickCopy"><Icon name="file" :size="18" /><span><b>Import files</b><small>One or more documents or books</small></span><Icon name="chevron" :size="15" class="fb-go" /></button>
            <button class="fb-act" :disabled="!!copying" @click="pickCopyFolder"><Icon name="folder" :size="18" /><span><b>Import a folder</b><small>With the folders in it. An Obsidian folder keeps its links and pictures.</small></span><Icon name="chevron" :size="15" class="fb-go" /></button>
          </section>
          <section class="fb-way" :class="{ off: !canLinkHere() }" aria-labelledby="fb-link">
            <header><Icon name="linkfile" :size="18" /><span><b id="fb-link">Link</b><small>The files stay where they are. Notes shows them, and saves your edits back to them.</small></span></header>
            <template v-if="canLinkHere()">
              <button class="fb-act" @click="pickLink"><Icon name="file" :size="18" /><span><b>Link files</b><small>Best for files other programs use too</small></span><Icon name="chevron" :size="15" class="fb-go" /></button>
              <button class="fb-act" @click="pickLinkFolder"><Icon name="folder" :size="18" /><span><b>Link a folder</b><small>New files in it show up in Notes</small></span><Icon name="chevron" :size="15" class="fb-go" /></button>
            </template>
            <p v-else class="fb-off">Linking needs the desktop or Android app. A browser can only copy files in.</p>
          </section>
        </div>
        <p v-if="!at && tab === 'device'" class="muted fb-how">Notes opens Markdown, text, web pages, Word (.docx), OpenDocument (.odt) and RTF. PDF, old Word (.doc) and books (EPUB, Kindle, FB2, comics, Xteink and more) open to read.</p>
        <!-- the places -->
        <template v-if="!at && tab === 'server'">
          <ul v-if="roots.server.length" class="fb-list">
            <li v-for="r in roots.server" :key="r.name"><button class="fb-row" @click="go('server', r.name, r.name)"><Icon name="folder" :size="18" class="fb-ic" /><span class="fb-n">{{ r.name }}</span><span class="fb-m">{{ r.rw ? "Can save" : "Read only" }}</span><Icon name="chevron" :size="15" /></button></li>
          </ul>
          <div v-else class="n-empty fb-none"><Icon name="server" :size="26" /><p>No server folders are shared with Notes yet.</p><p class="muted">Whoever looks after your server can share some. Until then, files come in from this device.</p></div>
        </template>
        <template v-if="!at && tab === 'device' && roots.device.length">
          <h3 class="fb-h">Folders you've opened</h3>
          <ul class="fb-list">
            <li v-for="r in roots.device" :key="r.root"><button class="fb-row" @click="go('device', r.root, r.name)"><Icon name="folder" :size="18" class="fb-ic" /><span class="fb-n">{{ r.name }}</span><Icon name="chevron" :size="15" /></button></li>
          </ul>
        </template>

        <!-- inside a folder -->
        <template v-if="at">
          <nav class="nb-crumbs fb-crumbs" aria-label="Where you are">
            <button class="nb-crumb" @click="up(-1)">{{ at.where === "server" ? "Server" : "This device" }}</button>
            <Icon name="chevron" :size="13" class="nb-crumb-sep" />
            <button v-if="at.trail.length" class="nb-crumb" @click="go(at.where, at.root, at.name)">{{ at.name }}</button><span v-else class="nb-crumb here">{{ at.name }}</span>
            <template v-for="(t, k) in at.trail" :key="t.path"><Icon name="chevron" :size="13" class="nb-crumb-sep" /><button v-if="k < at.trail.length - 1" class="nb-crumb" @click="up(k)">{{ t.name }}</button><span v-else class="nb-crumb here">{{ t.name }}</span></template>
          </nav>
          <div class="fb-ways two">
            <button class="fb-act solo" :disabled="busy || !!copying" @click="copyHere"><Icon name="copy" :size="18" /><span><b>Import this folder</b><small>New notes, with the folders in it</small></span></button>
            <button class="fb-act solo" :disabled="busy || !!copying" @click="linkHere"><Icon name="linkfile" :size="18" /><span><b>Link this folder</b><small>Stays here, edits saved back</small></span></button>
          </div>
          <div v-if="busy && !items.length" class="n-wait w-loading"><span v-for="i in 3" :key="i" class="sk" /></div>
          <p v-else-if="err" class="ask-err">{{ err }}</p>
          <p v-else-if="!items.length" class="muted">No notes or documents in here.</p>
          <ul v-else class="fb-list">
            <li v-for="it in items" :key="it.path">
              <button v-if="it.dir" class="fb-row" @click="into(it)"><Icon name="folder" :size="18" class="fb-ic" /><span class="fb-n">{{ it.name }}</span><Icon name="chevron" :size="15" /></button>
              <button v-else class="fb-row file" :disabled="busy" aria-haspopup="menu" @click="fileMenu($event, it)"><Icon name="file" :size="18" class="fb-ic" /><span class="fb-n">{{ it.name }}</span><span class="fb-m">{{ size(it.size) }}</span><Icon name="more" :size="16" /></button>
            </li>
          </ul>
        </template>
      </div>
    </section>
  </div>
</template>

<style>
.fb { width: min(640px, 100%); height: min(740px, 100%); }
.fb .set-body { display: grid; align-content: start; gap: 14px; }
.fb-tabs button { gap: 6px; }
.fb-where { font-size: var(--fs-small); line-height: 1.5; color: var(--tx2); }
.fb-how { font-size: var(--fs-label); line-height: 1.5; color: var(--tx2); }
.fb-h { font-size: var(--fs-label); font-weight: var(--fw-bold); color: var(--tx2); text-transform: none; margin: 6px 0 -6px; }
/* the two ways in: each a block, its buttons inside it */
.fb-ways { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 12px; }
.fb-ways.two { grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
.fb-way { display: grid; align-content: start; gap: 4px; padding: 6px; border-radius: var(--r-lg, var(--r-md)); border: var(--card-bd); background: var(--card); box-shadow: var(--card-sh); }
.fb-way > header { display: flex; gap: 10px; padding: 10px 10px 8px; }
.fb-way > header > .icon { flex: none; color: var(--acc); margin-top: 2px; }
.fb-way > header span, .fb-act span { display: grid; gap: 2px; min-width: 0; }
.fb-way > header small { color: var(--tx2); font-size: var(--fs-label); line-height: 1.4; text-wrap: pretty; }
.fb-act { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 8px 10px; border: 0; border-radius: var(--r-md); background: color-mix(in srgb, var(--acc) 7%, transparent); color: inherit; font: inherit; text-align: start; cursor: pointer;
  transition: background-color var(--d-hover, 120ms) ease, transform var(--d-press) var(--ease-out); }
.fb-act > .icon:first-child { flex: none; color: var(--acc); }
.fb-act span { flex: 1; }
.fb-act small { color: var(--tx2); font-size: var(--fs-label); line-height: 1.35; }
.fb-act .fb-go { flex: none; color: var(--tx2); transition: translate var(--d-s) var(--ease-out); }
.fb-act:active:not(:disabled) { transform: scale(0.98); }
.fb-act:disabled { opacity: 0.55; cursor: default; }
.fb-act.solo { border: var(--card-bd); background: var(--card); box-shadow: var(--card-sh); }
.fb-act:focus-visible { outline: 2px solid var(--acc); outline-offset: 2px; }
@media (hover: hover) and (pointer: fine) {
  .fb-act:hover:not(:disabled) { background: color-mix(in srgb, var(--acc) 13%, transparent); }
  .fb-act:hover:not(:disabled) .fb-go { translate: 2px 0; }
}
.fb-off { margin: 0 10px 10px; padding: 10px 12px; border-radius: var(--r-md); background: var(--hover); color: var(--tx2); font-size: var(--fs-label); line-height: 1.45; }
/* copying a folder */
.fb-busy { display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 4px 12px; padding: 12px 14px; border-radius: var(--r-md); background: color-mix(in srgb, var(--acc) 10%, transparent); }
.fb-busy span:not(.fb-spin, .fb-bar) { display: grid; gap: 2px; }
.fb-busy small { color: var(--tx2); font-size: var(--fs-label); font-variant-numeric: tabular-nums; }
.fb-spin { width: 18px; height: 18px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--acc) 30%, transparent); border-top-color: var(--acc); animation: fb-spin 800ms linear infinite; /* (a spinner keeps turning whatever the setting: it says work is going on) */ }
.fb-bar { grid-column: 1 / -1; height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--acc) 18%, transparent); overflow: hidden; }
.fb-bar i { display: block; height: 100%; background: var(--acc); transform-origin: left; transition: transform var(--d-m) var(--ease-out); }
:root[dir=rtl] .fb-bar i { transform-origin: right; }
@keyframes fb-spin { to { rotate: 360deg; } }
@media (prefers-reduced-motion: reduce) { .fb-spin { animation-duration: 2s; } .fb-act, .fb-act .fb-go, .fb-bar i { transition: none; } }
.fb-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.fb-row { width: 100%; display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 6px 8px 6px 10px; border: 0; border-radius: var(--r-sm); background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; transition: background-color var(--d-hover, 120ms) ease, transform var(--d-press) var(--ease-out); }
.fb-row:active:not(:disabled) { transform: scale(0.985); }
.fb-row.file { cursor: default; }
@media (hover: hover) and (pointer: fine) { .fb-row:hover { background: var(--hover); } }
.fb-ic { flex: none; color: var(--acc); }
.fb-n { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fb-m { flex: none; color: var(--tx2); font-size: var(--fs-label); }
.fb-row > .icon:last-child { flex: none; color: var(--tx2); }
.fb-none { padding: 24px 8px; text-align: center; }
.fb-none code { font-size: .92em; }
.fb-crumbs { margin: 0; }
html.phone .fb-act { min-height: 60px; }
</style>
