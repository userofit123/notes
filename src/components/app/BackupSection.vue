<script setup>
import { computed, ref } from "vue";
import { arriving } from "../../core/arrive.js";
import { arrivalName, clearSpool, notebook, todayName } from "../../stores/notebook.js";
import { importFiles } from "../../core/importFiles.js";
import { makeBackup, openBackup, putBack, booksHere, exportMarkdown } from "../../core/backup.js";
import { setPref } from "../../core/prefs.js";
import { sizeText } from "../../lib/books.js";
import { saveFile } from "../../lib/saveFile.js";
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
const many = (n, one, more = one + "s") => `${n} ${n === 1 ? one : more}`;
// (R) With books or without them: this device remembers the last choice. They can add many GB, so how much is said first.
const books = computed(booksHere);
const withBooks = computed(() => notebook.prefs?.backupBooks !== false);
const step = ref(""); // the book going in or coming back now: "2 of 5"
const onBook = (i, of) => (step.value = ` ${i} of ${many(of, "book")}`);
// (the backup itself and putting one back: core/backup.js)
async function backup() {
  busy.value = "backup"; say("backup", "");
  try {
    const size = books.value.size, r = await makeBackup({ books: withBooks.value, onBook }), zip = r.data instanceof Blob;
    step.value = "";
    if (await saveFile(`notes-backup-${todayName()}.${zip ? "zip" : "json"}`, r.data, zip ? "application/zip" : "application/json")) {
      const out = r.noFile && !zip && !withBooks.value, left = [cantRead(r.noRead), r.noFile && !out && `the ${r.noFile === 1 ? "file of 1 book" : `files of ${r.noFile} books`} couldn't be read, so only ${r.noFile === 1 ? "its name is" : "their names are"} in it`, r.unread && `${r.unread} ${r.unread === 1 ? "note isn't" : "notes aren't"} kept on this device and couldn't be read from the server now`, r.locked && `${r.locked} locked ${r.locked === 1 ? "note isn't" : "notes aren't"} in it: unlock ${r.locked === 1 ? "it" : "them"} first`, r.missed && `${r.missed} ${r.missed === 1 ? "picture" : "pictures"} couldn't be read`].filter(Boolean);
      const text = left.join("; ");
      say("backup", `Saved ${many(r.notes, "note")}${r.books ? ` and ${many(r.books, "book")}` : ""}.${out ? ` Without books: ${r.noFile === 1 ? "the file of 1 book isn't" : `the files of ${r.noFile} books aren't`} in it (${sizeText(size)}), only ${r.noFile === 1 ? "its name" : "their names"}.` : ""}${r.linkedBooks ? ` ${many(r.linkedBooks, "linked book")} ${r.linkedBooks === 1 ? "stays where it is, so its file isn't" : "stay where they are, so their files aren't"} in it.` : ""}${text ? ` ${text[0].toUpperCase()}${text.slice(1)}.` : ""}`, left.length > 0);
    }
  } catch (e) { say("backup", e?.name === "QuotaExceededError" ? "There isn't enough room on this device to make the backup with books. Make room, or choose Without books." : "Couldn't make the backup. Try again.", true); }
  finally { busy.value = ""; step.value = ""; clearSpool(); }
}

const cantRead = (names) => names.length && `${many(names.length, "linked file")} couldn't be read, so ${names.length === 1 ? "it isn't" : "they aren't"} in it: ${names.slice(0, 5).map((t) => `“${t}”`).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}`;
// (R, decision 18) every note as a Markdown file, folders as folders, in one .zip
async function exportMd() {
  busy.value = "md"; say("md", "");
  try {
    const r = await exportMarkdown();
    if (await saveFile(`notes-markdown-${todayName()}.zip`, r.blob, "application/zip")) {
      const left = [cantRead(r.noRead), r.unread && `${r.unread} ${r.unread === 1 ? "note isn't" : "notes aren't"} kept on this device and couldn't be read from the server now`, r.locked && `${r.locked} locked ${r.locked === 1 ? "note isn't" : "notes aren't"} in it: unlock ${r.locked === 1 ? "it" : "them"} first`, r.books && `${r.books} ${r.books === 1 ? "book isn't" : "books aren't"} in it (${r.books === 1 ? "it has" : "they have"} ${r.books === 1 ? "its" : "their"} own ${r.books === 1 ? "file" : "files"})`, r.missed && `${r.missed} ${r.missed === 1 ? "picture" : "pictures"} couldn't be read`].filter(Boolean);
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
    const { b, fileOf } = await openBackup(file);
    const { added, same, badPictures, books: back, noFile, damaged, locked } = await putBack(b, { fileOf, onBook });
    say("restore", `${added} ${added === 1 ? "note" : "notes"} put back.${back ? ` ${many(back, "book file")} came with ${added === 1 ? "it" : "them"}.` : ""}${noFile ? ` ${noFile === 1 ? "1 book has no file here. Open it" : `${noFile} books have no file here. Open one`} to add its file again.` : ""}${damaged ? ` ${damaged === 1 ? "The backup's copy of 1 book is damaged. Open the book" : `The backup's copies of ${damaged} books are damaged. Open each book`} to add its file again.` : ""}${same ? ` ${same} ${same === 1 ? "was" : "were"} already here.` : ""}${locked ? ` ${locked} ${locked === 1 ? "needs its" : "need their"} own password first, so ${locked === 1 ? "it wasn't" : "they weren't"} put back.` : ""}${badPictures ? ` ${badPictures} ${badPictures === 1 ? "picture" : "pictures"} in it couldn't be read.` : ""}`, !!(badPictures || damaged));
  } catch (err) {
    // (only a file that isn't one is called that: anything else that went wrong is said as it is, S-5)
    say("restore", err.big ? "That file is too big." : err.notBackup || err.message === "not a backup" ? "That file isn't a Notes backup, or it's damaged." : "Part of the backup couldn't be put back. Try again: what's already here isn't added twice.", true);
  }
  finally { busy.value = ""; step.value = ""; }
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
      <div v-if="books.count" class="srow">
        <span class="lbl"><b>Books</b><small class="wrap">{{ withBooks ? `${many(books.count, "book")}, which ${books.count === 1 ? "adds" : "add"} ${sizeText(books.size)}.` : `${many(books.count, "book")} (${sizeText(books.size)}) left out. The backup has only ${books.count === 1 ? "its name" : "their names"}.` }}</small></span>
        <div class="seg" role="radiogroup" aria-label="Books in the backup">
          <button v-for="(l, v) in ['With books', 'Without books']" :key="v" role="radio" :disabled="!!busy" :class="{ on: withBooks === !v }" :aria-checked="withBooks === !v" @click="setPref('backupBooks', !v)">{{ l }}</button>
        </div>
      </div>
      <div class="set-acts">
        <button class="btn tonal sm" :disabled="!!busy" @click="backup"><Icon name="download" :size="15" />{{ busy === "backup" ? `Making the backup…${step}` : "Download a backup" }}</button>
        <label class="btn ghost sm bk-file" :class="{ off: !!busy }"><Icon name="upload" :size="15" />{{ busy === "restore" ? `Putting it back…${step}` : "Put a backup back" }}<input type="file" accept=".json,application/json,.zip,application/zip" :disabled="!!busy" @change="restore" /></label>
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
