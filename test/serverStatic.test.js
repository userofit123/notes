// The app's own files as the server sends them: the right type for every kind (the PDF reader's .mjs worker too), and
// packed without holding up the server.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { startServer } from "./lib-server.js";

function webDir(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "notes-web-"));
  fs.mkdirSync(path.join(d, "assets"));
  fs.writeFileSync(path.join(d, "index.html"), "<!doctype html><title>Notes</title>");
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(d, f), body);
  return d;
}
// text like a big script (names used again and again), which takes long to pack at the best setting
function bulky(mb) {
  let x = 7; const r = () => (x = (x * 1103515245 + 12345) % 2147483648);
  const words = Array.from({ length: 3000 }, () => Array.from({ length: 3 + (r() % 8) }, () => String.fromCharCode(97 + (r() % 26))).join(""));
  const w = () => words[r() % 3000];
  let out = "";
  while (out.length < mb * 1e6) out += `function ${w()}(${w()},${w()}){return ${w()}.${w()}(${r() % 1000})}\n`;
  return out;
}

test("P-H7: the PDF reader's worker (.mjs) goes out as a script, so the browser runs it", async (t) => {
  const s = await startServer(t, {}, { web: webDir({ "assets/pdf.worker.min-x.mjs": "export const ok = 1;\n".repeat(200) }) });
  const r = await s.ask("GET", "/assets/pdf.worker.min-x.mjs", { headers: { "accept-encoding": "br" } });
  assert.equal(r.status, 200);
  assert.equal(r.headers["content-type"], "text/javascript");
});

test("P-H5: a big file asked for packed doesn't hold up the server (the app's other requests are answered meanwhile)", async (t) => {
  const s = await startServer(t, {}, { web: webDir({ "assets/big-x.js": bulky(6) }) });
  const t0 = Date.now();
  const big = s.ask("GET", "/assets/big-x.js", { headers: { "accept-encoding": "br" }, raw: true });
  await new Promise((r) => setTimeout(r, 20));
  const st = await s.ask("GET", "/api/auth/status");
  const waited = Date.now() - t0;
  assert.equal(st.status, 200);
  assert.ok(waited < 250, `the status waited ${waited} ms`);
  const r = await big;
  const body = r.headers["content-encoding"] === "br" ? zlib.brotliDecompressSync(r.body) : r.body;
  assert.ok(body.length >= 6e6, "the whole file came");
});

test("P-H5: a file packed by the build (file.br) is sent as it is", async (t) => {
  const js = "console.log('hi');\n".repeat(200);
  const s = await startServer(t, {}, { web: webDir({ "assets/a-x.js": js, "assets/a-x.js.br": zlib.brotliCompressSync(js) }) });
  const r = await s.ask("GET", "/assets/a-x.js", { headers: { "accept-encoding": "gzip, br" }, raw: true });
  assert.equal(r.headers["content-encoding"], "br");
  assert.equal(zlib.brotliDecompressSync(r.body).toString(), js);
  assert.equal(r.headers["content-type"], "text/javascript");
});
