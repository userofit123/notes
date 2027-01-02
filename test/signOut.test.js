// Signing out takes the key to the encrypted notes off the device, and never loses what wasn't sent yet: notes, pictures and
// books wait there, the encrypted notes locked, and go out once the same person signs in and gives the Notes password.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, write, edit, folder, lock, sync, password, readable, net, words, keptReadable } from "./lib-devices.js";

const PW = "notes password";
// Sign out as Settings does. answer: to the question about what isn't sent. Gives what was asked, and what was kept then.
const signOut = (d, answer = true) => d.run(async (D, yes) => {
  let asked = null, reloads = 0;
  location.reload = () => { reloads++; };
  const going = D.Lk.leave("this computer");
  let over = false; going.finally(() => { over = true; });
  while (!over) { if (D.A.asking.open) { asked = `${D.A.asking.title} ${D.A.asking.text}`; D.A.answer(yes); } await D.L.settle(5); }
  await going;
  return { asked, reloads, keys: (await D.L.dumpDevice()).keys.map(([k]) => k) };
}, answer);
// (someone signed in: their notes have a database of their own)
const person = (w) => w.device({ state: { idb: {}, localStorage: { "notes:user": "me" }, keys: [] } });
// The page after it, with the clean start the sign-out asked for, then the same person signed in
async function signIn(d) {
  await d.restart();
  await d.run((D) => D.L.settle(100));
  await d.stop();
  d.state.localStorage["notes:user"] = "me";
  await d.start();
  await d.run((D) => D.L.settle(100));
}
const keys = (d) => d.run(async (D) => (await D.L.dumpDevice()).keys.map(([k]) => k));
const unlock = (d) => d.run((D, p) => D.withPasswords([p], () => D.Lk.needKey()), PW);

test("everything sent: the key goes, the notes with it, and the next sign-in asks for the Notes password", async (t) => {
  const w = world(t), a = await person(w);
  await password(a, PW);
  const id = await write(a, null, "secret words");
  await sync(a);
  assert.ok((await keys(a)).length, "the device remembered the key");
  const out = await signOut(a);
  assert.equal(out.asked, null, "nothing waits, so nothing is asked");
  assert.equal(out.reloads, 1);
  assert.deepEqual(out.keys, []);
  await signIn(a);
  await sync(a);
  assert.deepEqual(await keys(a), []);
  assert.equal((await words(a, id)).sealed, true, "shut until the password is given");
  assert.equal(await keptReadable(a, "secret words"), false);
  await unlock(a);
  assert.equal((await words(a, id)).body, "secret words");
});

test("not sent yet: it says so, keeps only that, locked, and sends it after the password is given", async (t) => {
  const w = world(t), a = await person(w);
  await password(a, PW);
  const sent = await write(a, null, "words the server has"), changed = await write(a, null, "before");
  await sync(a);
  await net(a, true);
  await edit(a, changed, "changed offline");
  const fresh = await write(a, null, "written offline");
  const no = await signOut(a, false);
  assert.match(no.asked, /^Sign out before everything is sent\? 2 notes haven't reached your server yet\. .*stays on this computer/);
  assert.equal(no.reloads, 0, "No: still signed in");
  assert.ok(no.keys.length, "and the key is still here");
  const out = await signOut(a);
  assert.deepEqual(out.keys, []);
  for (const s of ["changed offline", "written offline"]) assert.equal(await keptReadable(a, s), false, `"${s}" isn't readable on the device`);
  await signIn(a);
  assert.equal(await keptReadable(a, "words the server has"), false, "what the server has is gone from the device");
  await sync(a);
  assert.equal((await words(a, fresh)).sealed, true);
  await unlock(a);
  await sync(a, 4);
  const b = await w.device();
  await sync(b); await unlock(b); await sync(b);
  assert.equal((await words(b, changed)).body, "changed offline");
  assert.equal((await words(b, fresh)).body, "written offline");
  assert.equal((await words(b, sent)).body, "words the server has");
  for (const s of ["changed offline", "written offline", "words the server has"]) assert.deepEqual(readable(w, s), [], "never readable on the server");
});

test("a picture and a book the server hasn't got stay, though their notes were sent", async (t) => {
  const w = world(t), a = await person(w), real = w.ask;
  w.ask = async (m, u, ...r) => (m === "POST" && /notebook\/(book|picture)\?/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  const id = await a.run(async (D) => {
    const src = await D.S.addPicture(new Blob([D.PNG], { type: "image/png" })), id = D.S.newNote({ type: "plain" });
    D.S.editNote(id, { title: "With a picture", body: `![x](${src})` });
    const got = await D.S.addBook(new File(["<html><body>A book</body></html>"], "test.html", { type: "text/html" }));
    await D.L.settle(320);
    return { id, book: got.id, error: got.error ?? null };
  });
  await sync(a);
  const out = await signOut(a);
  assert.match(out.asked, /picture/);
  await signIn(a);
  const left = await a.run(async (D) => { const db = (await D.L.idbDump())["notes-notebook:here:me"]; return { pictures: db.pictures.length, books: db.books.length }; });
  assert.equal(left.pictures, 1);
  if (!id.error) assert.equal(left.books, 1);
  w.ask = real;
  await sync(a, 4);
  const b = await w.device();
  await sync(b);
  assert.ok(await b.run(async (D, id) => { const m = D.S.noteById(id); return !!(await D.S.pictureBlob(/note-image:([\w-]+)/.exec(m.body)[1])); }, id.id), "another device has the picture");
});

test("a lock taken off, and stopped half-way: what is still under it opens after signing out and in", async (t) => {
  const w = world(t), a = await person(w), real = w.ask;
  const f = await folder(a, "one");
  const id = await a.run(async (D, f) => { const src = await D.S.addPicture(new Blob([D.PNG], { type: "image/png" })), id = D.S.newNote({ folder: f, type: "plain" }); D.S.editNote(id, { title: "Locked", body: `![x](${src})` }); await D.L.settle(320); return id; }, f);
  await sync(a);
  await lock(a, f, "own", ["folder password"]);
  await sync(a, 4);
  w.ask = async (m, u, ...r) => (m === "POST" && /notebook\/picture\?/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  await lock(a, f, null, ["folder password"]);
  const out = await signOut(a);
  assert.ok(out.keys.every((k) => k.endsWith(":left")), "only the key of the lock that was taken off stays");
  await signIn(a);
  w.ask = real;
  await sync(a, 5);
  const b = await w.device();
  await sync(b);
  assert.ok(await b.run(async (D, id) => !!(await D.S.pictureBlob(/note-image:([\w-]+)/.exec(D.S.noteById(id).body)[1])), id));
});
