<script setup>
import { computed, nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";
import { noServer } from "../../core/server.js";
import { serverRoots, deviceRoots, list, pickOnDevice, linkFile, linkFolder, canLinkHere, deviceName, readFile } from "../../core/linked.js";
import { importFiles, pickFiles } from "../../core/importFiles.js";
import { toast } from "../../stores/notes.js";
import { openMenu } from "../../core/menu.js";
import { phone } from "../../core/device.js";

// Files on the server and on this device, to bring into Notes: Copy (a note of its own; the file stays as it is) or
// Link (it stays where it is, Notes shows it and saves changes back to it). A whole folder can be linked too.
const props = defineProps({ folder: { type: String, default: null } });
const emit = defineEmits(["close", "open"]);
useBack(() => true, () => emit("close"));
const box = ref(null);
const tab = ref(noServer() ? "device" : "server");
const roots = ref({ server: [], device: [] });
const at = ref(null); // { where, root, name, trail: [{ name, path }] }
const items = ref([]), busy = ref(false), err = ref("");
onMounted(async () => { nextTick(() => box.value?.focus({ preventScroll: true })); roots.value = { server: await serverRoots(), device: await deviceRoots() }; if (!roots.value.server.length && !noServer()) tab.value = canLinkHere() ? "device" : "server"; });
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
  { label: "Copy into Notes: a note of its own, the file stays as it is", icon: "copy", run: () => copy(it) },
  (at.value?.where === "server" || canLinkHere()) && { label: "Link: stays where it is, your edits are saved back to it", icon: "linkfile", run: () => link(it) },
].filter(Boolean), { at: e.currentTarget.getBoundingClientRect() });
async function copy(it) {
  busy.value = true;
  try {
    const { bytes } = await readFile({ where: at.value.where, root: at.value.root, path: it.path, device: undefined });
    const ids = await importFiles([new File([bytes], it.name)], { folder: props.folder });
    if (ids.length) { toast(`“${it.name}” is copied into Notes`); emit("open", ids[0]); }
  } catch (e) { toast("It wasn't copied", { message: e?.message ?? "", level: "error" }); }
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
// this device
async function pickCopy() {
  const { ACCEPT } = await import("../../lib/docFiles.js");
  const ids = await importFiles(await pickFiles(ACCEPT), { folder: props.folder });
  if (ids.length) emit("open", ids[0]);
}
async function pickLink() {
  const got = await pickOnDevice(false);
  let first = null;
  for (const it of got) first ??= await linkFile("device", it, { folder: props.folder, root: "" });
  if (first) { toast(got.length === 1 ? `“${got[0].name}” is linked` : `${got.length} files are linked`); emit("open", first); }
}
async function pickFolder() {
  const [f] = await pickOnDevice(true);
  if (!f) return;
  roots.value.device = await deviceRoots();
  go("device", f.root, f.name);
}
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section ref="box" class="set glass-pop fb" role="dialog" aria-modal="true" aria-labelledby="fb-t" tabindex="-1" @keydown.esc.stop="emit('close')">
      <header class="set-head">
        <h2 id="fb-t">Files</h2>
        <button class="ib sm" aria-label="Close" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="set-body">
        <div v-if="!at" class="seg even fb-tabs" role="tablist" aria-label="Where">
          <button v-if="!noServer()" role="tab" :class="{ on: tab === 'server' }" :aria-selected="tab === 'server'" @click="tab = 'server'"><Icon name="server" :size="16" />On the server</button>
          <button role="tab" :class="{ on: tab === 'device' }" :aria-selected="tab === 'device'" @click="tab = 'device'"><Icon name="devices" :size="16" />On {{ deviceName() }}</button>
        </div>
        <p v-if="!at && phone" class="muted fb-how"><b>Copy</b> makes a note of its own; the file stays as it is. <b>Link</b> leaves the file where it is: Notes shows it, and saves your changes back to it.</p>
        <!-- a computer: what this place is, and the two ways a file comes into Notes, with what each one means -->
        <div v-if="!at && !phone" class="fb-explain">
          <p v-if="tab === 'server'">These are folders on your Notes server that whoever runs it has shared with Notes (with <code>NOTES_FILES</code>, see the README). Nothing here is moved or deleted by looking.</p>
          <p v-else>Files on {{ deviceName() }}. Notes opens only the files and folders you pick, and never moves or deletes them.</p>
          <div class="fb-ways">
            <div class="fb-way"><b><Icon name="copy" :size="16" />Copy into Notes</b>
              <p>Makes a new note from the file. The note syncs to your other devices like any note. The file itself stays exactly as it was.</p>
              <small>Best for something you'll keep working on in Notes.</small></div>
            <div class="fb-way"><b><Icon name="linkfile" :size="16" />Link</b>
              <p>The file stays where it is. Notes shows it as a note, and saves your edits back into that same file, so other programs see them. If it was changed somewhere else, Notes tells you rather than saving over it.</p>
              <small>Best for files other programs use too, like a shared Word document.</small></div>
          </div>
          <p class="muted fb-how">Opens Markdown, text, web pages, Word (.docx), OpenDocument (.odt) and RTF. PDF and old Word (.doc) files open to read only.</p>
        </div>

        <!-- the places -->
        <template v-if="!at && tab === 'server'">
          <ul v-if="roots.server.length" class="fb-list">
            <li v-for="r in roots.server" :key="r.name"><button class="fb-row" @click="go('server', r.name, r.name)"><Icon name="folder" :size="18" class="fb-ic" /><span class="fb-n">{{ r.name }}</span><span class="fb-m">{{ r.rw ? "Can save" : "Read only" }}</span><Icon name="chevron" :size="15" /></button></li>
          </ul>
          <div v-else class="n-empty fb-none"><Icon name="server" :size="26" /><p>No server folders are shared with Notes yet.</p><p class="muted">Whoever runs the server can add some with <code>NOTES_FILES</code> (see the README).</p></div>
        </template>
        <template v-if="!at && tab === 'device'">
          <div class="fb-acts">
            <button class="btn tonal sm" @click="pickCopy"><Icon name="import" :size="15" />Copy files in…</button>
            <button v-if="canLinkHere()" class="btn tonal sm" @click="pickLink"><Icon name="linkfile" :size="15" />Link files…</button>
            <button v-if="canLinkHere()" class="btn tonal sm" @click="pickFolder"><Icon name="folderplus" :size="15" />Open a folder…</button>
          </div>
          <p v-if="!canLinkHere()" class="muted fb-how">In a browser, files can only be copied in. The desktop and Android apps can link them too.</p>
          <ul v-if="roots.device.length" class="fb-list">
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
          <div class="fb-acts"><button class="btn tonal sm" :disabled="busy" @click="linkHere"><Icon name="linkfile" :size="15" />Link this folder</button></div>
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
.fb { width: min(620px, 100%); height: min(720px, 100%); }
.fb-tabs button { gap: 6px; }
.fb-how { font-size: var(--fs-small); line-height: 1.5; }
.fb-explain { display: grid; gap: 12px; line-height: 1.5; }
.fb-explain > p:first-child { color: var(--tx2); }
.fb-ways { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; }
.fb-way { display: grid; gap: 4px; align-content: start; padding: 12px 14px; border-radius: var(--r-md); border: var(--card-bd); background: var(--card); box-shadow: var(--card-sh); }
.fb-way b { display: flex; align-items: center; gap: 8px; }
.fb-way b .icon { color: var(--acc); }
.fb-way p { color: var(--tx); font-size: var(--fs-small); }
.fb-way small { color: var(--tx2); font-size: var(--fs-label); }
.fb-acts { display: flex; flex-wrap: wrap; gap: 8px; }
.fb-acts .btn { gap: 6px; }
.fb-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.fb-row { width: 100%; display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 6px 8px 6px 10px; border: 0; border-radius: var(--r-sm); background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
.fb-row.file { cursor: default; }
@media (hover: hover) and (pointer: fine) { .fb-row:hover { background: var(--hover); } }
.fb-ic { flex: none; color: var(--acc); }
.fb-n { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fb-m { flex: none; color: var(--tx2); font-size: var(--fs-label); }
.fb-row > .icon:last-child { flex: none; color: var(--tx2); }
.fb-none { padding: 24px 8px; text-align: center; }
.fb-none code { font-size: .92em; }
.fb-crumbs { margin: 0; }
</style>
