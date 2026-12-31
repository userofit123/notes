import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { createDictionaries } from "../server/dictionaries.js";
// (R) the server hands older apps a spelling dictionary from the app's own copy, and never fetches anything from
// outside; nothing but the dictionary packages' two files can be asked for
import zlib from "node:zlib";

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

test("a dictionary comes from the app's own copy, unpacked, with no fetch", async () => {
  const web = fs.mkdtempSync(path.join(os.tmpdir(), "web-"));
  fs.mkdirSync(path.join(web, "dictionaries"));
  fs.writeFileSync(path.join(web, "dictionaries", "en.dic.z"), zlib.gzipSync("1\nsample\n"));
  fs.writeFileSync(path.join(web, "dictionaries", "de-at.aff.z"), zlib.gzipSync("SET UTF-8\n"));
  const was = globalThis.fetch; globalThis.fetch = () => { throw new Error("must not fetch"); };
  try {
    const r = createDictionaries(web)["GET /api/dictionary"];
    const a = await call(r, "pkg=dictionary-en%404.0.0&file=index.dic");
    assert.equal(a.status, 200); assert.equal(a.body, "1\nsample\n");
    assert.equal((await call(r, "pkg=dictionary-de-at%403.0.0&file=index.aff")).body, "SET UTF-8\n");
    assert.equal((await call(r, "pkg=dictionary-fr%403.0.0&file=index.aff")).status, 404, "one the app doesn't have");
  } finally { globalThis.fetch = was; }
});

test("nothing but a dictionary package's two files can be asked for", async () => {
  const d = createDictionaries(fs.mkdtempSync(path.join(os.tmpdir(), "web-")));
  const r = d["GET /api/dictionary"];
  for (const q of ["pkg=lodash%404.0.0&file=index.dic", "pkg=dictionary-en%404.0.0&file=package.json", "pkg=dictionary-en%404.0.0%2F..%2F..&file=index.dic", "pkg=dictionary-en&file=index.aff"]) {
    assert.equal((await call(r, q)).status, 400, q);
  }
});
