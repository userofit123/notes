// One device of test/booksLocked.test.js, in a process of its own: node test/books-device.mjs <step> <state folder>.
// The device's own copy is read from and kept in <state>/<device>.json, so a device can stop and start again.
import fs from "node:fs";
import path from "node:path";
const [step, dir] = process.argv.slice(2);
process.env.NOTES_TEST_DATA = path.join(dir, "server");
const L = await import("./lib-store.js");
const root = path.resolve(import.meta.dirname, "..");
const src = (p) => import(new URL(`file://${path.join(root, "src", p)}`).href);
const device = step[0];
const file = path.join(dir, device + ".json");
if (fs.existsSync(file)) await L.restoreDevice(JSON.parse(fs.readFileSync(file, "utf8")));
// the clock, moved on by hand between sittings; kept for the next step
const CLOCK = path.join(dir, "clock");
let shift = fs.existsSync(CLOCK) ? Number(fs.readFileSync(CLOCK, "utf8")) : 0;
const realNow = Date.now; Date.now = () => realNow() + shift;
L.restartServer();
const S = await L.loadStore();
const Lk = await src("core/locks.js"), A = await src("core/ask.js"), V = await src("core/vault.js"), Bk = await src("lib/books.js");
// (R, decision 1) after the recovery code, Notes asks "Encrypt all your notes now?": these tests say yes
const encryptAll = async (A, made) => { for (let i = 0; i < 400 && !(A.asking.open && /Encrypt all/.test(A.asking.title)); i++) { if (await Promise.race([made.then(() => true), new Promise((r) => setTimeout(() => r(false), 10))])) return made; } if (A.asking.open) A.answer(true); return made; };
async function type(pw) { for (let i = 0; i < 300 && !A.asking.open; i++) await L.settle(10); if (!A.asking.open) throw new Error("no question"); A.asking.input = pw; A.asking.input2 = pw; await A.submit(); }
async function unlock(pw) { await L.settle(50); if (V.vault.key) return; const u = Lk.needKey(); await type(pw); await u; }
const sync = async (n = 3) => { for (let i = 0; i < n; i++) { await S.syncNotebook(); await L.settle(300); } };
const out = (k, v) => { const f = path.join(dir, "out.json"); const o = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {}; o[k] = v; fs.writeFileSync(f, JSON.stringify(o)); };
const save = async () => { fs.writeFileSync(file, JSON.stringify(await L.dumpDevice())); fs.writeFileSync(CLOCK, String(shift)); };
const expected = () => JSON.parse(fs.readFileSync(path.join(dir, "expected.json"), "utf8"));
// a PDF-looking book of `mb` MB (a few of the 1 MiB pieces a locked one is kept in), its bytes made from its name
function pdf(name, mb) {
  const b = Buffer.alloc(Math.round(mb * 1024 * 1024));
  b.write("%PDF-1.7\n");
  for (let i = 9, x = name.length * 7919; i < b.length; i++) { x = (x * 1103515245 + 12345) >>> 0; b[i] = x >>> 24; }
  return b;
}
const hash = async (bytes) => Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
// every book note: its title, and the hash of its file as this device reads it (null: it couldn't be read)
async function readBooks() {
  const got = {};
  for (const n of S.liveNotes().filter((x) => x.type === "book")) {
    try { const f = await S.bookFile(n); got[n.title] = f ? await hash(await f.arrayBuffer()) : null; } catch { got[n.title] = null; }
  }
  return got;
}
// the crash after the new key reached the server (before the notes and books go again with it)
let crashAfter = null;
const real = globalThis.fetch;
globalThis.fetch = async (u, o = {}) => {
  const r = await real(u, o);
  if (crashAfter && crashAfter(`${o.method ?? "GET"} ${new URL(u, "http://x/").pathname}`)) { await save(); process.exit(0); }
  return r;
};
await S.ensureNotebook();

