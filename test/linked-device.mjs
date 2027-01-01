// One run of Notes on a device, for test/linkedKept.test.js: opens it as it was left, does the steps, and stops at once.
//   node linked-device.mjs <state.json> '<steps>'    prints what it found
import fs from "node:fs";
import { loadStore, restoreDevice, dumpDevice, settle, hidePage, kept } from "./lib-store.js";
const [, , file, todo] = process.argv, st = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { disk: {} };
if (st.device) await restoreDevice(st.device);
const steps = JSON.parse(todo), disk = st.disk, writes = [];
let mode = steps[0].start ?? "ok", asked = 0;
globalThis.notesApp = { files: {
  read: async (p) => { if (mode === "away") throw new Error("away"); return { bytes: new Uint8Array(Buffer.from(disk[p].b64, "base64")), mtime: disk[p].mtime }; },
  write: async (p, b, mtime) => {
    if (mode === "away") return { ok: false, error: "away" };
    if (mtime && mtime !== disk[p].mtime) return { ok: false, error: "changed" };
    if (mode === "hang") return new Promise(() => {});
    disk[p] = { b64: Buffer.from(b).toString("base64"), mtime: disk[p].mtime + 1 }; writes.push(p);
    return mode === "lost" ? new Promise(() => {}) : { ok: true, mtime: disk[p].mtime };
  } } };
// (a file in one of the server's folders: the same disk, asked over the network)
const real = globalThis.fetch;
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url, "http://x/"), p = "/" + u.searchParams.get("path"), f = globalThis.notesApp.files;
  const json = (status, d) => new Response(JSON.stringify(d), { status });
  if (u.pathname === "/api/files") return json(200, { roots: [{ name: "Docs", rw: true }] });
  if (u.pathname === "/api/files/read") { if (mode === "away") throw new TypeError("Failed to fetch"); return disk[p] ? new Response((await f.read(p)).bytes, { headers: { "x-mtime": String(disk[p].mtime) } }) : new Response("", { status: 404 }); }
  if (u.pathname === "/api/files/write") { const r = await f.write(p, new Uint8Array(await new Response(o.body).arrayBuffer()), Number(u.searchParams.get("mtime"))); return r.ok ? json(200, r) : json(r.error === "changed" ? 409 : 503, {}); }
  return real(url, o);
};
const S = await loadStore(), { deviceId } = await import("../src/core/server.js"), L = await import("../src/core/linked.js"), A = await import("../src/core/ask.js"), V = await import("../src/core/vault.js");
await S.ensureNotebook(); await S.syncNotebook();
for (const s of steps) {
  if (s.disk) mode = s.disk;
  if (s.change) disk["/" + s.change] = { b64: Buffer.from(s.text).toString("base64"), mtime: 999 };
  if (s.gone) delete disk["/" + s.gone];
  if (s.link) {
    disk["/" + s.link] = { b64: s.b64 ?? Buffer.from(s.text).toString("base64"), mtime: 10 };
    let folder = null;
    if (s.lock) { const { lock, key } = await V.makeOwnLock("its own password"); folder = S.saveFolder("Shut", undefined, { set: { lock: "own" }, lock }); V.vault.own = new Map([[folder, key]]); }
    st.id = S.addNote({ title: "List", body: "", type: "plain", folder, link: s.server ? { where: "server", root: "Docs", path: s.link, device: "", name: s.link, mtime: 10 } : { where: "device", root: "", path: "/" + s.link, device: deviceId, name: s.link, mtime: 10 } });
    await S.syncNotebook(); await settle(300); await L.openLinked(st.id, { again: true });
  }
  if (s.type) { const n = S.noteById(st.id); S.editNote(st.id, { body: n.type === "plain" ? n.body + s.type : n.body.replace(/<\/p>\s*$/, `${s.type}</p>`) }); }
  if (s.swap) S.editNote(st.id, { body: S.noteById(st.id).body.replace(s.swap[0], s.swap[1]) });
  if (s.hide) { hidePage(); await settle(150); }
  if (s.unlock) { const f = S.notebook.folders[0]; V.vault.own = new Map([[f.id, await V.openOwnLock(f.lock, "its own password")]]); await S.unsealAll(); }
  if (s.wait) await settle(s.wait);
  if (s.wait && A.asking.open) asked++;
  if (s.answer != null) { A.answer(s.answer); await settle(100); }
}
st.device = await dumpDevice();
const typed = Object.values(st.device.idb).flatMap((d) => d.versions ?? []).filter((v) => String(v.id).startsWith("typed:"));
fs.writeFileSync(file, JSON.stringify(st));
console.log("FOUND " + JSON.stringify({ disk: Object.fromEntries(Object.entries(disk).map(([k, v]) => [k, Buffer.from(v.b64, "base64").toString()])), writes: writes.length, asked, state: L.linked.state[st.id], why: L.linked.why[st.id], body: S.noteById(st.id)?.body, waiting: typed.length, raw: JSON.stringify([typed, [...kept]]), beside: S.notebook.notes.filter((n) => / \(not saved to the file\)$/.test(n.title)).map((n) => n.body) }));
process.exit(0);
