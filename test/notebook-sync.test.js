// The Notes app's store (src/stores/notebook.js) against the real server code, without a browser: what happens when
// the server is full. Its database falls back to memory here.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { Readable } from "node:stream";
import { createNotebook, LIMITS } from "../server/notebook.js";

// Vite fills in import.meta.env in the app; here there is none
// (the store asked for afresh, "?restart": its parts in stores/notebook/ are fresh then too)
registerHooks({ resolve: (to, ctx, next) => { const r = next(to, ctx), q = new URL(ctx.parentURL ?? r.url).search; return q && r.url.includes("/src/stores/notebook/") ? { ...r, url: r.url + q } : r; }, load: (url, ctx, next) => { const r = next(url, ctx); return url.includes("/src/") && r.source ? { ...r, source: String(r.source).replaceAll("import.meta.env", "({})") } : r; } });
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
await import("vue"); // before the page below is made up: Vue looks for a real one
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.dispatchEvent ??= () => true;
globalThis.document ??= { addEventListener() {}, visibilityState: "visible", documentElement: { classList: { toggle() {}, add() {}, remove() {} }, style: {} } };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} });
globalThis.navigator ??= { userAgent: "node" };
globalThis.innerWidth ??= 1280; globalThis.innerHeight ??= 800;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

const server = createNotebook(fs.mkdtempSync(path.join(os.tmpdir(), "hd-notes-sync-")));
const asked = [];
globalThis.fetch = async (url, { method = "GET", body } = {}) => {
  const u = new URL(url, "http://x/"), buf = body instanceof Blob ? Buffer.from(await body.arrayBuffer()) : Buffer.from(body ?? "");
  asked.push(`${method} ${u.pathname}`);
  const req = Object.assign(Readable.from(buf.length ? [buf] : []), { user: { id: "me" }, headers: { "content-type": "application/json" } });
  let out;
  await server[`${method} ${u.pathname}`](req, {}, u, (r, status, data) => { out = { status, data }; });
  return { ok: out.status < 400, status: out.status, json: async () => out.data };
};
const count = (what) => asked.filter((a) => a === what).length;

const { session } = await import("../src/core/server.js");
session.status = "in";
const { addPicture, editNote, newNote, notebook, noteById, saveFolder, syncNotebook, ensureNotebook } = await import("../src/stores/notebook.js");
const { notes } = await import("../src/stores/notes.js");
const said = (title) => notes.toasts.filter((t) => t.title === title).length;
const onServer = async () => (await (await fetch("api/notebook")).json());

// (a picture goes with an XMLHttpRequest: src/core/server.js sendFile)
globalThis.XMLHttpRequest = class {
  upload = {};
  open(method, url) { this.method = method; this.url = url; }
  setRequestHeader() {}
  send(body) { fetch(this.url, { method: this.method, body }).then(async (r) => { this.status = r.status; this.responseText = JSON.stringify(await r.json()); this.onload(); }, () => this.onerror()); }
};

test("a folder the server has no room for doesn't hold back the notes, and goes out once there is room", async () => {
  await ensureNotebook();
  LIMITS.folders = 1;
  saveFolder("First");
  const second = saveFolder("Second");
  const n = newNote({ folder: second });
  editNote(n, { title: "Written after the limit" });
  await syncNotebook(); await syncNotebook();
  let there = await onServer();
  assert.deepEqual(there.folders.map((f) => f.name), ["First"]);
  assert.equal(there.notes.length, 1);
  assert.equal(noteById(n).folder, second);
  assert.equal(notebook.state, "here");
  assert.equal(said("This folder stays on this device only"), 1);
  LIMITS.folders = 200;
  await syncNotebook(); await syncNotebook();
  there = await onServer();
  assert.equal(there.folders.length, 2);
  assert.equal(noteById(n).dirty, false);
  assert.equal((await (await fetch("api/notebook/read", { method: "POST", body: JSON.stringify({ ids: [n] }) })).json()).notes[0].folder, second);
  assert.equal(notebook.state, "saved");
});

