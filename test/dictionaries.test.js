import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { createDictionaries } from "../server/dictionaries.js";

// (coordinator) the server fetches a spelling dictionary once, keeps it, and hands it to every device; it fetches
// nothing but the dictionary packages' two files
function call(route, q) {
  return new Promise((done) => {
    const out = { status: 0, body: "" };
    const send = (r, s, b) => { out.status = s; out.body = JSON.stringify(b); done(out); };
    // the answer: a stream that collects what the route writes (it pipes the kept file into it)
    const w = new Writable({ write(c, e, cb) { out.body += c; cb(); } });
    w.writeHead = (s) => { out.status = s; };
    w.on("finish", () => done(out));
    route({}, w, new URL("http://x/api/dictionary?" + q), send);
  });
}

test("a dictionary is fetched once from the package site, then served from the data folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dict-"));
  const asked = [];
  const d = createDictionaries(dir, { fetcher: async (url) => { asked.push(url); return { status: 200, body: Buffer.from(url.endsWith(".aff") ? "SET UTF-8\n" : "1\nsample\n") }; } });
  const r = d["GET /api/dictionary"];
  const a = await call(r, "pkg=dictionary-en%404.0.0&file=index.dic");
  assert.equal(a.status, 200); assert.equal(a.body, "1\nsample\n");
  const b = await call(r, "pkg=dictionary-en%404.0.0&file=index.dic");
  assert.equal(b.body, "1\nsample\n");
  assert.deepEqual(asked, ["https://cdn.jsdelivr.net/npm/dictionary-en@4.0.0/index.dic"]);
});

test("nothing but a dictionary package's two files can be asked for", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dict-"));
  const d = createDictionaries(dir, { fetcher: async () => { throw new Error("must not fetch"); } });
  const r = d["GET /api/dictionary"];
  for (const q of ["pkg=lodash%404.0.0&file=index.dic", "pkg=dictionary-en%404.0.0&file=package.json", "pkg=dictionary-en%404.0.0%2F..%2F..&file=index.dic", "pkg=dictionary-en&file=index.aff"]) {
    assert.equal((await call(r, q)).status, 400, q);
  }
});
