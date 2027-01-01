<script setup>
import { ref } from "vue";
import { arriving } from "../../core/arrive.js";
import { arrivalName } from "../../stores/notebook.js";
import { importFiles } from "../../core/importFiles.js";
import { makeBackup, putBack, exportMarkdown } from "../../core/backup.js";
import { saveFile, readFile } from "../../lib/saveFile.js";
import Icon from "../Icon.vue";

// Settings > Backup: every note, folder and picture in one file that can be put back (here or on another device), and
// files added as notes. It works from this device's copy of the notes, so it works without a server too.
const busy = ref("");
const msg = ref({});
// (the kinds Notes opens; the file readers load only when they're needed)
const ACCEPT = ref(".md,.txt");
// (R) books too: importFiles adds them as books
Promise.all([import("../../lib/docFiles.js"), import("../../lib/books.js")]).then(([d, b]) => (ACCEPT.value = b.pickAccept(d.ACCEPT))).catch(() => {});
const say = (k, text, bad = false) => (msg.value = { ...msg.value, [k]: { text, bad } });
// (the backup itself and putting one back: core/backup.js)
async function backup() {
  busy.value = "backup"; say("backup", "");
  try {
    const r = await makeBackup();
    const day = new Date().toISOString().slice(0, 10);
    if (await saveFile(`notes-backup-${day}.json`, r.data, "application/json")) {
      const left = [r.unread && `${r.unread} ${r.unread === 1 ? "note isn't" : "notes aren't"} kept on this device and couldn't be read from the server now`, r.locked && `${r.locked} locked ${r.locked === 1 ? "note isn't" : "notes aren't"} in it: unlock ${r.locked === 1 ? "it" : "them"} first`, r.missed && `${r.missed} ${r.missed === 1 ? "picture" : "pictures"} couldn't be read`].filter(Boolean);
      say("backup", `Saved ${r.notes} ${r.notes === 1 ? "note" : "notes"}.${left.length ? ` ${left.join("; ")}.` : ""}`, left.length > 0);
    }
  } catch { say("backup", "Couldn't make the backup. Try again.", true); }
  finally { busy.value = ""; }
}

// (R, decision 18) every note as a Markdown file, folders as folders, in one .zip
async function exportMd() {
  busy.value = "md"; say("md", "");
  try {
    const r = await exportMarkdown();
    const day = new Date().toISOString().slice(0, 10);
    if (await saveFile(`notes-markdown-${day}.zip`, r.blob, "application/zip")) {
      const left = [r.unread && `${r.unread} ${r.unread === 1 ? "note isn't" : "notes aren't"} kept on this device and couldn't be read from the server now`, r.locked && `${r.locked} locked ${r.locked === 1 ? "note isn't" : "notes aren't"} in it: unlock ${r.locked === 1 ? "it" : "them"} first`, r.books && `${r.books} ${r.books === 1 ? "book isn't" : "books aren't"} in it (${r.books === 1 ? "it has" : "they have"} ${r.books === 1 ? "its" : "their"} own ${r.books === 1 ? "file" : "files"})`, r.missed && `${r.missed} ${r.missed === 1 ? "picture" : "pictures"} couldn't be read`].filter(Boolean);
      say("md", `Saved ${r.notes} ${r.notes === 1 ? "note" : "notes"} as Markdown files.${left.length ? ` ${left.join("; ")}.` : ""}`, false);
    }
  } catch { say("md", "Couldn't make the files. Try again.", true); }
  finally { busy.value = ""; }
}

