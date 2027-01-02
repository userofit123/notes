// (N-15) "Encryption was turned off on another device. Is that right?": a server that says so is never believed on its own.
// Until the person answers nothing that was encrypted goes there readable and nothing is lost; no keeps it encrypted, and
// the device it was turned off on isn't asked. (N-20) And encrypted text belongs to its note: a server can't swap two.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, words, write, edit, folder, lock, sync, unlock, password, readable, turnOff, index, said } from "./lib-devices.js";

const ASKED = "Encryption was turned off on another device. Is that right?";
const asked = (d) => d.run((D) => D.S.askedOff());
const careful = (d) => d.run((D) => { D.agrees = false; });
const say = (d, choice) => d.run((D, c) => D.answerOff(c), choice);
const put = (w, what, body) => w.ask("PUT", `/api/notebook/${what}`, JSON.stringify(body));
const enc = async (w, id) => JSON.parse((await w.ask("POST", "/api/notebook/read", JSON.stringify({ ids: [id] }))).body).notes[0].enc ?? 0;
async function two(t, all = true) {
  const w = world(t), a = await w.device(); await careful(a); await password(a, "notes pw", all); await sync(a);
  const b = await w.device(); await careful(b); await sync(b); await unlock(b, ["notes pw"]);
  return { w, a, b };
}
// What the server can do to a folder: change it as if a device had
const putFolder = async (w, id, patch) => { const f = (await index(w)).folders.find((x) => x.id === id), next = { ...f, ...patch, at: Date.now() }; const r = await put(w, "folder", { ...next, folder: next, key: (await index(w)).vault?.salt, changed: ["set.lock", "set.encrypt"], wasLock: { value: f.set.lock ?? null, rec: f.lock ?? null } }); assert.equal(r.status, 200, String(r.body)); };

for (const how of ["no password", "turned off, with the proof of an earlier time"]) test(`the server says: ${how}. Nothing goes readable before the answer, nor after no`, async (t) => {
  const w = world(t), a = await w.device(); await careful(a); await password(a, "notes pw"); const id = await write(a, null, "secret one"); await sync(a);
  const { vault } = await index(w);
  const off = how === "no password" ? null : await a.run((D, v) => D.V.sealOff(v), vault);
  if (off) await put(w, "vault", { vault: { ...vault, off }, old: vault.check }); else await put(w, "vault", { vault: null, old: vault.check });
  await sync(a, 3); await edit(a, id, "secret two"); const made = await write(a, null, "secret three"); await sync(a, 3);
  assert.ok(await asked(a)); assert.ok((await said(a)).includes(ASKED));
  await a.restart(); await careful(a); await sync(a, 3); assert.ok(await asked(a), "asked again after Notes was closed");
  await say(a, null); await sync(a, 2); assert.ok(await asked(a), "closed without an answer");
  assert.deepEqual(readable(w, "secret "), []); assert.equal((await words(a, id)).body, "secret two");
  const shown = await say(a, "keep"); assert.equal(shown.title, ASKED); assert.equal(shown.choice, "keep");
  await sync(a, 4);
  assert.equal(await asked(a), false); assert.deepEqual(readable(w, "secret "), []);
  const now = (await index(w)).vault; assert.ok(now && !now.off);
  const c = await w.device(); await sync(c); await unlock(c, ["notes pw"]);
  assert.equal((await words(c, id)).body, "secret two"); assert.equal((await words(c, made)).body, "secret three");
});

test("the server says encryption is off for all notes: nothing goes readable before the answer, nor after no", async (t) => {
  const { w, a, b } = await two(t); const id = await write(b, null, "secret one"); await sync(b); await sync(a);
  const settings = (await index(w)).settings;
  const r = await put(w, "settings", { settings: { ...settings, encrypt: false } }); assert.equal(r.status, 200);
  await sync(b, 2); await edit(b, id, "secret two"); const made = await write(b, null, "secret three"); await sync(b, 3);
  assert.ok(await asked(b)); assert.ok((await said(b)).includes(ASKED)); assert.deepEqual(readable(w, "secret "), []);
  await say(b, "keep"); await sync(b, 3);
  assert.equal((await index(w)).settings.encrypt, true); assert.equal(await asked(b), false);
  assert.deepEqual(readable(w, "secret "), []); assert.equal(await enc(w, made), 1);
});

