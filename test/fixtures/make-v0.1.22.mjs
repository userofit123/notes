// Makes test/fixtures/v0.1.22: a server's data and a device's own copy (its database and localStorage) as Notes 0.1.22
// left them, for test/migrate.test.js. Run with a checkout of v0.1.22 (its node_modules in place):
//   NOTES_SERVER_ROOT=<0.1.22 folder> NOTES_TEST_DATA=$(mktemp -d) node test/fixtures/make-v0.1.22.mjs <0.1.22 folder>
// Everything in it is made up here: sample words, a sample picture and sample passwords.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { loadStore, server, data, kept, idbDump, settle, net, hidePage, restartServer } from "../lib-store.js";

const OLD = path.resolve(process.argv[2]);
const OUT = path.join(import.meta.dirname, "v0.1.22");
const src = (p) => import(new URL(`file://${path.join(OLD, "src", p)}`).href);
if (!fs.readFileSync(path.join(OLD, "package.json"), "utf8").includes('"version": "0.1.22"')) throw new Error("not a 0.1.22 checkout");

// the clock, moved on by hand: the server keeps a version of a note changed a sitting later
let shift = 0; const realNow = Date.now; Date.now = () => realNow() + shift;
restartServer(); // (its clock is this one)
const S = await loadStore(OLD);
const L = await src("core/locks.js"), A = await src("core/ask.js");
const { createClaude } = await import(new URL(`file://${path.join(OLD, "server", "claude.js")}`).href);
async function type(pw) { for (let i = 0; i < 100 && !A.asking.open; i++) await settle(10); A.asking.input = pw; A.asking.input2 = pw; await A.submit(); }
const sync = async () => { await S.syncNotebook(); await settle(150); await S.syncNotebook(); await settle(150); };
const ask = (method, p, body) => new Promise((ok) => server[`${method} ${p}`](Object.assign(Readable.from(body ? [Buffer.isBuffer(body) ? body : JSON.stringify(body)] : []), { user: { id: "me" }, headers: { "content-type": "application/json" } }), {}, new URL("http://x" + p), (r, code, d) => ok({ code, data: d })));
await S.ensureNotebook(); await sync();

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000001649444154789c63f8cfc0f09f818181e1ff7f0606060000300a05fbc7f5a4a50000000049454e44ae426082", "hex");
const pic = async () => { const id = crypto.randomUUID(); await ask("POST", `/api/notebook/picture?id=${id}`, PNG).catch(() => {}); await new Promise((ok) => server["POST /api/notebook/picture"](Object.assign(Readable.from([PNG]), { user: { id: "me" }, headers: {} }), {}, new URL(`http://x/api/notebook/picture?id=${id}`), () => ok())); return id; };

