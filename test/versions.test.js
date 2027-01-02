import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createNotebook, SESSION } from "../server/notebook.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function make() {
  let clock = 1_000_000_000_000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-ver-"));
  const n = createNotebook(dir, { now: () => clock });
  const ask = async (route, body, query = "") => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { user: { id: "me" }, headers: { "content-type": "application/json" } });
    let out;
    await n[route](req, {}, new URL("http://x/" + query), (r, status, data) => { out = { status, data }; });
    return out;
  };
  return { ask, tick: (ms) => { clock += ms; }, now: () => clock };
}
// (encrypted notes need a Notes password on the server)
const VAULT = { vault: { salt: "c2FsdA==", iter: 600_000, key: "a2V5", recovery: "cmVj", check: "Y2hlY2s=" } };
const note = (over) => ({ id: id(1), title: "Plan", body: "one", type: "rich", folder: null, pinned: false, ...over });

test("one version per sitting: the note as it was is kept when a save comes a sitting later", async () => {
  const { ask, tick, now } = make();
  let rev = (await ask("PUT /api/notebook/note", { note: note({ at: now() }), base: 0 })).data.rev;
  tick(5_000); rev = (await ask("PUT /api/notebook/note", { note: note({ body: "one two", at: now() }), base: rev })).data.rev;
  assert.equal((await ask("GET /api/notebook/versions", undefined, `?id=${id(1)}`)).data.versions.length, 0, "the same sitting: none yet");
  tick(SESSION + 1);
  await ask("PUT /api/notebook/note", { note: note({ body: "three", title: "Plan B", at: now() }), base: rev });
  const list = (await ask("GET /api/notebook/versions", undefined, `?id=${id(1)}`)).data.versions;
  assert.equal(list.length, 1); assert.equal(list[0].title, "Plan"); assert.equal(list[0].size, 7);
  const v = (await ask("GET /api/notebook/version", undefined, `?id=${id(1)}&at=${list[0].at}`)).data;
  assert.equal(v.body, "one two");
  assert.equal((await ask("GET /api/notebook/version", undefined, `?id=${id(1)}&at=123`)).status, 404);
  assert.equal((await ask("GET /api/notebook/versions", undefined, `?id=../x`)).status, 404);
});
test("a locked note's versions stay as given (the server can't read them)", async () => {
  const { ask, tick, now } = make(); await ask("PUT /api/notebook/vault", VAULT);
  let rev = (await ask("PUT /api/notebook/note", { note: note({ title: "", body: "CIPHER1", enc: 1, at: now() }), base: 0 })).data.rev;
  tick(SESSION + 1);
  await ask("PUT /api/notebook/note", { note: note({ title: "", body: "CIPHER2", enc: 1, at: now() }), base: rev });
  const [v] = (await ask("GET /api/notebook/versions", undefined, `?id=${id(1)}`)).data.versions;
  assert.equal(v.enc, 1);
  assert.equal((await ask("GET /api/notebook/version", undefined, `?id=${id(1)}&at=${v.at}`)).data.body, "CIPHER1");
});
test("turning encryption on leaves no readable version behind", async () => {
  const { ask, tick, now } = make(); await ask("PUT /api/notebook/vault", VAULT);
  let rev = (await ask("PUT /api/notebook/note", { note: note({ at: now() }), base: 0 })).data.rev;
  tick(SESSION + 1); rev = (await ask("PUT /api/notebook/note", { note: note({ body: "two", at: now() }), base: rev })).data.rev;
  assert.equal((await ask("GET /api/notebook/versions", undefined, `?id=${id(1)}`)).data.versions.length, 1);
  tick(SESSION + 1); await ask("PUT /api/notebook/note", { note: note({ title: "", body: "CIPHER", enc: 1, at: now() }), base: rev });
  assert.equal((await ask("GET /api/notebook/versions", undefined, `?id=${id(1)}`)).data.versions.length, 0);
});
test("putting a version back keeps what was there as a version too, even in the same sitting", async () => {
  const { ask, tick, now } = make();
  let rev = (await ask("PUT /api/notebook/note", { note: note({ at: now() }), base: 0 })).data.rev;
  tick(1000); await ask("PUT /api/notebook/note", { note: note({ body: "older words", at: now() }), base: rev, keep: true });
  const list = (await ask("GET /api/notebook/versions", undefined, `?id=${id(1)}`)).data.versions;
  assert.equal(list.length, 1);
  assert.equal((await ask("GET /api/notebook/version", undefined, `?id=${id(1)}&at=${list[0].at}`)).data.body, "one");
});