test("encryption turned off for all notes: the device it was done on isn't asked, the other one is, and yes makes them readable", async (t) => {
  const { w, a, b } = await two(t); const id = await write(a, null, "open words"); await sync(a); await sync(b);
  await a.run((D) => { D.S.saveSettings({ encrypt: false }); D.S.relocked((n) => n.enc === 1); }); await a.run((D) => D.L.settle(400)); await sync(a, 3);
  assert.equal(await asked(a), false); assert.ok(!(await said(a)).includes(ASKED)); assert.equal(await enc(w, id), 0);
  await sync(b, 2); assert.ok(await asked(b));
  const made = await write(b, null, "written there"); await sync(b, 2); assert.deepEqual(readable(w, "written there"), []);
  await say(b, "off"); await sync(b, 3);
  assert.equal(await asked(b), false); assert.equal(await enc(w, made), 0); assert.equal((await index(w)).settings.encrypt, false);
  await sync(a, 2); assert.equal((await words(a, made)).body, "written there"); assert.equal(await asked(a), false);
});

test("the Notes password turned off: the device it was done on isn't asked, and yes on the other one sends its words readable", async (t) => {
  const { w, a, b } = await two(t); const id = await write(a, null, "open words"); await sync(a); await sync(b);
  await turnOff(a, ["notes pw"]); await sync(a, 3); assert.equal(await asked(a), false); assert.ok(!(await said(a)).includes(ASKED));
  const made = await write(b, null, "written there"); await sync(b, 3);
  assert.ok(await asked(b)); assert.deepEqual(readable(w, "written there"), []);
  await say(b, "off"); await sync(b, 4);
  assert.equal(await asked(b), false); assert.equal((await index(w)).vault ?? null, null); assert.ok(readable(w, "written there").length);
  await sync(a, 2); assert.equal((await words(a, made)).body, "written there"); assert.equal((await words(b, id)).body, "open words");
});

