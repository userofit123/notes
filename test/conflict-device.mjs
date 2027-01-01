// One device of test/conflictRestart.test.js, in a process of its own: node test/conflict-device.mjs <step> <state folder>.
// The device's own copy is kept in <state>/<device>.json between steps, so it can be closed and opened again.
import fs from "node:fs";
import path from "node:path";
const [step, dir] = process.argv.slice(2);
process.env.NOTES_TEST_DATA = path.join(dir, "server");
const L = await import("./lib-store.js");
const src = (p) => import(new URL(`file://${path.join(path.resolve(import.meta.dirname, ".."), "src", p)}`).href);
const device = step[0], file = path.join(dir, device + ".json");
if (fs.existsSync(file)) await L.restoreDevice(JSON.parse(fs.readFileSync(file, "utf8")));
const S = await L.loadStore();
const Lk = await src("core/locks.js"), A = await src("core/ask.js"), V = await src("core/vault.js");
// (R, decision 1) after the recovery code, Notes asks "Encrypt all your notes now?": these tests say yes
const encryptAll = async (A, made) => { for (let i = 0; i < 400 && !(A.asking.open && /Encrypt all/.test(A.asking.title)); i++) { if (await Promise.race([made.then(() => true), new Promise((r) => setTimeout(() => r(false), 10))])) return made; } if (A.asking.open) A.answer(true); return made; };
const opts = JSON.parse(fs.readFileSync(path.join(dir, "opts.json"), "utf8"));
async function type(pw) { for (let i = 0; i < 300 && !A.asking.open; i++) await L.settle(10); if (!A.asking.open) throw new Error("no question"); A.asking.input = pw; A.asking.input2 = pw; await A.submit(); }
async function unlock() { await L.settle(50); if (!opts.encrypted || V.vault.key || !S.notebook.vault) return; const u = Lk.needKey(); await type("a shared password"); await u; }
const sync = async (n = 3) => { for (let i = 0; i < n; i++) { await S.syncNotebook(); await L.settle(200); } };
const close = async () => { await L.settle(400); L.hidePage(); await L.settle(400); fs.writeFileSync(file, JSON.stringify(await L.dumpDevice())); };
const shared = () => S.liveNotes().find((n) => n.title === "Shared note");
const add = (words) => { const n = shared(); S.editNote(n.id, { body: n.body + words }); };
await S.ensureNotebook();

const [, what, arg] = step.split("-");
if (what === "setup") {
  await sync(1);
  if (device === "A") {
    if (opts.encrypted) { const made = Lk.setUpPassword(); await type("a shared password"); for (let i = 0; i < 300 && !Lk.shown.code; i++) await L.settle(10); (Lk.codeSaved ?? (() => (Lk.shown.code = "")))(); await encryptAll(A, made); }
    const id = S.newNote({}); S.editNote(id, { title: "Shared note", body: "start" });
  }
  await unlock(); await sync();
} else if (what === "offline") {
  // offline from here on (its copy says so when it opens again: the step names it)
  L.net.down = true; await sync(1); if (arg) add(arg);
} else if (what === "online") {
  await unlock(); await sync(1); if (arg) add(arg); await sync();
} else if (what === "lost") {
  // the save arrives and its answer doesn't; then there is no connection, and the app is closed
  await unlock(); await sync(1);
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => { const r = await real(url, o); if (o?.method === "PUT" && String(url).includes("notebook/note")) { L.net.down = true; throw new TypeError("Failed to fetch"); } return r; };
  add(arg); await sync(1);
} else if (what === "old") {
  // an app up to 0.1.27, which gives its saves no name
  const real = globalThis.fetch;
  globalThis.fetch = (url, o) => { if (o?.method === "PUT" && String(url).includes("notebook/note")) { const { send, ...b } = JSON.parse(o.body); o = { ...o, body: JSON.stringify(b) }; } return real(url, o); };
  await unlock(); await sync(1); add(arg); await sync();
} else if (what === "back") {
  await unlock(); await sync(10);
}
await close();
process.exit(0);
