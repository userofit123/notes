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

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a3bc0000000049454e44ae426082", "hex");
test("S-4: a backup holds the notes' pictures", async () => {
  const pid = await S.addPicture(new File([PNG], "dot.png", { type: "image/png" }));
  const id = S.newNote({}); S.editNote(id, { title: "Has a picture", body: `![dot](${pid})` });
  await S.syncNotebook();
  const r = await make(), b = JSON.parse(r.data), pic = /note-image:([0-9a-f-]{36})/.exec(pid)?.[1] ?? pid;
  assert.equal(r.missed, 0);
  assert.match(b.pictures?.[pic] ?? "", /^data:image\/png;base64,/);
  assert.equal(Buffer.from(b.pictures[pic].split(",")[1], "base64").compare(PNG), 0, "the picture itself");
});

test("S-5: a backup with pictures is put back, and one picture that can't be read doesn't stop the rest", async () => {
  const B = await import(new URL(`file://${backupJs}`).href).catch(() => null);
  assert.ok(B, "core/backup.js: 0.1.22 kept putting a backup back in BackupSection.vue, which fetched each data: picture (refused by the page's security policy)");
  const good = "aaaaaaaa-1111-4222-8333-444444444444", bad = "bbbbbbbb-1111-4222-8333-444444444444";
  const backup = { app: "notes", backup: 2, folders: [{ id: "f1", name: "Restored folder", parent: null }],
    notes: [{ id: "n1", title: "Picture note", body: `![p](note-image:${good})`, type: "plain", folder: "f1" }, { id: "n2", title: "Broken picture note", body: `![p](note-image:${bad})`, type: "plain", folder: "f1" }],
    pictures: { [good]: "data:image/png;base64," + PNG.toString("base64"), [bad]: "data:image/png;base64,%%%" } };
  const r = await B.putBack(backup);
  assert.equal(r.added, 2, "both notes put back");
  assert.equal(r.badPictures, 1, "the bad picture is counted");
  const blob = await S.pictureBlob(good);
  assert.ok(blob && Buffer.from(await blob.arrayBuffer()).compare(PNG) === 0, "the good picture is there");
  assert.ok(S.liveNotes().some((n) => n.title === "Picture note") && S.notebook.folders.some((f) => f.name === "Restored folder" && !f.gone));
});