if (step === "A-setup") {
  // two books sent before there was a Notes password (so as they came), then the password; a third added after it; a
  // fourth in a folder that isn't encrypted, moved into the encrypted one later
  await sync(1);
  const shelf = S.saveFolder("Shelf"), open = S.saveFolder("Open shelf", undefined, { set: { encrypt: false } });
  const want = {};
  for (const [title, mb, folder] of [["Early one", 2.5, shelf], ["Early two", 0.3, shelf], ["Moved in", 1.2, open]]) {
    const bytes = pdf(title, mb), got = await S.addBook(new File([bytes], title + ".pdf", { type: "application/pdf" }), { folder });
    S.editNote(got.id, { title }); want[title] = await hash(bytes);
  }
  await sync(); await L.settle(1500); await sync();
  const made = Lk.setUpPassword(); await type("first password one"); for (let i = 0; i < 200 && !Lk.shown.code; i++) await L.settle(10); (Lk.codeSaved ?? (() => (Lk.shown.code = "")))(); await encryptAll(A, made);
  await sync(); await L.settle(1500);
  const late = pdf("Late one", 1.5), got = await S.addBook(new File([late], "Late one.pdf", { type: "application/pdf" }), { folder: shelf });
  S.editNote(got.id, { title: "Late one" }); want["Late one"] = await hash(late);
  await sync(); await L.settle(1500); await sync();
  S.editNote(S.liveNotes().find((n) => n.title === "Moved in").id, { folder: shelf });
  await sync(); await L.settle(3000); await sync(); await L.settle(3000);
  fs.writeFileSync(path.join(dir, "expected.json"), JSON.stringify({ want, files: Object.fromEntries(S.liveNotes().filter((n) => n.type === "book").map((n) => [n.title, Bk.bookOf(n.body).file])) }));
  out("A", await readBooks());
  await save();
} else if (step === "B-setup") {
  // the second device: unlocks (not remembered), reads every book from the server (and keeps each), leaves
  await sync(1);
  await unlock("first password one");
  await V.setRemember(false);
  await sync(); await L.settle(1500);
  out("B1", await readBooks());
  await L.settle(2000);
  await save();
} else if (step === "A-change") {
  // the password changed; the app stops just after the new key reached the server, before anything went again with it
  await sync(1);
  await unlock("first password one");
  crashAfter = (w) => w === "PUT /api/notebook/vault";
  const c = Lk.changePassword();
  await type("first password one");
  await type("second password two");
  for (let i = 0; i < 300 && !Lk.shown.code; i++) await L.settle(10);
  (Lk.codeSaved ?? (() => (Lk.shown.code = "")))(); await c;
  throw new Error("didn't stop");
} else if (step === "C-read") {
  // a third device, new, keeps nothing: given the new password, it reads every book from the server, where each is still
  // locked with the earlier key (it can't send any again here, so they stay so)
  globalThis.fetch = ((f) => async (u, o) => { if ((o?.method ?? "GET") === "POST" && /notebook\/book/.test(String(u))) throw new TypeError("Failed to fetch"); return f(u, o); })(globalThis.fetch);
  await sync(1);
  await unlock("second password two");
  await sync(1);
  out("C", await readBooks());
} else if (step === "B-new-key") {
  // the second device, a day later: its own copies of the books are kept while its notes are locked on it (not
  // remembered), then the new password; every book still reads, though the server's copies have the earlier key
  shift += 2 * 86_400_000;
  await sync(1); await L.settle(1500);
  const kept = (await L.idbDump());
  out("B-kept", Object.values(kept).flatMap((s) => (s.books ?? []).map((b) => b.id)));
  await unlock("second password two");
  await sync(); await L.settle(1500);
  out("B2", await readBooks());
  await save();
} else if (step === "A-resume") {
  await sync(1);
  await unlock("second password two");
  await sync(5); await L.settle(4000); await sync(2); await L.settle(2000);
  out("A2", await readBooks());
  await save();
} else if (step === "B-waiting") {
  // a book added on the second device: its note goes, its file doesn't (the app is closed while the file is on its way)
  await sync(1);
  await unlock("second password two");
  await sync(1);
  const real2 = globalThis.fetch;
  globalThis.fetch = async (u, o) => { if ((o?.method ?? "GET") === "POST" && /notebook\/book/.test(String(u))) throw new TypeError("Failed to fetch"); return real2(u, o); };
  const bytes = pdf("From B", 0.6), got = await S.addBook(new File([bytes], "From B.pdf", { type: "application/pdf" }), { folder: S.notebook.folders.find((f) => f.name === "Shelf").id });
  S.editNote(got.id, { title: "From B" });
  await sync(); await L.settle(500);
  const e = expected(); e.want["From B"] = await hash(bytes); fs.writeFileSync(path.join(dir, "expected.json"), JSON.stringify(e));
  L.hidePage(); await L.settle(300);
  await save();
} else if (step === "B-reopen") {
  // opened again (its notes locked on it), the password given: the waiting file goes
  await sync(1); await L.settle(5000);
  await unlock("second password two");
  await sync(); await L.settle(4000);
  await save();
} else if (step === "A-last") {
  await sync(1);
  await unlock("second password two");
  await sync(); await L.settle(1500);
  out("A3", await readBooks());
  await save();
} else throw new Error("no step " + step);
process.exit(0);
