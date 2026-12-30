// One device of test/rekey.test.js, in a process of its own: node test/rekey-device.mjs <step> <state folder>.
// The device's own copy is read from and kept in <state>/<device>.json, so a device can stop (crash) and start again.
import fs from "node:fs";
import path from "node:path";
const [step, dir] = process.argv.slice(2);
process.env.NOTES_TEST_DATA = path.join(dir, "server");
const L = await import("./lib-store.js");
const root = path.resolve(import.meta.dirname, "..");
const src = (p) => import(new URL(`file://${path.join(root, "src", p)}`).href);
const device = step.startsWith("B") ? "B" : step.startsWith("C") ? "C" : "A";
const file = path.join(dir, device + ".json");
if (fs.existsSync(file)) await L.restoreDevice(JSON.parse(fs.readFileSync(file, "utf8")));
// the clock, moved on by hand between sittings (the server keeps a version of a note changed a sitting later); kept for the next step
const CLOCK = path.join(dir, "clock");
let shift = fs.existsSync(CLOCK) ? Number(fs.readFileSync(CLOCK, "utf8")) : 0;
const realNow = Date.now; Date.now = () => realNow() + shift;
L.restartServer(); // (its clock is this one)
const S = await L.loadStore();
const Lk = await src("core/locks.js"), A = await src("core/ask.js"), V = await src("core/vault.js");
// (R, decision 1) after the recovery code, Notes asks "Encrypt all your notes now?": these tests say yes
const encryptAll = async (A, made) => { for (let i = 0; i < 400 && !(A.asking.open && /Encrypt all/.test(A.asking.title)); i++) { if (await Promise.race([made.then(() => true), new Promise((r) => setTimeout(() => r(false), 10))])) return made; } if (A.asking.open) A.answer(true); return made; };
async function type(pw) { for (let i = 0; i < 300 && !A.asking.open; i++) await L.settle(10); if (!A.asking.open) throw new Error("no question"); A.asking.input = pw; A.asking.input2 = pw; await A.submit(); }
// (a device that remembers the key has nothing to ask: it's given only where it's asked for)
async function unlock(pw) { await L.settle(50); if (V.vault.key) return; const u = Lk.needKey(); await type(pw); await u; }
const sync = async (n = 3) => { for (let i = 0; i < n; i++) { await S.syncNotebook(); await L.settle(200); } };
const out = (k, v) => { const f = path.join(dir, "out.json"); const o = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {}; o[k] = v; fs.writeFileSync(f, JSON.stringify(o)); };
const save = async () => { fs.writeFileSync(file, JSON.stringify(await L.dumpDevice())); fs.writeFileSync(CLOCK, String(shift)); };
// a crash: the device's copy as it is at that moment, then the process ends, nothing else written
let crashAt = null;
const real = globalThis.fetch;
globalThis.fetch = async (u, o = {}) => {
  const what = `${o.method ?? "GET"} ${new URL(u, "http://x/").pathname}`;
  if (crashAt && crashAt(what)) { await save(); process.exit(0); }
  const r = await real(u, o);
  if (crashAt?.after && crashAt.after(what)) { await save(); process.exit(0); }
  return r;
};
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a3bc0000000049454e44ae426082", "hex");
await S.ensureNotebook();