// folders, nested; one kept plain on the server; one with a password of its own
const work = S.saveFolder("Work"), projects = S.saveFolder("Projects", undefined, { parent: work }), personal = S.saveFolder("Personal");
const plain = S.saveFolder("Not encrypted", undefined, { set: { encrypt: false } });
const diary = S.saveFolder("Diary");
const archive = S.saveFolder("Archive");
// (review of hard1) a folder set not to encrypt, then locked with the Notes password: 0.1.22 kept its notes readable
const household = S.saveFolder("Household", undefined, { set: { encrypt: false } });
const note = (folder, title, body, type = "plain", more = {}) => { const id = S.addNote({ title, body, type, folder, ...more }); return id; };
const picA = await pic();
const ids = {
  shopping: note(personal, "Shopping list", "- [ ] milk\n- [x] bread\n- [ ] olive oil", "plain", { pinned: true }),
  meeting: note(projects, "Meeting notes", `<h2>Agenda</h2><ul><li><p>Budget</p></li><li><p>Dates</p></li></ul><table><tbody><tr><th><p>Who</p></th><th><p>What</p></th></tr><tr><td><p>A</p></td><td><p>Slides</p></td></tr></tbody></table><p><img src="note-image:${picA}"></p>`, "rich"),
  long: note(work, "Long draft", Array.from({ length: 1500 }, (_, i) => `Line ${i + 1}: the quick brown fox jumps over the lazy dog.`).join("\n")),
  unicode: note(null, "مرحبا · Grüße · 你好 🙂", "Mixed scripts: العربية, Deutsch, 中文, emoji 🎉, math $E = mc^2$."),
  plainOne: note(plain, "Plain on the server", "These words stay unencrypted on the server."),
  diaryOne: note(diary, "Dear diary", "Words under a password of their own."),
  gone: note(null, "Deleted note", "In Recently deleted."),
  inArchive: note(archive, "Archived", "Its folder was deleted."),
  bills: note(household, "Bills", "Water: paid."),
  oldBill: note(household, "Old bill", "Gas: due."),
};
await sync();
// the Notes password (everything set to encrypt goes to the server encrypted), then the diary's own password
const made = L.setUpPassword(); await type("fixture password one"); await made;
await settle(300); await sync();
const locking = L.setLock(S.notebook.folders.find((f) => f.id === diary), "folder", "own"); await type("fixture diary password"); await locking;
await sync();
// a second sitting on the meeting notes: the server keeps the first as a version (encrypted, as the note is)
shift += 20 * 60_000;
S.editNote(ids.meeting, { body: S.noteById(ids.meeting).body.replace("Slides", "Slides and handout") });
await sync();
// two more sittings on the household notes: each keeps two readable versions (the folder doesn't encrypt)
for (const [k, words] of [["Water: paid. Power: due.", "Gas: paid."], ["Water: paid. Power: paid.", "Gas: paid, kept."]]) {
  shift += 20 * 60_000;
  S.editNote(ids.bills, { body: k }); S.editNote(ids.oldBill, { body: words });
  await sync();
}
// then the folder is locked with the Notes password
const hlock = L.setLock(S.notebook.folders.find((f) => f.id === household), "folder", "app"); await hlock; await sync();
S.deleteNote(ids.oldBill); await sync();
// deleted things: a note, and a folder with a note in it
S.deleteNote(ids.gone); await sync();
for (const n of S.liveNotes().filter((x) => x.folder === archive)) S.deleteNote(n.id);
S.deleteFolder(archive); await sync();
// Claude access, on (removed in 0.1.25)
const claude = createClaude(data, { readBook: server.readBook ?? (() => ({ db: { folders: {} } })), version: "0.1.22", ownPage: () => true });
await new Promise((ok) => claude["POST /api/claude/key"](Object.assign(Readable.from([JSON.stringify({ folders: [] })]), { user: { id: "me" }, headers: { "content-type": "application/json" } }), {}, new URL("http://x/api/claude/key"), () => ok()));
// the moment of the upgrade: offline, a note being typed in, and the app closed
await settle(500);
net.down = true;
S.editNote(ids.shopping, { body: S.noteById(ids.shopping).body + "\n- [ ] coffee (typed offline)" });
const newOne = S.newNote({ folder: personal }); S.editNote(newOne, { title: "Written offline", body: "Not on the server yet." });
await settle(400);
hidePage();
await settle(400);
// and words typed just as the app closed, that only reached localStorage (the database write wasn't in time)
const last = JSON.parse(JSON.stringify(S.noteById(ids.unicode)));
Object.assign(last, { body: last.body + "\nTyped as the app closed.", at: Date.now() + 1000, dirty: true });
S.noteById(ids.unicode).body = last.body; // (what the person saw last)
kept.set("notes:notebook-last:" + Object.keys(await idbDump())[0], JSON.stringify(last));

// what the person sees, to compare with after the upgrade
const folderPath = (id) => { const out = []; for (let f = S.notebook.folders.find((x) => x.id === id); f; f = S.notebook.folders.find((x) => x.id === f.parent)) out.unshift(f.name); return out.join("/"); };
const expected = {
  passwords: { notes: "fixture password one", diary: "fixture diary password" },
  notes: S.liveNotes().map((n) => ({ id: n.id, title: n.title, body: n.body, type: n.type, folder: folderPath(n.folder), pinned: !!n.pinned, lock: n.folder === diary ? "own" : n.folder === household ? "app" : null })),
  folders: S.notebook.folders.filter((f) => !f.gone).map((f) => ({ id: f.id, path: folderPath(f.id) })),
  trash: (() => { const t = JSON.parse(fs.readFileSync(path.join(data, "notebook", "me", "index.json"), "utf8")).trash; return { notes: Object.keys(t.notes), folders: Object.keys(t.folders) }; })(),
  unsent: [ids.shopping, newOne, ids.unicode],
  picture: { id: picA, sha256: crypto.createHash("sha256").update(PNG).digest("hex") },
  versionOf: ids.meeting,
  // (two readable versions each on the server, in a folder locked with the Notes password but set not to encrypt)
  readableVersions: { live: ids.bills, gone: ids.oldBill },
};
// the device: its notes database (pictures as base64) and localStorage
const dump = await idbDump();
const blobs = async (v) => { if (v instanceof Blob) return { __blob: Buffer.from(await v.arrayBuffer()).toString("base64"), type: v.type }; if (Array.isArray(v)) return Promise.all(v.map(blobs)); if (v && typeof v === "object") { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = await blobs(x); return o; } return v; };
const device = { idb: await blobs(dump), localStorage: Object.fromEntries(kept) };
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.cpSync(data, path.join(OUT, "server"), { recursive: true });
fs.writeFileSync(path.join(OUT, "device.json"), JSON.stringify(device, null, 1));
fs.writeFileSync(path.join(OUT, "expected.json"), JSON.stringify(expected, null, 1));
console.log("made", OUT, expected.notes.length, "notes");
process.exit(0);
