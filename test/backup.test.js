// Settings > Backup (src/core/backup.js): a backup gives back the same tree of folders and every note it says it has
// (best-practice audit BP-2, BP-3). Failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadStore, net, settle } from "./lib-store.js";

const S = await loadStore();
const root = path.resolve(import.meta.dirname, "..");
const backupJs = path.join(root, "src/core/backup.js");
await S.ensureNotebook();
await S.syncNotebook();

// the backup as this version makes it, or as 0.1.22 made it (from Settings > Backup's own code), for the check below
async function make() {
  const B = await import(new URL(`file://${backupJs}`).href).catch(() => null);
  if (B) return B.makeBackup({ unlock: async () => false });
  throw new Error("no core/backup.js: 0.1.22 kept the backup in BackupSection.vue, with folders as { id, name } only");
}

test("BP-2: a backup put back gives the same tree: nested folders, same-named folders in different places, their settings", async () => {
  const work = S.saveFolder("Work"), home = S.saveFolder("Home");
  const projects = S.saveFolder("Projects", undefined, { parent: work });
  const assetsW = S.saveFolder("Assets", undefined, { parent: projects, set: { color: 3 } });
  const assetsH = S.saveFolder("Assets", undefined, { parent: home });
  S.addNote({ title: "Logo", body: "work asset", folder: assetsW });
  S.addNote({ title: "Couch", body: "home asset", folder: assetsH });
  await S.syncNotebook();
  const b = JSON.parse((await make()).data);
  assert.equal(b.notes.length, 2, "both notes are in the backup");
  // put back into an empty notebook (another account): delete everything here first
  for (const n of S.liveNotes()) S.deleteNote(n.id);
  for (const f of [assetsW, assetsH, projects, work, home]) S.deleteFolder(f);
  await S.syncNotebook();
  const B = await import(new URL(`file://${backupJs}`).href);
  const r = await B.putBack(b);
  assert.equal(r.added, 2);
  const by = (name, parentName) => S.notebook.folders.filter((f) => !f.gone && f.name === name && (S.notebook.folders.find((p) => p.id === f.parent)?.name ?? null) === parentName);
  assert.equal(by("Assets", "Projects").length, 1, "Work/Projects/Assets");
  assert.equal(by("Assets", "Home").length, 1, "Home/Assets, not merged with the other");
  assert.equal(by("Projects", "Work").length, 1);
  const logo = S.liveNotes().find((n) => n.title === "Logo"), couch = S.liveNotes().find((n) => n.title === "Couch");
  assert.equal(S.notebook.folders.find((f) => f.id === logo.folder).parent, by("Projects", "Work")[0].id);
  assert.notEqual(logo.folder, couch.folder);
});

test("BP-3: a note this device can't read now is never put in empty: it's left out and counted", async () => {
  // a note in a folder that isn't kept on this device, and the server away: its words aren't here
  const away = S.saveFolder("Archive", undefined, { set: { offline: false } });
  const id = S.newNote({ folder: away });
  S.editNote(id, { title: "Old", body: "words only on the server" });
  await S.syncNotebook();
  await settle(300);
  const n = S.noteById(id);
  Object.assign(n, { body: "", thin: true }); // as it is when Notes starts again and hasn't read it yet
  net.down = true;
  try {
    const r = await make();
    const b = JSON.parse(r.data);
    assert.equal(b.notes.some((x) => x.id === id && !x.body), false, "no empty copy of it");
    assert.equal(r.unread, 1, "said");
  } finally { net.down = false; }
});
