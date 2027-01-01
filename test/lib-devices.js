// Several devices and one server, for tests of what goes from one to another. Each device is the real store in a thread of
// its own (device-worker.mjs); the server is the real one (server/notebook.js) on a folder of its own. A device can stop at
// any request it makes, as a phone does, and start again with what it had kept by then.
import { Worker } from "node:worker_threads";
import { Readable, Writable } from "node:stream";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNotebook } from "../server/notebook.js";

const ROOT = path.resolve(import.meta.dirname, "..");
export const DAY = 86_400_000;
export function world(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-devices-")), devices = [];
  const w = { data, shift: 0, server: null };
  const start = () => (w.server = createNotebook(data, { now: () => Date.now() + w.shift }));
  start();
  w.restartServer = start;
  t.after(async () => { for (const d of devices) await d.worker?.terminate(); fs.rmSync(data, { recursive: true, force: true }); });
  w.later = (ms) => { w.shift += ms; for (const d of devices) d.worker?.postMessage({ shift: w.shift }); };
  // every file the server keeps, as [name, text]
  w.files = () => fs.readdirSync(data, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(data, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(data, f), "latin1")]);
  w.ask = (method, url, body = null, headers = {}) => new Promise((done) => {
    const u = new URL(url, "http://x/"), route = w.server[`${method} ${u.pathname}`];
    if (!route) return done({ status: 404, headers: {}, body: Buffer.from("{}") });
    const req = Object.assign(Readable.from(body?.length ? [Buffer.from(body)] : []), { user: { id: "me" }, headers: { "content-type": "application/json", ...headers } });
    const chunks = [], head = { status: 200, headers: {} };
    const res = new Writable({ write(c, e, cb) { chunks.push(Buffer.from(c)); cb(); }, final(cb) { cb(); done({ ...head, body: Buffer.concat(chunks) }); } });
    res.writeHead = (status, h = {}) => { Object.assign(head, { status, headers: Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)])) }); };
    Promise.resolve(route(req, res, u, (r, status, d) => done({ status, headers: {}, body: Buffer.from(JSON.stringify(d)) }))).catch((e) => done({ status: 500, headers: {}, body: Buffer.from(JSON.stringify({ error: String(e) })) }));
  });
  w.device = async ({ root = ROOT, alone = false } = {}) => {
    const d = { worker: null, state: null, runs: new Map(), n: 0, stopAt: null };
    devices.push(d);
    d.start = () => new Promise((ok, no) => {
      const k = (d.worker = new Worker(path.join(import.meta.dirname, "device-worker.mjs"), { workerData: { root, state: d.state, alone, offset: w.shift } }));
      k.on("error", no);
      k.on("message", async (m) => {
        if (d.worker !== k) return;
        if (m.ready) return ok(d);
        if (m.done) { const r = d.runs.get(m.done); d.runs.delete(m.done); return m.error ? r.no(new Error(m.error)) : r.ok(m.value); }
        // (stopAt: { in: how many requests from now, applied: whether the server still got that one })
        const stop = d.stopAt && --d.stopAt.in < 0 ? d.stopAt : null;
        if (stop) { d.stopAt = null; d.stopping = (async () => { if (stop.applied) await w.ask(m.method, m.path, m.body, m.headers); await d.stop(); })(); return; }
        const r = await w.ask(m.method, m.path, m.body, m.headers);
        if (d.worker === k) k.postMessage({ answer: m.fetch, ...r });
      });
    });
    const send = (fn, args) => new Promise((ok, no) => { if (!d.worker) return ok(undefined); const id = ++d.n; d.runs.set(id, { ok, no }); d.worker.postMessage({ id, fn: fn.toString(), args }); });
    // gives the value, or undefined when the device stopped meanwhile
    d.run = (fn, args) => send(fn, args);
    // (once at a time: what it had kept is read from it only while it still runs)
    d.stop = () => (d.worker ? (d.ending ??= end().finally(() => { d.ending = null; })) : Promise.resolve());
    const end = async () => {
      const k = d.worker;
      d.state = await send((D) => D.L.dumpDevice());
      d.worker = null;
      await k.terminate();
      for (const r of d.runs.values()) r.ok(undefined);
      d.runs.clear();
      d.stopped = true;
    };
    d.restart = async () => { d.stopAt = null; await d.stopping; d.stopping = null; if (d.worker) await d.stop(); d.stopAt = null; d.stopped = false; return d.start(); };
    return d.start();
  };
  return w;
}
