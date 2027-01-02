// The Notes app's store (src/stores/notebook.js) without a browser: a stand-in page (localStorage, window, document),
// IndexedDB in memory (fake-indexeddb), and the real server code (server/notebook.js) answering its requests in place
// of the network. Each test file runs in a process of its own, so each gets a fresh store.
import "fake-indexeddb/auto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { Readable, Writable } from "node:stream";
// (NOTES_SERVER_ROOT: the server code of another copy of the app, as the 0.1.22 data for test/migrate.test.js was made with)
const { createNotebook } = await import(new URL(`file://${path.join(process.env.NOTES_SERVER_ROOT ?? path.resolve(import.meta.dirname, ".."), "server", "notebook.js")}`).href);

// Vite fills in import.meta.env in the app; here there is none
// (the store asked for afresh, "?restart": its parts in stores/notebook/ are fresh then too)
registerHooks({ resolve: (to, ctx, next) => { const r = next(to, ctx), q = new URL(ctx.parentURL ?? r.url).search; return q && r.url.includes("/src/stores/notebook/") ? { ...r, url: r.url + q } : r; }, load: (url, ctx, next) => { const r = next(url, ctx); return url.includes("/src/") && r.source ? { ...r, source: String(r.source).replaceAll("import.meta.env", "({})") } : r; } });

// (keys made here can be read back as bytes, so a device that remembers the notes' key keeps it from one process to the
// next: dumpDevice / restoreDevice below. In the app they can't be.)
{ const subtle = globalThis.crypto.subtle, imp = subtle.importKey.bind(subtle); subtle.importKey = (f, k, alg, ext, uses) => imp(f, k, alg, (alg?.name ?? alg) === "AES-GCM" ? true : ext, uses); }

// localStorage, which can be made full (every write throws, as a browser's does at its quota)
export const kept = new Map();
export const storage = { full: false };
globalThis.localStorage = {
  getItem: (k) => kept.get(k) ?? null,
  setItem: (k, v) => { if (storage.full) throw Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError", code: 22 }); kept.set(k, String(v)); },
  removeItem: (k) => kept.delete(k),
};
// (a pop-up that stays for a day doesn't keep a test waiting for it)
{ const real = globalThis.setTimeout; globalThis.setTimeout = (fn, ms, ...a) => { const t = real(fn, ms, ...a); if (ms >= 3_600_000) t.unref(); return t; }; }
await import("vue"); // before the page below is made up: Vue looks for a real one
globalThis.window = globalThis;
const listeners = new Map();
globalThis.addEventListener = (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); };
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { for (const fn of listeners.get(e.type) ?? []) fn(e); return true; };
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
const docListeners = new Map();
globalThis.document = { visibilityState: "visible", addEventListener: (t, fn) => { if (!docListeners.has(t)) docListeners.set(t, []); docListeners.get(t).push(fn); }, removeEventListener() {},
  documentElement: { classList: { toggle() {}, add() {}, remove() {} }, style: { setProperty() {} }, dataset: {} }, querySelector: () => null };
// the page going out of sight (a phone's app switcher, a closed tab)
export function hidePage() { document.visibilityState = "hidden"; for (const fn of docListeners.get("visibilitychange") ?? []) fn(); for (const fn of listeners.get("pagehide") ?? []) fn(); document.visibilityState = "visible"; }
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} });
globalThis.navigator ??= { userAgent: "node" };
// (Node 26 gives navigator Web Locks shared by the whole process; here two copies of the store in one process stand
// for two starts of the app, one after the other, never two tabs open together: so none, as on Node 22. A test that
// needs them puts in its own.)
Object.defineProperty(globalThis.navigator, "locks", { value: undefined, writable: true, configurable: true });
// (a picture read as a data: address, as the browser's FileReader does)
globalThis.FileReader ??= class { readAsDataURL(b) { b.arrayBuffer().then((a) => { this.result = `data:${b.type || "application/octet-stream"};base64,${Buffer.from(a).toString("base64")}`; this.onload?.(); }, (e) => { this.error = e; this.onerror?.(); }); } };
globalThis.innerWidth ??= 1280; globalThis.innerHeight ??= 800;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