for (const own of [false, true]) test(`the server takes a folder's ${own ? "own password" : "encryption"} off: asked, and no puts it back`, async (t) => {
  const { w, a, b } = await two(t, false); const f = await folder(a, "Private"); 
  if (own) await lock(a, f, "own", ["folder pw"]); else await a.run((D, x) => D.S.saveFolder(D.S.notebook.folders.find((y) => y.id === x).name, x, { set: { encrypt: true } }), f);
  const id = await write(a, f, "secret one"); await sync(a, 3); await sync(b, 3); await unlock(b, ["notes pw", "folder pw"]); await sync(b);
  assert.ok(await enc(w, id)); assert.equal((await words(b, id)).body, "secret one");
  await putFolder(w, f, { set: {}, lock: null });
  await sync(b, 2); await edit(b, id, "secret two"); await write(b, f, "secret three"); await sync(b, 3);
  assert.ok(await asked(b)); assert.deepEqual(readable(w, "secret "), []);
  const shown = await say(b, "keep"); assert.match(shown.text, /“Private” isn't encrypted any more/); await sync(b, 3);
  const now = (await index(w)).folders.find((x) => x.id === f); assert.ok(own ? now.lock : now.set.encrypt);
  assert.deepEqual(readable(w, "secret "), []); assert.equal(await asked(b), false);
});

test("a folder deleted by the server: a change waiting in it doesn't go readable, and no makes the folder again", async (t) => {
  const { w, a, b } = await two(t, false); const f = await folder(a, "Private");
  await a.run((D, x) => D.S.saveFolder("Private", x, { set: { encrypt: true } }), f);
  const id = await write(a, f, "secret one"); await sync(a, 3); await sync(b, 3);
  await b.run((D) => { D.L.net.down = true; }); await edit(b, id, "secret two");
  assert.equal((await w.ask("POST", "/api/notebook/folder/delete", JSON.stringify({ id: f }))).status, 200);
  await b.run((D) => { D.L.net.down = false; }); await sync(b, 4);
  assert.ok(await asked(b)); assert.deepEqual(readable(w, "secret "), []);
  await say(b, "keep"); await sync(b, 4);
  assert.deepEqual(readable(w, "secret "), []); assert.equal((await words(b, id)).body, "secret two"); assert.equal(await asked(b), false);
  assert.equal(await enc(w, id), 1);
});

test("the server takes a note's own password off: asked, and what is written in it then doesn't go readable", async (t) => {
  const { w, a, b } = await two(t, false); const id = await write(a, null, "secret one"); await lock(a, id, "own", ["note pw 1"]); await sync(a, 3); await sync(b, 3); await unlock(b, ["notes pw", "note pw 1"]); await sync(b);
  assert.equal((await words(b, id)).body, "secret one");
  const real = w.ask;
  w.ask = async (m, u, ...rest) => {
    const res = await real(m, u, ...rest); if (!/notebook(\/read)?$/.test(u)) return res;
    const body = JSON.parse(res.body), n = body.notes?.find((x) => x.id === id); if (!n) return res;
    n.rev += 1; if (n.body) Object.assign(n, { set: { lock: "none" }, lock: null });
    return { ...res, body: Buffer.from(JSON.stringify(body)) };
  };
  await sync(b, 2); w.ask = real;
  assert.ok(await asked(b)); await edit(b, id, "secret two"); await sync(b, 3);
  assert.deepEqual(readable(w, "secret "), []); assert.equal((await words(b, id)).body, "secret two");
  await say(b, "keep"); await sync(b, 3); assert.deepEqual(readable(w, "secret "), []); assert.equal(await enc(w, id), 2); assert.equal(await asked(b), false);
  assert.equal((await words(b, id)).body, "secret two");
});

// ---- N-20 ----
test("the server swaps the encrypted text of two notes: noticed, and the words on this device stay", async (t) => {
  const { w, a, b } = await two(t); const one = await write(a, null, "first words"), two2 = await write(a, null, "second words"); await sync(a, 3); await sync(b, 3);
  const real = w.ask;
  w.ask = async (m, u, ...rest) => {
    const res = await real(m, u, ...rest); if (!/notebook(\/read)?$/.test(u)) return res;
    const body = JSON.parse(res.body); if (!body.notes) return res;
    const x = body.notes.find((n) => n.id === one), y = body.notes.find((n) => n.id === two2);
    for (const n of [x, y]) if (n) n.rev += 1;
    if (x?.body && y?.body) { assert.match(x.body, /^n2:/); [x.body, y.body] = [y.body, x.body]; }
    return { ...res, body: Buffer.from(JSON.stringify(body)) };
  };
  await sync(b, 2); w.ask = real;
  assert.equal((await words(b, one)).body, "first words"); assert.equal((await words(b, two2)).body, "second words");
  assert.ok((await said(b)).includes("The server sent the wrong text for a note"));
});
test("text encrypted before it was bound to its note still opens", async (t) => {
  const { a } = await two(t);
  assert.deepEqual(await a.run(async (D) => {
    const C = await import(new URL("src/core/crypto.js", `file://${process.cwd()}/`).href), k = D.V.vault.key;
    const bound = await C.sealText(k, "new", "one");
    return [await C.openText(k, await C.sealText(k, "old"), "one"), await C.openText(k, bound, "one"), await C.openText(k, bound, "two").catch(() => "shut")];
  }), ["old", "new", "shut"]);
});