test("every setting is this device's own; only encryption and locks go to the server (R: standalone settings)", async () => {
  await ensureNotebook();
  const { saveSettings, accountNow } = await import("../src/stores/notebook.js");
  const { dev } = await import("../src/core/deviceSets.js");
  const { effective } = await import("../src/lib/settings.js");
  while (notebook.folders.some((f) => f.dirty) || notebook.notes.some((n) => n.dirty)) await syncNotebook();
  const f = saveFolder("Mine here");
  await syncNotebook();
  asked.length = 0;
  saveSettings({ sort: "name", type: "plain", offline: false, autolock: 15 });
  saveFolder(null, f, { set: { sort: "created", color: 3, offline: false } });
  await syncNotebook();
  assert.equal(count("PUT /api/notebook/settings"), 0, "no account setting was sent");
  assert.equal(count("PUT /api/notebook/folder"), 0, "no folder was sent for its order or colour");
  assert.equal(notebook.folders.find((x) => x.id === f).dirty, false);
  assert.deepEqual({ ...dev.folders[f] }, { sort: "created", color: 3, offline: false });
  assert.equal(accountNow.value.sort, "name");
  assert.equal(effective("sort", { folder: f, folders: notebook.folders, account: notebook.settings }).value, "created");
  // what the server keeps (another device) is untouched
  const there = await onServer();
  assert.deepEqual(there.folders.find((x) => x.id === f).set, {});
  assert.notEqual(there.settings?.sort, "name");
  // encryption and the lock do go
  saveFolder(null, f, { set: { ...dev.folders[f], encrypt: false } });
  await syncNotebook();
  assert.equal(count("PUT /api/notebook/folder"), 1);
  assert.deepEqual((await onServer()).folders.find((x) => x.id === f).set, { encrypt: false });
});

test("a picture the server has no room for is sent and reported once, not at every save", async () => {
  await ensureNotebook();
  LIMITS.pictures = 10;
  const png = new Blob([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(20)], { type: "image/png" });
  const src = await addPicture(png), n = newNote({});
  asked.length = 0;
  for (const word of ["one", "two", "three"]) { editNote(n, { body: `![x](${src}) ${word}` }); while (noteById(n).dirty) await syncNotebook(); }
  assert.equal(count("POST /api/notebook/picture"), 1);
  assert.equal(said("A picture stays on this device only"), 1);
});

test("an unsent note left on this device after signing out and in again goes out without opening Notes", async () => {
  // a small stand-in for IndexedDB, holding one database with a note that never reached the server
  const dbs = new Map(), fire = (r, v) => setTimeout(() => { r.result = v; r.onsuccess?.(); });
  const make = (name) => dbs.get(name) ?? dbs.set(name, { notes: new Map(), folders: new Map(), pictures: new Map(), versions: new Map() }).get(name);
  globalThis.indexedDB = {
    databases: async () => [...dbs.keys()].map((name) => ({ name })),
    open: (name) => {
      const data = make(name), r = {};
      const db = { close() {}, createObjectStore() {}, transaction: () => {
        const t = {}; setTimeout(() => setTimeout(() => t.oncomplete?.()));
        t.objectStore = (s) => ({ getAll: () => { const q = {}; fire(q, [...data[s].values()]); return q; }, getAllKeys: () => { const q = {}; fire(q, [...data[s].keys()]); return q; }, get: (id) => { const q = {}; fire(q, data[s].get(id)); return q; },
          put: (v) => { data[s].set(v.id, v); return {}; }, delete: (id) => { data[s].delete(id); return {}; } });
        return t;
      } };
      setTimeout(() => { r.result = db; r.onupgradeneeded?.(); r.onsuccess?.(); });
      return r;
    },
  };
  localStorage.setItem("notes:user", "me");
  const id = crypto.randomUUID();
  make("notes-notebook:here:me").notes.set(id, { id, title: "Left behind", body: "x", type: "plain", folder: null, pinned: false, at: 1, created: 1, rev: 0, base: null, dirty: true });
  localStorage.removeItem("notes:notebook-unsent"); // signing out takes the mark away
  assert.equal((await onServer()).notes.some((x) => x.id === id), false);
  const fresh = await import("../src/stores/notebook.js?unsent"); // a page that has not opened Notes yet
  await fresh.ensureNotebook(); await fresh.syncNotebook();
  assert.equal((await onServer()).notes.some((x) => x.id === id), true);
  delete globalThis.indexedDB;
});