// the server: its data folder, and every request the store made ("GET /api/notebook")
export const data = process.env.NOTES_TEST_DATA ?? fs.mkdtempSync(path.join(os.tmpdir(), "notes-store-")); // (NOTES_TEST_DATA: data kept from before)
export let server = createNotebook(data);
export const restartServer = () => (server = createNotebook(data));
export const asked = [];
export const net = { down: false };
globalThis.fetch = async (url, { method = "GET", body, headers = {} } = {}) => {
  if (net.down) throw new TypeError("Failed to fetch");
  const u = new URL(url, "http://x/"), buf = body instanceof Blob ? Buffer.from(await body.arrayBuffer()) : Buffer.from(body ?? "");
  asked.push(`${method} ${u.pathname}`);
  const req = Object.assign(Readable.from(buf.length ? [buf] : []), { user: { id: "me" }, headers: { "content-type": "application/json", ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) } });
  const route = server[`${method} ${u.pathname}`];
  if (!route) return { ok: false, status: 404, json: async () => ({ error: "not-found" }), headers: new Map() };
  // (a route answers through send(), or writes to the answer itself, as a picture does)
  let out;
  const raw = await new Promise((done) => {
    const chunks = [], head = { status: 200, headers: new Map() };
    const res = new Writable({ write(c, e, cb) { chunks.push(Buffer.from(c)); cb(); }, final(cb) { cb(); done({ ...head, body: Buffer.concat(chunks) }); } });
    res.writeHead = (status, h = {}) => { head.status = status; for (const [k, v] of Object.entries(h)) head.headers.set(k.toLowerCase(), v); };
    Promise.resolve(route(req, res, u, (r, status, d) => { out = { status, data: d }; done(null); })).catch(() => done(null));
  });
  if (!out && raw) return { ok: raw.status < 400, status: raw.status, headers: raw.headers, blob: async () => new Blob([raw.body], { type: raw.headers.get("content-type") ?? "" }), arrayBuffer: async () => raw.body.buffer.slice(raw.body.byteOffset, raw.body.byteOffset + raw.body.length), json: async () => JSON.parse(raw.body) };
  return { ok: out.status < 400, status: out.status, json: async () => out.data, headers: new Map() };
};
// (a book's file goes with an XMLHttpRequest, for how far it has got)
globalThis.XMLHttpRequest ??= class {
  upload = {};
  open(method, url) { this.method = method; this.url = url; }
  setRequestHeader() {}
  abort() { this.onload = this.onerror = null; }
  send(body) { fetch(this.url, { method: this.method, body }).then(async (r) => { this.status = r.status; this.responseText = JSON.stringify(await r.json().catch(() => ({}))); this.onload?.(); }, () => this.onerror?.()); }
};
globalThis.location ??= new URL("http://x/");
export const onServer = async () => (await (await fetch("api/notebook")).json());
export async function serverNote(id) {
  const r = await fetch("api/notebook/read", { method: "POST", body: JSON.stringify({ ids: [id] }) });
  return (await r.json()).notes[0] ?? null;
}

// the store, from this repository or another copy of the app (root: its folder)
export async function loadStore(root = path.resolve(import.meta.dirname, "..")) {
  const src = (p) => new URL(`file://${path.join(root, "src", p)}`).href;
  const { session } = await import(src("core/server.js"));
  session.status = "in";
  const store = await import(src("stores/notebook.js"));
  const notes = await import(src("stores/notes.js"));
  return Object.defineProperty({ ...store, session }, "toasts", { get: () => notes.notes.toasts });
}

// everything the store keeps in IndexedDB, by store name
export async function idbDump() {
  const out = {};
  for (const { name } of await indexedDB.databases()) {
    if (!name.startsWith("notes-notebook:")) continue;
    const db = await new Promise((ok, no) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    out[name] = {};
    for (const s of db.objectStoreNames) out[name][s] = await new Promise((ok) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result); });
    db.close();
  }
  return out;
}
export const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

// A device's own copy (localStorage, and its notes database with pictures as base64), to stop and start it again in
// another process, as an app that was closed (or stopped by a crash) and opened again.
export async function dumpDevice() {
  const blobs = async (v) => { if (v instanceof Blob) return { __blob: Buffer.from(await v.arrayBuffer()).toString("base64"), type: v.type }; if (Array.isArray(v)) return Promise.all(v.map(blobs)); if (v && typeof v === "object") { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = await blobs(x); return o; } return v; };
  return { idb: await blobs(await idbDump()), localStorage: Object.fromEntries(kept), keys: await keysDump() };
}
// the key this device remembers ("Remember on this device"): core/vault.js keeps it in the notes-keys database
async function keysDb() { return new Promise((ok, no) => { const r = indexedDB.open("notes-keys", 1); r.onupgradeneeded = () => r.result.createObjectStore("k"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
async function keysDump() {
  const db = await keysDb();
  const all = await new Promise((ok) => { const st = db.transaction("k").objectStore("k"), ks = st.getAllKeys(), vs = st.getAll(); vs.onsuccess = () => ok(ks.result.map((k, i) => [k, vs.result[i]])); });
  db.close();
  return Promise.all(all.map(async ([k, v]) => [k, v instanceof CryptoKey ? { __key: Buffer.from(await crypto.subtle.exportKey("raw", v)).toString("base64") } : v]));
}
export async function restoreDevice(device) {
  for (const [k, v] of Object.entries(device.localStorage)) kept.set(k, v);
  if (device.keys?.length) {
    const vals = await Promise.all(device.keys.map(async ([k, v]) => [k, v?.__key ? await crypto.subtle.importKey("raw", Buffer.from(v.__key, "base64"), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]) : v]));
    const db = await keysDb();
    await new Promise((ok, no) => { const t = db.transaction("k", "readwrite"); for (const [k, v] of vals) t.objectStore("k").put(v, k); t.oncomplete = ok; t.onerror = () => no(t.error); });
    db.close();
  }
  const unblob = (v) => (v && typeof v === "object" ? ("__blob" in v ? new Blob([Buffer.from(v.__blob, "base64")], { type: v.type }) : Array.isArray(v) ? v.map(unblob) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unblob(x)]))) : v);
  for (const [name, stores] of Object.entries(device.idb)) {
    await new Promise((ok, no) => {
      const r = indexedDB.open(name, 3);
      r.onupgradeneeded = () => { for (const s of ["notes", "folders", "pictures", "versions", "books"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: "id" }); };
      r.onsuccess = () => { const t = r.result.transaction(Object.keys(stores), "readwrite"); for (const [s, list] of Object.entries(stores)) for (const x of list) t.objectStore(s).put(unblob(x)); t.oncomplete = () => { r.result.close(); ok(); }; t.onerror = () => no(t.error); };
      r.onerror = () => no(r.error);
    });
  }
}