async function restore(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  busy.value = "restore"; say("restore", "");
  try {
    let b;
    try { b = JSON.parse(await readFile(file, 500_000_000)); } catch (err) { throw Object.assign(err, { notBackup: !err.big }); }
    const { added, same, badPictures } = await putBack(b);
    say("restore", `${added} ${added === 1 ? "note" : "notes"} put back.${same ? ` ${same} ${same === 1 ? "was" : "were"} already here.` : ""}${badPictures ? ` ${badPictures} ${badPictures === 1 ? "picture" : "pictures"} in it couldn't be read.` : ""}`, !!badPictures);
  } catch (err) {
    // (only a file that isn't one is called that: anything else that went wrong is said as it is, S-5)
    say("restore", err.big ? "That file is too big." : err.notBackup || err.message === "not a backup" ? "That file isn't a Notes backup." : "Part of the backup couldn't be put back. Try again: what's already here isn't added twice.", true);
  }
  finally { busy.value = ""; }
}

// Files as notes, the same way as Files > Copy files: every kind Notes opens, each named after its file (S-19)
async function addFiles(e) {
  const files = [...(e.target.files ?? [])];
  e.target.value = "";
  if (!files.length) return;
  busy.value = "files"; say("files", "");
  try {
    const to = await arriving("import");
    if (!to) return;
    const ids = await importFiles(files, { folder: to });
    const skipped = files.length - ids.length;
    say("files", `${ids.length} ${ids.length === 1 ? "note" : "notes"} added.${skipped ? ` ${skipped} ${skipped === 1 ? "file" : "files"} couldn't be read.` : ""}`, !!skipped);
  } finally { busy.value = ""; }
}
</script>

<template>
  <div class="set-tab">
    <section class="set-sec" aria-labelledby="bk-all">
      <h3 id="bk-all">Everything</h3>
      <p class="muted set-note">One file with every note, folder and picture. Putting it back adds its notes next to the ones here: nothing here is changed.</p>
      <div class="set-acts">
        <button class="btn tonal sm" :disabled="!!busy" @click="backup"><Icon name="download" :size="15" />{{ busy === "backup" ? "Making the backup…" : "Download a backup" }}</button>
        <label class="btn ghost sm bk-file" :class="{ off: !!busy }"><Icon name="upload" :size="15" />{{ busy === "restore" ? "Putting it back…" : "Put a backup back" }}<input type="file" accept=".json,application/json" :disabled="!!busy" @change="restore" /></label>
      </div>
      <p v-if="msg.backup?.text" :class="msg.backup.bad ? 'err' : 'muted set-note'" role="status">{{ msg.backup.text }}</p>
      <p v-if="msg.restore?.text" :class="msg.restore.bad ? 'err' : 'muted set-note'" role="status">{{ msg.restore.text }}</p>
    </section>

    <section class="set-sec" aria-labelledby="bk-md">
      <h3 id="bk-md">Markdown files</h3>
      <p class="muted set-note">Every note as a Markdown file any app can open, with your folders as folders and the pictures beside them, in one .zip. To move your notes back into Notes later, use a backup.</p>
      <div class="set-acts">
        <button class="btn tonal sm" :disabled="!!busy" @click="exportMd"><Icon name="download" :size="15" />{{ busy === "md" ? "Making the files…" : "Export as Markdown files" }}</button>
      </div>
      <p v-if="msg.md?.text" :class="msg.md.bad ? 'err' : 'muted set-note'" role="status">{{ msg.md.text }}</p>
    </section>

    <section class="set-sec" aria-labelledby="bk-in">
      <h3 id="bk-in">Add notes from files</h3>
      <p class="muted set-note">Markdown, text, Word, OpenDocument, RTF, HTML or PDF files, each one a note of its own, and books (EPUB, Kindle, FictionBook, comic books, Xteink). You can pick several at once. They go into the folder <b>{{ arrivalName("import") }}</b>.</p>
      <div class="set-acts">
        <label class="btn tonal sm bk-file" :class="{ off: !!busy }"><Icon name="upload" :size="15" />{{ busy === "files" ? "Adding…" : "Choose files" }}<input type="file" multiple :accept="ACCEPT" :disabled="!!busy" @change="addFiles" /></label>
      </div>
      <p v-if="msg.files?.text" :class="msg.files.bad ? 'err' : 'muted set-note'" role="status">{{ msg.files.text }}</p>
    </section>
  </div>
</template>
