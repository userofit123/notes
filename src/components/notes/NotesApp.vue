<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import Icon from "../Icon.vue";
import WhyNote from "../WhyNote.vue";
import UpdateNotice from "../app/UpdateNotice.vue";
import { phone } from "../../core/device.js";
import { lazy } from "../../core/stale.js";
import { useBack } from "../../core/back.js";
import { ask, askText } from "../../core/ask.js";
import { longPress, openMenu } from "../../core/menu.js";
import { forApp } from "../../lib/appKeys.js";
import { ago } from "../../lib/when.js";
import { findNotes, losesWords, nameOf, snippet } from "../../lib/notebook.js";
import { toast } from "../../stores/notes.js";
import { notebook, ensureNotebook, syncNotebook, liveNotes, noteById, editNote, newNote, dropEmpty, deleteNote, undelete, saveFolder, deleteFolder, addPicture } from "../../stores/notebook.js";

// The notes: folders, the notes in the chosen one, and the open note (the panes: panes.css, the n- classes). Wide
// window: all three side by side; narrower: the folders step into a menu; a phone or a small window: one at a time,
// with Back.
// Where you are is kept on `win` (App.vue keeps it on this device): nbox (which notes), nitem (the open one), nlevel
// (0 folders, 1 notes, 2 note). nnew: start a new note (Ctrl+N, the desktop app's tray).
const loadEditor = lazy(() => import("./NoteEditor.vue"));
const NoteEditor = defineAsyncComponent(loadEditor);
const props = defineProps({ win: Object });
const emit = defineEmits(["settings"]);
const win = props.win;
win.nbox ??= { kind: "all" };
win.nlevel ??= 1;

const root = ref(null), width = ref(1200), searchEl = ref(null), titleEl = ref(null), editor = ref(null), area = ref(null), picker = ref(null);
let ro, tick;
const nowAt = ref(Date.now());
onMounted(() => {
  ensureNotebook();
  loadEditor().catch(() => {}); // fetched now, so the first note opens without a wait
  if (notebook.loaded) syncNotebook();
  ro = new ResizeObserver(([e]) => { if (e.contentRect.width) width.value = e.contentRect.width; });
  ro.observe(root.value);
  tick = setInterval(() => (nowAt.value = Date.now()), 60_000);
});
onUnmounted(() => { ro?.disconnect(); clearInterval(tick); if (win.nitem) dropEmpty(win.nitem); });

const stack = computed(() => phone.value || width.value < 720);
const slim = computed(() => !stack.value && width.value < 980);
const note = computed(() => noteById(win.nitem));
const lvl = computed(() => (win.nlevel === 2 && !note.value ? 1 : win.nlevel));
const shows = (lv) => (stack.value ? lvl.value === lv : lv > 0 || !slim.value);
const dir = ref("fwd");
watch(() => win.nlevel, (n, o) => (dir.value = n > o ? "fwd" : "back"));
useBack(() => stack.value && lvl.value > 0 && lvl.value, () => (win.nlevel = Math.max(0, lvl.value - 1)));
const push = computed(() => (stack.value ? (dir.value === "fwd" ? "m-push-fwd" : "m-push-back") : "n-none"));
const paneClass = (lv) => stack.value && { "m-push-top": lvl.value === lv, "m-push-under": lvl.value === lv + 1 };

