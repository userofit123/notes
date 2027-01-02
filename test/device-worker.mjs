// One device of test/lib-devices.js, in a thread of its own: its own page, database and keys. What it does comes as
// functions from the test (run with D below), and what it asks the server goes back to the test, which has the one server.
import { parentPort, workerData } from "node:worker_threads";
import path from "node:path";
const { root, state, alone, offset } = workerData;
let shift = offset;
const realNow = Date.now; Date.now = () => realNow() + shift;
// (the password's rounds: a few instead of 600,000, or a run of hundreds of steps would take an hour)
{ const s = globalThis.crypto.subtle; for (const k of ["deriveKey", "deriveBits"]) { const real = s[k].bind(s); s[k] = (alg, ...rest) => real(alg.name === "PBKDF2" ? { ...alg, iterations: 10 } : alg, ...rest); } }
if (alone) globalThis.notesApp = { desktop: true };
const L = await import("./lib-store.js");
let asked = 0; const waits = new Map();
globalThis.fetch = async (url, { method = "GET", body, headers = {} } = {}) => {
  if (L.net.down) throw new TypeError("Failed to fetch");
  const u = new URL(url, "http://x/"), id = ++asked, buf = body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : body == null ? null : new TextEncoder().encode(String(body));
  const r = await new Promise((ok) => { waits.set(id, ok); parentPort.postMessage({ fetch: id, method, path: u.pathname + u.search, body: buf, headers }); });
  if (r.down) throw new TypeError("Failed to fetch");
  const bytes = r.body ?? new Uint8Array();
  return { ok: r.status < 400, status: r.status, headers: new Map(Object.entries(r.headers)), blob: async () => new Blob([bytes], { type: r.headers["content-type"] ?? "" }), arrayBuffer: async () => bytes.slice().buffer, json: async () => JSON.parse(new TextDecoder().decode(bytes)) };
};
if (state) await L.restoreDevice(state);
const S = await L.loadStore(root), src = (p) => import(new URL(`file://${path.join(root, "src", p)}`).href);
const Lk = await src("core/locks.js"), A = await src("core/ask.js"), V = await src("core/vault.js");
// Does what asks for passwords, answering each question with these, one after another, until one is right (none: closed)
async function withPasswords(list, fn, yes = true) {
  let done = false, got, err, k = 0, last = null;
  const p = Promise.resolve(fn()).then((v) => { got = v; }, (e) => { err = e; }).finally(() => { done = true; });
  while (!done) {
    await new Promise((r) => setTimeout(r, 2));
    if (Lk.shown.code) { Lk.codeSaved(); continue; }
    if (!A.asking.open) continue;
    if (A.asking.title !== last) { last = A.asking.title; k = 0; }
    if (A.asking.input === null) { A.answer(yes); last = null; continue; }
    if (k >= list.length) { A.answer(null); last = null; continue; }
    A.asking.input = list[k]; A.asking.input2 = list[k++];
    await A.submit();
  }
  await p;
  if (err) throw err;
  return got;
}
// "Encryption was turned off on another device. Is that right?": "off" says yes, "keep" no, null leaves it open
async function answerOff(choice) {
  const p = Lk.settleOff();
  for (let k = 0; k < 400 && !A.asking.open; k++) await L.settle(5);
  const shown = { title: A.asking.title, text: A.asking.text, choice: A.asking.choice };
  A.asking.choice = choice; A.answer(!!choice);
  await p;
  return shown;
}
const sync = async (n = 2) => { for (let i = 0; i < n; i++) { await S.syncNotebook(); await L.settle(5); if (D.agrees && S.askedOff?.()) { await answerOff("off"); await S.syncNotebook(); } } };
// The password of everything that's shut here is given, as long as one of these opens something
async function unlockAll(list) {
  if (S.notebook.vault && !V.vault.key) await withPasswords(list, () => Lk.needKey());
  if (!S.notebook.vault && S.notebook.past?.length) await withPasswords(list, () => Lk.needKey());
  for (const f of S.notebook.folders.filter((x) => !x.gone)) await withPasswords(list, () => Lk.openLock(S.lockOf({ folder: f.id, set: {} }), f.name));
  for (let k = 0; k < 6; k++) for (const n of S.notebook.notes.filter((x) => x.sealed || S.isShut(x))) await withPasswords(list, () => Lk.openLock((S.lockToOpen ?? S.lockOf)(n), "a note"));
}
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a3bc0000000049454e44ae426082", "hex");
const D = { S, L, Lk, A, V, withPasswords, sync, answerOff, agrees: true, unlockAll, PNG };
parentPort.on("message", async (m) => {
  if (m.answer) { waits.get(m.answer)?.(m); waits.delete(m.answer); return; }
  if ("shift" in m) { shift = m.shift; return; }
  try { parentPort.postMessage({ done: m.id, value: await (0, eval)(`(${m.fn})`)(D, m.args) }); }
  catch (e) { parentPort.postMessage({ done: m.id, error: String(e?.stack ?? e) }); }
});
await S.ensureNotebook();
parentPort.postMessage({ ready: true });
