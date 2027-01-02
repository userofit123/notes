// (review of hard1) Notes stopped at any point of a password change, then opened again: every note, version, deleted
// note and picture ends with the new key alone, each note keeps exactly the versions it had, and nothing is lost.
// hard1 at 918d360: a note sent again with the new key left its previous text, under the old key, as a new version, and
// a stop meant those stayed under the old key. Each run on its own copy of the data, stopped at the Kth request.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const C = await import(new URL(`file://${path.join(path.resolve(import.meta.dirname, ".."), "src/core/crypto.js")}`).href);
const opens = async (key, s, ad) => { try { await C.openText(key, s, ad); return true; } catch { return false; } };
// the data as it is just before the change: made once, copied for each run
const base = fs.mkdtempSync(path.join(os.tmpdir(), "notes-rekey-crash-"));
fs.mkdirSync(path.join(base, "server"));
const run = (dir, step, env = {}) => {
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, "rekey-device.mjs"), step, dir], { env: { ...process.env, ...env }, encoding: "utf8", timeout: 120_000 });
  assert.equal(r.status, 0, `${step}: ${r.stderr.slice(-1500)}`);
};
run(base, "A-setup"); run(base, "A-versions");

for (const K of [1, 2, 3, 4, 6, 8, 11, 15, 20, 30]) {
  test(`stopped at request ${K} after the new key reached the server`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `notes-rekey-crash-${K}-`));
    fs.cpSync(base, dir, { recursive: true });
    run(dir, "A-change-crash", { CRASH_K: String(K) });
    assert.ok(!fs.existsSync(path.join(dir, "out.json")) || !JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")).noCrash, "it did stop there");
    run(dir, "A-resume2");
    const me = path.join(dir, "server", "notebook", "me"), db = JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8"));
    const e = JSON.parse(fs.readFileSync(path.join(dir, "expected.json"), "utf8"));
    const v = db.vault;
    const key = await C.keyFrom(await C.open(await C.fromPassword("second password two", v.salt, v.iter), C.unb64(v.key)));
    const oldKey = await C.keyFrom(await C.open(key, C.unb64(v.old[0].k)));
    assert.deepEqual(Object.keys(db.notes).sort(), e.notes.map((n) => n.id).sort(), "every note, nothing more");
    for (const n of e.notes) {
      const body = fs.readFileSync(path.join(me, "n", n.id + ".md"), "utf8");
      assert.ok(await opens(key, body, n.id) && !(await opens(oldKey, body, n.id)), `${n.title}: the new key only`);
      assert.equal(JSON.parse(await C.openText(key, body, n.id)).b, n.body, `${n.title}: its words`);
      const list = (() => { try { return JSON.parse(fs.readFileSync(path.join(me, "v", n.id, "list.json"), "utf8")); } catch { return []; } })();
      assert.equal(list.length, ["Note 1", "Note 3"].includes(n.title) ? 2 : 0, `${n.title}: the versions it had, no more`);
      for (const ver of list) assert.ok(await opens(key, fs.readFileSync(path.join(me, "v", n.id, `${ver.at}.md`), "utf8"), n.id), `${n.title}: a version with the new key`);
    }
    const t = fs.readFileSync(path.join(me, "t", e.gone + ".md"), "utf8");
    assert.ok(await opens(key, t, e.gone), "Recently deleted, with the new key");
    await C.open(key, new Uint8Array(fs.readFileSync(path.join(me, "p", JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8")).pictures[e.picture].forms[0].file))));
  });
}
