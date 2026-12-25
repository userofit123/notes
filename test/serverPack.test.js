import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";

// The server sends its answers packed when asked (brotli or gzip), and a GET answer that hasn't changed as
// "not modified" when asked with its tag, so a look that would bring back the same costs next to nothing.
const get = (port, p, headers = {}) => new Promise((ok, no) => http.get({ host: "127.0.0.1", port, path: p, headers: { origin: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}`, ...headers } }, (r) => {
  const b = []; r.on("data", (c) => b.push(c)); r.on("end", () => ok({ status: r.statusCode, h: r.headers, body: Buffer.concat(b) }));
}).on("error", no));

const put = (port, p, body) => new Promise((ok, no) => {
  const data = JSON.stringify(body);
  const r = http.request({ host: "127.0.0.1", port, path: p, method: "PUT", headers: { origin: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}`, "content-type": "application/json", "content-length": Buffer.byteLength(data) } },
    (res) => { res.resume(); res.on("end", () => ok(res.statusCode)); });
  r.on("error", no); r.end(data);
});

test("answers are packed when asked, and an unchanged one comes back as not modified", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-pack-")), port = 20000 + Math.floor(Math.random() * 20000);
  const srv = spawn(process.execPath, ["server/index.js"], { env: { ...process.env, AUTH: "off", DATA_DIR: dir, PORT: String(port), LISTEN_HOST: "127.0.0.1" }, stdio: "ignore" });
  t.after(() => srv.kill());
  for (let i = 0; i < 50; i++) { try { await get(port, "/api/notebook"); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  // enough notes to be worth packing
  for (let i = 0; i < 60; i++) {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    assert.equal(await put(port, "/api/notebook/note", { note: { id, title: `Note number ${i}`, body: "Some words", type: "plain" }, base: 0 }), 200);
  }
  const p = "/api/notebook";
  const plain = await get(port, p);
  assert.equal(plain.status, 200);
  assert.equal(plain.h["content-encoding"], undefined);
  assert.equal(JSON.parse(plain.body).notes.length, 60);
  const br = await get(port, p, { "accept-encoding": "gzip, br" });
  assert.equal(br.h["content-encoding"], "br");
  assert.ok(br.body.length < plain.body.length / 2);
  assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(br.body)).notes, JSON.parse(plain.body).notes);
  const gz = await get(port, p, { "accept-encoding": "gzip" });
  assert.equal(gz.h["content-encoding"], "gzip");
  assert.ok(br.h.etag);
  const again = await get(port, p, { "if-none-match": br.h.etag });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);
  // a small answer is sent as it is
  const small = await get(port, "/api/auth/status", { "accept-encoding": "br" });
  assert.equal(small.status, 200);
  assert.equal(small.h["content-encoding"], undefined);
});
