// Where imported and linked notes go: the folder chosen, or "Imported" and "Linked", made when first needed and never
// doubled. The app's store against the real server code; "another device" is what it would send to that server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { server, loadStore, net } from "./lib-store.js";

const S = await loadStore();
const { arriving } = await import("../src/core/arrive.js");
const { importFiles } = await import("../src/core/importFiles.js");
const { copyTree } = await import("../src/core/importFolder.js");
const { linkFile } = await import("../src/core/linked.js");
await S.ensureNotebook();
await S.syncNotebook();
const as = async (method, p, body) => new Promise((ok) => server[`${method} ${p}`](Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), { user: { id: "me" }, headers: { "content-type": "application/json" } }), {}, new URL("http://x" + p), (r, code, d) => ok({ code, data: d })));
const serverFolders = async () => (await as("GET", "/api/notebook")).data.folders;
// (the list names the notes only: where each one is comes with reading it)
const serverNotes = async () => (await as("POST", "/api/notebook/read", { ids: (await as("GET", "/api/notebook")).data.notes.map((n) => n.id) })).data.notes;
const live = () => S.notebook.folders.filter((f) => !f.gone);
const top = (name) => live().filter((f) => f.name === name && !f.parent);
const file = (name) => new File([`words of ${name}`], name);
const bring = async (name, folder = null) => { const ids = await importFiles([file(name)], { folder: await arriving("import", folder) }); return S.noteById(ids[0]); };
const wipe = async () => {
  for (const n of [...S.notebook.notes]) if (!n.gone) S.deleteNote(n.id);
  for (const f of live()) S.deleteFolder(f.id);
  await S.syncNotebook();
  await as("POST", "/api/notebook/trash/empty", { all: true });
};

test("nothing is made until something comes in", async () => {
  const to = await arriving("import");
  assert.equal(live().length, 0);
  assert.deepEqual(await importFiles([new File(["x"], "program.exe")], { folder: to }), []);
  assert.equal(live().length, 0);
});

test("imports go to Imported, links to Linked, each made once; a chosen folder wins", async () => {
  const a = await bring("a.md"), b = await bring("b.md");
  assert.equal(top("Imported").length, 1);
  assert.equal(a.folder, top("Imported")[0].id); assert.equal(b.folder, a.folder);
  const l = S.noteById(await linkFile("server", { name: "l.md", path: "l.md" }, { folder: await arriving("link"), root: "R" }));
  assert.equal(l.folder, top("Linked")[0].id);
  const mine = S.saveFolder("Mine"), c = await bring("c.md", mine);
  assert.equal(c.folder, mine);
  await S.syncNotebook();
  assert.deepEqual((await serverFolders()).map((f) => f.name).sort(), ["Imported", "Linked", "Mine"]);
  assert.equal((await serverNotes()).find((n) => n.id === a.id).folder, a.folder);
  await wipe();
});

test("renamed or moved it is still used; a top folder of that name is used as it is", async () => {
  const a = await bring("a.md"), other = S.saveFolder("Other");
  S.saveFolder("Old papers", a.folder, { parent: other });
  assert.equal((await bring("b.md")).folder, a.folder);
  await wipe();
  const own = S.saveFolder("imported");
  assert.equal((await bring("c.md")).folder, own);
  assert.equal(live().length, 1);
  await wipe();
});

test("deleted: the next import makes a new one, and its notes stay in it on the server", async () => {
  const a = await bring("a.md"), first = a.folder;
  await S.syncNotebook();
  S.deleteFolder(first);
  await S.syncNotebook();
  const b = await bring("b.md");
  await S.syncNotebook();
  assert.equal(top("Imported").length, 1);
  assert.notEqual(top("Imported")[0].id, first);
  assert.equal(b.folder, top("Imported")[0].id);
  assert.equal((await serverNotes()).find((n) => n.id === b.id).folder, b.folder);
  await wipe();
});

test("two devices make it offline: one folder, and the other device's name, lock and settings aren't written over", async () => {
  net.down = true;
  const a = await bring("a.md"), id = a.folder;
  await S.syncNotebook();
  assert.equal((await as("PUT", "/api/notebook/folder", { id, name: "From my books", parent: null, set: { encrypt: false } })).code, 200);
  net.down = false;
  await S.syncNotebook();
  const all = await serverFolders();
  assert.equal(all.length, 1);
  assert.equal(all[0].name, "From my books");
  assert.deepEqual(all[0].set, { encrypt: false });
  assert.equal((await serverNotes()).find((n) => n.id === a.id).folder, id);
  await wipe();
});