if (step === "A-setup") {
  await sync(1);
  const work = S.saveFolder("Work"), thinF = S.saveFolder("Not kept here", undefined, { set: { offline: false } });
  const ids = [];
  for (let i = 1; i <= 6; i++) { const id = S.newNote({ folder: work }); S.editNote(id, { title: `Note ${i}`, body: `Words of note ${i}.` }); ids.push(id); }
  const thin = S.newNote({ folder: thinF }); S.editNote(thin, { title: "Not kept here", body: "Only on the server." });
  const pic = await S.addPicture(new File([PNG], "dot.png", { type: "image/png" }));
  const withPic = S.newNote({ folder: work }); S.editNote(withPic, { title: "With a picture", body: `![dot](${pic})` });
  const gone = S.newNote({ folder: work }); S.editNote(gone, { title: "Deleted", body: "In Recently deleted." });
  await sync();
  const made = Lk.setUpPassword(); await type("first password one"); for (let i = 0; i < 200 && !Lk.shown.code; i++) await L.settle(10); (Lk.codeSaved ?? (() => (Lk.shown.code = "")))(); await encryptAll(A, made);
  await sync(); S.deleteNote(gone); await sync();
  fs.writeFileSync(path.join(dir, "expected.json"), JSON.stringify({ notes: S.liveNotes().map((n) => ({ id: n.id, title: n.title, body: n.body })), thin, gone, picture: /note-image:([0-9a-f-]{36})/.exec(pic)?.[1] ?? pic }));
  await save();
} else if (step === "A-versions") {
  // (review of hard1) two more sittings on two notes: each keeps two versions; then a while later, the password change
  await sync(1); await unlock("first password one");
  const e = JSON.parse(fs.readFileSync(path.join(dir, "expected.json"), "utf8"));
  for (const k of [1, 2]) {
    shift += 20 * 60_000;
    for (const t of ["Note 1", "Note 3"]) { const n = e.notes.find((x) => x.title === t); S.editNote(n.id, { body: `${n.body} (sitting ${k})` }); n.body = `${n.body} (sitting ${k})`; }
    await sync();
  }
  shift += 20 * 60_000;
  fs.writeFileSync(path.join(dir, "expected.json"), JSON.stringify(e));
  await save();
} else if (step === "A-change-crash") {
  // the password changed; it stops at the CRASH_K-th request after the new record reached the server
  await sync(1);
  await unlock("first password one");
  let k = 0, armed = false;
  crashAt = Object.assign((w) => armed && ++k === Number(process.env.CRASH_K), { after: (w) => { if (w === "PUT /api/notebook/vault") armed = true; return false; } });
  const c = Lk.changePassword();
  await type("first password one");
  await type("second password two");
  for (let i = 0; i < 300 && !Lk.shown.code; i++) await L.settle(10);
  (Lk.codeSaved ?? (() => (Lk.shown.code = "")))(); await c;
  await sync(6);
  out("noCrash", true);
  await save();
} else if (step === "B-setup") {
  // the second device: unlocks, doesn't remember the key, then goes offline and edits a note
  await sync(1);
  await unlock("first password one");
  await V.setRemember(false);
  await sync();
  L.net.down = true;
  const e = JSON.parse(fs.readFileSync(path.join(dir, "expected.json"), "utf8"));
  S.editNote(e.notes.find((n) => n.title === "Note 2").id, { body: "Words of note 2, changed offline on the second device." });
  await L.settle(500); L.hidePage(); await L.settle(500);
  await save();
} else if (step === "A-change") {
  // the password changed; the app stops just after the new record reached the server, before anything else
  await sync(1);
  await unlock("first password one");
  crashAt = Object.assign(() => false, { after: (w) => w === "PUT /api/notebook/vault" });
  const c = Lk.changePassword();
  await type("first password one");
  await type("second password two");
  for (let i = 0; i < 300 && !Lk.shown.code; i++) await L.settle(10);
  (Lk.codeSaved ?? (() => (Lk.shown.code = "")))(); await c;
  throw new Error("didn't stop");
} else if (step === "A-resume1") {
  // opened again: the new password; it stops again while sending the notes, on the third
  await sync(1);
  await unlock("second password two");
  let puts = 0;
  crashAt = (w) => w === "PUT /api/notebook/note" && ++puts === 3;
  await sync(4);
  throw new Error("didn't stop");
} else if (step === "A-resume2") {
  await sync(1);
  await unlock("second password two");
  await sync(5);
  await save();
} else if (step === "B-remember-setup") {
  // (review of hard1) a second device that remembers the key ("Remember on this device", as set up)
  await sync(1);
  await unlock("first password one");
  await sync();
  await save();
} else if (step === "B-remember-offline") {
  // opened again with the key it remembers, then offline: an encrypted note edited, a new one written
  out("remembered", !!V.vault.key);
  L.net.down = true;
  const e = JSON.parse(fs.readFileSync(path.join(dir, "expected.json"), "utf8"));
  S.editNote(e.notes.find((n) => n.title === "Note 2").id, { body: "Words of note 2, changed offline on the second device." });
  const id = S.newNote({ folder: S.notebook.folders.find((f) => f.name === "Work").id }); S.editNote(id, { title: "Written on B", body: "Written offline on the second device." });
  out("newOnB", id);
  await L.settle(500); L.hidePage(); await L.settle(500);
  await save();
} else if (step === "A-change-whole") {
  // the password changed on the first device, all the way through
  await sync(1);
  await unlock("first password one");
  const c = Lk.changePassword();
  await type("first password one");
  await type("second password two");
  for (let i = 0; i < 300 && !Lk.shown.code; i++) await L.settle(10);
  (Lk.codeSaved ?? (() => (Lk.shown.code = "")))(); await c;
  await sync(5);
  await save();
} else if (step === "B-remember-back") {
  // back online: it finds the key changed, forgets it and asks; once given, what it wrote goes
  const N = await src("stores/notes.js");
  await sync(4);
  out("forgot", !V.vault.key);
  out("told", N.notes.toasts.some((t) => /password was changed on another device/.test(t.title)));
  out("bannerBefore", S.notebook.notes.filter((n) => n.sealed && !n.gone).length);
  await unlock("second password two");
  await sync(6);
  out("state", S.notebook.state);
  await save();
} else if (step === "B-back") {
  // the second device comes back: its edit was locked on it with the old key
  await sync(1);
  await unlock("second password two");
  await sync(4);
  await save();
}
process.exit(0);