// ---- folders ----
const folders = computed(() => notebook.folders.filter((f) => !f.gone).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
const folderName = (id) => folders.value.find((f) => f.id === id)?.name;
const inFolder = computed(() => (win.nbox.kind === "folder" && folderName(win.nbox.id) ? win.nbox.id : null));
const boxName = computed(() => folderName(inFolder.value) ?? "All notes");
const all = computed(() => liveNotes());
const countIn = (id) => all.value.filter((n) => n.folder === id).length;
function pick(id) { win.nbox = id ? { kind: "folder", id } : { kind: "all" }; q.value = ""; win.nlevel = 1; }
async function addFolder() {
  const name = await askText("New folder", "", "Make", { placeholder: "Folder name" });
  if (!name) return null;
  const same = folders.value.find((f) => f.name.toLowerCase() === name.toLowerCase());
  return same ? same.id : saveFolder(name.slice(0, 80));
}
async function newFolder() { const id = await addFolder(); if (id) pick(id); }
async function renameFolder(f) {
  const name = await askText("Rename folder", "", "Rename", { value: f.name });
  if (name && name !== f.name) saveFolder(name.slice(0, 80), f.id);
}
async function removeFolder(f) {
  const n = countIn(f.id);
  if (!(await ask(`Delete the folder “${f.name}”?`, n ? `${n === 1 ? "The note in it stays" : `The ${n} notes in it stay`}, under All notes.` : "There is nothing in it.", "Delete folder"))) return;
  deleteFolder(f.id);
  if (win.nbox.id === f.id) win.nbox = { kind: "all" };
}
const folderMenu = (e, f, opts) => openMenu(e, [
  { label: "Rename…", icon: "edit", run: () => renameFolder(f) },
  "-",
  { label: "Delete folder…", icon: "trash", danger: true, run: () => removeFolder(f) },
], opts);
const below = (e) => ({ at: e.currentTarget.getBoundingClientRect() });
// the folders as a menu, where there's no room for their own pane
const pickMenu = (e) => openMenu(e, [
  { label: "All notes", icon: inFolder.value ? "inbox" : "check", run: () => pick(null) },
  ...folders.value.map((f) => ({ label: f.name, icon: inFolder.value === f.id ? "check" : "folder", run: () => pick(f.id) })),
  "-",
  { label: "New folder…", icon: "plus", run: newFolder },
  ...(inFolder.value ? [{ label: "Rename this folder…", icon: "edit", run: () => renameFolder(folders.value.find((f) => f.id === inFolder.value)) },
    { label: "Delete this folder…", icon: "trash", danger: true, run: () => removeFolder(folders.value.find((f) => f.id === inFolder.value)) }] : []),
].filter(Boolean), below(e));

// ---- the list ----
const q = ref("");
const list = computed(() => {
  const mine = (x) => !inFolder.value || x.folder === inFolder.value;
  return findNotes(all.value.filter(mine), q.value);
});
const firstRun = computed(() => notebook.loaded && !all.value.length && !folders.value.length);
function open(id) {
  if (win.nitem && win.nitem !== id) dropEmpty(win.nitem);
  win.nitem = id;
  win.nlevel = 2;
}

watch(() => [lvl.value, win.nitem], ([l], [was, id]) => { if (stack.value && was === 2 && l < 2 && id) dropEmpty(id); });
watch(() => win.nitem, () => { preview.value = false; source.value = false; }, { flush: "sync" });
async function add(type = "rich") {
  await ensureNotebook();
  q.value = "";
  open(newNote({ type, folder: inFolder.value }));
  await nextTick();
  titleEl.value?.focus({ preventScroll: true });
}
const kinds = (e) => openMenu(e, [
  { label: "Rich note", icon: "bold", run: () => add("rich") },
  { label: "Markdown note", icon: "code", run: () => add("plain") },
], below(e));
watch(() => win.nnew, (v) => { if (v) { win.nnew = false; add(); } }, { immediate: true });

// ---- the open note ----
const preview = ref(false); // a Markdown note shown as it will look
const source = ref(false); // a rich note's Markdown, to read and copy
const save = (patch) => editNote(note.value.id, patch);
const STATE = { saving: ["sync", "Saving…"], saved: ["check", "Saved"], here: ["sync", "Saved on this device", "It goes to the server when the server can be reached"],
  failed: ["info", "Not saved", "This device has no room or doesn't let Notes keep notes. Copy the text to keep it."] };
const state = computed(() => STATE[notebook.state]);
async function copyMarkdown(n) {
  try { await navigator.clipboard.writeText((n.title ? `# ${n.title}\n\n` : "") + n.body); toast("Copied as Markdown"); }
  catch { if (win.nitem !== n.id) open(n.id); n.type === "plain" ? (preview.value = false) : (source.value = true); toast("Couldn't copy", { message: "Select the text and copy it from here.", level: "warn" }); }
}
async function switchType(n) {
  if (n.type === "rich") return editNote(n.id, { type: "plain" }, { touch: false });
  const { throughRich } = await import("../../lib/noteFormat.js");
  if (losesWords(n.body, throughRich(n.body)) && !(await ask("Switch to a rich note?", "Some of this note can't be shown as rich text, like HTML tags. Those parts are removed when you edit it.", "Switch", { danger: false }))) return;
  editNote(n.id, { type: "rich" }, { touch: false });
}
function remove(n) {
  const was = JSON.parse(JSON.stringify(n)), name = nameOf(n);
  if (win.nitem === n.id) { win.nitem = null; if (win.nlevel === 2) win.nlevel = 1; }
  deleteNote(n.id);
  if (was.title.trim() || was.body.trim()) toast(`Deleted “${name}”`, { action: { label: "Undo", run: () => undelete(was) } });
}
const move = (n, folder) => editNote(n.id, { folder }, { touch: false });
const noteMenu = (e, n, opts) => openMenu(e, [
  { label: n.pinned ? "Unpin" : "Pin to the top", icon: "pin", run: () => editNote(n.id, { pinned: !n.pinned }, { touch: false }) },
  { label: "Move to", icon: "folder", items: [
    { label: "No folder", icon: n.folder && folderName(n.folder) ? "blank" : "check", run: () => move(n, null) },
    ...folders.value.map((f) => ({ label: f.name, icon: n.folder === f.id ? "check" : "blank", run: () => move(n, f.id) })),
    { label: "New folder…", icon: "plus", run: async () => { const id = await addFolder(); if (id) move(n, id); } },
  ] },
  "-",
  { label: "Copy as Markdown", icon: "copy", run: () => copyMarkdown(n) },
  n.id === win.nitem && n.type === "rich" && { label: source.value ? "Back to the note" : "Show the Markdown", icon: "code", run: () => (source.value = !source.value) },
  { label: n.type === "rich" ? "Switch to a Markdown note" : "Switch to a rich note", icon: "refresh", run: () => switchType(n) },
  "-",
  { label: "Delete note", icon: "trash", danger: true, run: () => remove(n) },
].filter(Boolean), opts);
let wanted = false; // Enter in the title before the editor was there
// The title wraps over several lines but is one line of text: Enter goes on to the note, pasted line breaks become spaces.
function titleKey(e) { if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") { e.preventDefault(); toBody(); } }
function onTitle({ target: t }) {
  if (t.value.includes("\n")) { const at = t.selectionEnd; t.value = t.value.replace(/\n/g, " "); t.setSelectionRange(at, at); }
  save({ title: t.value });
}
function toBody() { const to = editor.value ?? area.value; if (to) to.focus(); else wanted = true; }
function onReady() { if (wanted) editor.value?.focus(); wanted = false; }

// Pictures in a Markdown note: put in the text where the cursor is.
async function insertPictures(files) {
  for (const f of [...files].filter((x) => x.type.startsWith("image/"))) {
    const id = note.value?.id, src = await addPicture(f), el = area.value;
    if (!src || !el || note.value?.id !== id) continue;
    const at = el.selectionStart, md = `![${(f.name || "Picture").replace(/\.[^.]+$/, "").replace(/[[\]()\\]/g, " ").trim()}](${src})`;
    save({ body: note.value.body.slice(0, at) + md + note.value.body.slice(el.selectionEnd) });
    await nextTick();
    el.focus(); el.setSelectionRange(at + md.length, at + md.length);
  }
}
const hasPictures = (d) => [...(d?.files ?? [])].some((f) => f.type.startsWith("image/"));
function onPaste(e) { if (hasPictures(e.clipboardData) && !e.clipboardData.getData("text/plain")) { e.preventDefault(); insertPictures(e.clipboardData.files); } }
function onDrop(e) { if (hasPictures(e.dataTransfer)) { e.preventDefault(); insertPictures(e.dataTransfer.files); } }

function onKey(e) {
  if (!forApp(root.value, e)) return;
  if (e.key === "n") add();
  else if (e.key === "/" && shows(1)) searchEl.value?.focus();
  else return;
  e.preventDefault();
}
</script>

<template>
  <div ref="root" class="panes nb" :class="{ stack, 'm-push': stack, 'is-phone': phone, slim }" tabindex="-1" @keydown="onKey">
    <section v-if="firstRun" class="n-first">
      <span class="n-first-ic"><Icon name="edit" :size="28" /></span>
      <h2>Write your first note</h2>
      <p class="n-first-help">A rich note has formatting buttons and pictures. A Markdown note is plain text with a preview. You can switch later.</p>
      <div class="nb-first-go">
        <button class="btn filled" @click="add('rich')">New rich note</button>
        <button class="btn tonal" @click="add('plain')">New Markdown note</button>
      </div>
      <button class="ib nb-firstset" aria-label="Settings" data-tip="Settings" @click="emit('settings')"><Icon name="settings" :size="20" /></button>
      <UpdateNotice bar @settings="emit('settings', 'about')" />
    </section>

    <template v-else>
    <Transition :name="push" :css="stack">
    <nav v-show="shows(0)" class="n-nav" :class="paneClass(0)" aria-label="Folders">
      <div class="n-navhead"><div class="n-navbtns">
        <button class="btn tonal sm n-addbtn" @click="newFolder"><Icon name="plus" :size="16" />New folder</button>
        <button class="ib" aria-label="Settings" data-tip="Settings · Ctrl+," @click="emit('settings')"><Icon name="settings" :size="20" /></button>
      </div></div>
      <div class="n-boxes">
        <button class="n-box" :class="{ on: !stack && !inFolder }" :aria-current="!stack && !inFolder ? 'true' : undefined" @click="pick(null)">
          <span class="n-bi"><Icon name="inbox" :size="18" /></span><span class="n-bn">All notes</span><span v-if="all.length" class="n-count">{{ all.length }}</span>
          <Icon v-if="stack" name="chevron" :size="16" class="n-chev" />
        </button>
      </div>
      <div v-for="f in folders" :key="f.id" class="n-src" @contextmenu="folderMenu($event, f)" v-bind="longPress((e) => folderMenu(e, f))">
        <button class="n-box" :class="{ on: !stack && inFolder === f.id }" :aria-current="!stack && inFolder === f.id ? 'true' : undefined" @click="pick(f.id)">
          <span class="n-bi"><Icon name="folder" :size="18" /></span><span class="n-bn" dir="auto">{{ f.name }}</span><span v-if="countIn(f.id)" class="n-count">{{ countIn(f.id) }}</span>
        </button>
        <button class="ib n-more" :aria-label="`More for ${f.name}`" aria-haspopup="menu" data-tip="More" @click="folderMenu($event, f, below($event))"><Icon name="more" :size="16" /></button>
      </div>
      <p v-if="!folders.length" class="nb-hint">Folders keep notes together, like Recipes or Work.</p>
      <!-- a newer Notes, in the apps: here at the foot of the folders, or a bar along the bottom where they're hidden -->
      <UpdateNotice class="nb-upd" @settings="emit('settings', 'about')" />
    </nav>
    </Transition>

    <Transition :name="push" :css="stack">
    <section v-show="shows(1)" class="n-list" :class="paneClass(1)" :aria-label="boxName">
      <div class="n-lhead">
        <button v-if="stack" class="s-back" @click="win.nlevel = 0"><Icon name="chevron" :size="18" class="flip" />Folders</button>
        <div class="n-ltitle">
          <button v-if="slim" class="nb-pick" aria-haspopup="menu" @click="pickMenu"><h2 dir="auto">{{ boxName }}</h2><Icon name="chevron" :size="16" class="nb-down" /></button>
          <h2 v-else dir="auto">{{ boxName }}</h2>
          <div class="n-ltools nb-new">
            <button class="btn tonal sm" data-tip="New note · N" @click="add()"><Icon name="plus" :size="16" />New note</button>
            <button class="ib sm" aria-label="Choose the kind of note" data-tip="Rich or Markdown" aria-haspopup="menu" @click="kinds"><Icon name="chevron" :size="16" class="nb-down" /></button>
            <button v-if="slim" class="ib sm" aria-label="Settings" data-tip="Settings · Ctrl+," @click="emit('settings')"><Icon name="settings" :size="18" /></button>
          </div>
        </div>
        <label class="n-search"><Icon name="search" :size="16" /><input ref="searchEl" v-model="q" type="search" placeholder="Search notes" aria-label="Search notes" @keydown.esc.stop="q ? (q = '') : $event.target.blur()" /></label>
      </div>
      <div v-if="!notebook.loaded" class="n-wait w-loading"><span v-for="i in 4" :key="i" class="sk" /></div>
      <ul v-else-if="list.length" class="n-items">
        <li v-for="n in list" :key="n.id" @contextmenu="noteMenu($event, n)" v-bind="longPress((e) => noteMenu(e, n))">
          <button class="n-item unread" :class="{ on: !stack && n.id === win.nitem }" :aria-current="!stack && n.id === win.nitem ? 'true' : undefined" @click="open(n.id)">
            <span class="n-title"><bdi>{{ nameOf(n) }}</bdi></span>
            <span v-if="snippet(n) && snippet(n) !== nameOf(n)" class="n-sum" dir="auto">{{ snippet(n) }}</span>
            <span class="n-meta"><Icon v-if="n.pinned" name="pin" :size="12" aria-label="Pinned" /><span class="n-when">{{ ago(n.at, nowAt) }}</span><template v-if="!inFolder && folderName(n.folder)"><span aria-hidden="true">·</span><bdi>{{ folderName(n.folder) }}</bdi></template></span>
          </button>
        </li>
      </ul>
      <div v-else class="n-empty"><Icon :name="q ? 'search' : 'file'" :size="28" /><p v-if="q">No notes with “{{ q.trim() }}”.</p><p v-else>{{ inFolder ? "This folder is empty." : "No notes yet." }}</p>
        <button v-if="!q" class="btn tonal sm" @click="add()"><Icon name="plus" :size="16" />New note</button></div>
    </section>
    </Transition>

    <Transition :name="push" :css="stack">
    <section v-show="shows(2)" class="n-read" :class="paneClass(2)" :aria-label="note ? nameOf(note) : 'Note'">
      <template v-if="note">
        <div class="n-rbar">
          <button v-if="stack" class="s-back" @click="win.nlevel = 1"><Icon name="chevron" :size="18" class="flip" /><span>{{ boxName }}</span></button>
          <span v-if="notebook.state === 'failed'" class="nb-state failed"><WhyNote :text="state[1]" :why="state[2]" /></span>
          <span v-else class="nb-state" :class="notebook.state" :data-tip="phone ? state[2] ? `${state[1]}. ${state[2]}` : state[1] : state[2]"><Icon :name="state[0]" :size="14" /><span class="nb-state-t">{{ state[1] }}</span></span>
          <span class="grow" />
          <div v-if="note.type === 'plain'" class="seg" role="group" aria-label="Write or preview">
            <button :class="{ on: !preview }" :aria-pressed="!preview" @click="preview = false">Write</button>
            <button :class="{ on: preview }" :aria-pressed="preview" @click="preview = true">Preview</button>
          </div>
          <button v-if="note.type === 'plain' && !preview" class="ib" aria-label="Add a picture" data-tip="Add a picture" @click="picker.click()"><Icon name="image" :size="18" /></button>
          <button v-if="source" class="btn tonal sm" @click="source = false">Back to the note</button>
          <button class="ib" aria-label="More for this note" data-tip="More" aria-haspopup="menu" @click="noteMenu($event, note, below($event))"><Icon name="more" :size="18" /></button>
          <input ref="picker" type="file" accept="image/*" multiple hidden @change="insertPictures($event.target.files); $event.target.value = ''" />
        </div>
        <div class="nb-page">
          <textarea ref="titleEl" class="nb-title" rows="1" :value="note.title" maxlength="200" placeholder="Title" aria-label="Title" dir="auto" enterkeyhint="next"
                    @beforeinput="titleKey" @input="onTitle" />
          <textarea v-if="note.type === 'plain' && !preview" ref="area" class="nb-plain" :value="note.body" placeholder="Write in Markdown…" aria-label="Note, in Markdown" dir="auto" spellcheck="true"
                    @input="save({ body: $event.target.value })" @paste="onPaste" @dragover="$event.dataTransfer?.types.includes('Files') && $event.preventDefault()" @drop="onDrop" />
          <textarea v-else-if="source" class="nb-plain" :value="note.body" readonly aria-label="This note's Markdown" dir="auto" @focus="$event.target.select()" />
          <NoteEditor v-else :key="note.id + note.type" :id="note.id" ref="editor" :body="note.body" :readonly="note.type === 'plain'" :label="nameOf(note)" @change="(body, id) => editNote(id, { body })" @ready="nextTick(onReady)" />
        </div>
      </template>
      <template v-else>
        <div class="n-rbar nb-emptybar" aria-hidden="true"></div>
        <div class="n-empty nb-none"><Icon name="edit" :size="28" /><p>Choose a note, or start a new one.</p></div>
      </template>
    </section>
    </Transition>
    <UpdateNotice v-if="!shows(0) && !(stack && lvl === 2)" bar @settings="emit('settings', 'about')" />
    </template>
  </div>
</template>
