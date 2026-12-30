<script setup>
import { ref } from "vue";
import { addNote } from "../../stores/notebook.js";
import { makeBackup, putBack } from "../../core/backup.js";
import { saveFile, readFile } from "../../lib/saveFile.js";
import Icon from "../Icon.vue";

// Settings > Backup: every note, folder and picture in one file that can be put back (here or on another device), and
// Markdown or text files added as notes. It works from this device's copy of the notes, so it works without a server too.
const busy = ref("");
const msg = ref({});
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

async function restore(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  busy.value = "restore"; say("restore", "");
  try {
    const { added, same } = await putBack(JSON.parse(await readFile(file, 500_000_000)));
    say("restore", `${added} ${added === 1 ? "note" : "notes"} put back.${same ? ` ${same} ${same === 1 ? "was" : "were"} already here.` : ""}`);
  } catch (err) { say("restore", err.big ? "That file is too big." : "That file isn't a Notes backup.", true); }
  finally { busy.value = ""; }
}

// Markdown and text files, each as a Markdown note named after its file (a heading on its first line names it instead).
async function addFiles(e) {
  const files = [...(e.target.files ?? [])];
  e.target.value = "";
  if (!files.length) return;
  busy.value = "files"; say("files", "");
  let added = 0, skipped = 0;
  for (const f of files) {
    try {
      let body = (await readFile(f, 1_000_000)).replace(/\r\n?/g, "\n"), title = f.name.replace(/\.(md|markdown|mdown|mkd|txt|text)$/i, "");
      const h = body.match(/^#\s+(.+)\n+/);
      if (h) { title = h[1].trim(); body = body.slice(h[0].length); }
      addNote({ title, body, type: "plain", at: f.lastModified || Date.now() });
      added++;
    } catch { skipped++; }
  }
  say("files", `${added} ${added === 1 ? "note" : "notes"} added, as Markdown notes.${skipped ? ` ${skipped} ${skipped === 1 ? "file was" : "files were"} too big (1 MB at most) or couldn't be read.` : ""}`, !!skipped);
  busy.value = "";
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

    <section class="set-sec" aria-labelledby="bk-in">
      <h3 id="bk-in">Add notes from files</h3>
      <p class="muted set-note">Markdown (.md) or text files, each one a note of its own. You can pick several at once.</p>
      <div class="set-acts">
        <label class="btn tonal sm bk-file" :class="{ off: !!busy }"><Icon name="upload" :size="15" />{{ busy === "files" ? "Adding…" : "Choose files" }}<input type="file" multiple accept=".md,.markdown,.txt,text/markdown,text/plain" :disabled="!!busy" @change="addFiles" /></label>
      </div>
      <p v-if="msg.files?.text" :class="msg.files.bad ? 'err' : 'muted set-note'" role="status">{{ msg.files.text }}</p>
    </section>
  </div>
</template>