test("made offline while another device has its own folder Imported: that one is used", async () => {
  net.down = true;
  const a = await bring("a.md"), other = crypto.randomUUID();
  await as("PUT", "/api/notebook/folder", { id: other, name: "Imported", parent: null, set: {} });
  net.down = false;
  await S.syncNotebook();
  assert.deepEqual((await serverFolders()).map((f) => f.id), [other]);
  assert.deepEqual(live().map((f) => f.id), [other]);
  assert.equal(S.noteById(a.id).folder, other);
  assert.equal((await serverNotes()).find((n) => n.id === a.id).folder, other);
  await wipe();
});

test("renamed here before it was sent: the name given here is kept, still one folder", async () => {
  net.down = true;
  const a = await bring("a.md");
  await as("PUT", "/api/notebook/folder", { id: a.folder, name: "Imported", parent: null, set: { encrypt: false } });
  S.saveFolder("Recipes", a.folder);
  net.down = false;
  await S.syncNotebook();
  const all = await serverFolders();
  assert.deepEqual(all.map((f) => [f.name, f.set]), [["Recipes", { encrypt: false }]]);
  await wipe();
});

test("the sending breaks off: what another device did with the same folder meanwhile isn't written over", async () => {
  const a = await bring("a.md"), id = a.folder, real = globalThis.fetch;
  globalThis.fetch = async (u, o) => { if (o?.method === "PUT" && String(u).includes("notebook/folder")) throw new TypeError("fetch failed"); return real(u, o); };
  await S.syncNotebook().catch(() => {});
  globalThis.fetch = real;
  assert.deepEqual(await serverFolders(), []);
  await as("PUT", "/api/notebook/folder", { id, name: "From my books", parent: null, set: { encrypt: false } });
  await S.syncNotebook();
  assert.deepEqual((await serverFolders()).map((f) => [f.name, f.set]), [["From my books", { encrypt: false }]]);
  // and once it was sent, it's a folder like any other: deleted here, it's deleted there
  await wipe();
  const b = await bring("b.md");
  await S.syncNotebook();
  assert.ok(!S.notebook.folders.find((f) => f.id === b.folder).fresh);
  S.deleteFolder(b.folder);
  await S.syncNotebook();
  assert.deepEqual(await serverFolders(), []);
  await wipe();
});

test("made and deleted offline: another device's folder stays on the server", async () => {
  net.down = true;
  const a = await bring("a.md"), id = a.folder;
  S.deleteFolder(id);
  await as("PUT", "/api/notebook/folder", { id, name: "Imported", parent: null, set: {} });
  net.down = false;
  await S.syncNotebook();
  assert.deepEqual((await serverFolders()).map((f) => f.id), [id]);
  await wipe();
});

test("a whole folder lands in the chosen one with its subfolders; past 8 levels its notes go in the deepest, and it says how many", async () => {
  let at = null; const chain = [];
  for (let i = 1; i <= 8; i++) chain.push(at = S.saveFolder(`L${i}`, undefined, { parent: at }));
  const entries = ["x.md", "one/y.md", "one/two/z.md"].map((rel) => ({ rel, file: async () => file(rel.split("/").pop()) }));
  const whole = await copyTree(entries, { name: "Box", parent: chain[0] });
  assert.equal(S.notebook.folders.find((f) => f.id === whole.folder).parent, chain[0]);
  assert.deepEqual([whole.notes, whole.deeper], [3, 0]);
  const part = await copyTree(entries, { name: "Box", parent: chain[5] }); // Box is level 7, one 8, two 9
  assert.deepEqual([part.notes, part.deeper], [3, 1]);
  const last = await copyTree(entries, { name: "Box", parent: chain[7] });
  assert.equal(last.folder, chain[7]);
  assert.deepEqual([last.notes, last.deeper], [3, 3]);
  assert.equal(S.notebook.notes.filter((n) => !n.gone && n.folder === chain[7]).length, 3);
  assert.ok(!live().some((f) => f.name === "Box" && !f.parent));
  await wipe();
});

test("a locked folder asks first: cancelled, nothing comes in or is made; with its password, the files go in", async () => {
  const { makeOwnLock } = await import("../src/core/vault.js");
  const { asking, answer, submit } = await import("../src/core/ask.js");
  const { lock } = await makeOwnLock("a password");
  const shut = S.saveFolder("Shut");
  S.saveFolder(null, shut, { set: { lock: "own" }, lock });
  const no = arriving("import", shut);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(asking.title, "Unlock “Shut”");
  answer(false);
  assert.equal(await no, null);
  assert.equal(S.notebook.notes.filter((n) => !n.gone).length, 0);
  assert.equal(live().length, 1);
  const yes = arriving("import", shut);
  await new Promise((ok) => setTimeout(ok, 50));
  asking.input = "a password";
  await submit();
  const ids = await importFiles([file("a.md"), file("b.md")], { folder: await yes });
  assert.deepEqual(ids.map((id) => S.noteById(id).folder), [shut, shut]);
  await wipe();
});
