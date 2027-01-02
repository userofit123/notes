// Several devices at once do anything a person can do with folders, locks, passwords, pictures and books, in any order,
// offline and back, each stopped at any moment or updated, with a server that fails now and then; in the end every word,
// picture and book is there and opens with its password, on a new device, and nothing that's locked is readable on the
// server, or on a device that locked itself.
// LOCK_SEEDS: which runs ("1-40"; a few by default). NOTES_OLD_APP: a folder with the source of an earlier version, which
// one of the devices then runs. NOTES_OLD_SERVER: the same; the server then goes back to that version now and then, a device
// opens its books there, and the server is updated again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, beforeUpdate } from "./lib-devices.js";

const [from, to] = (process.env.LOCK_SEEDS ?? "1-6").split("-").map(Number), OLD = process.env.NOTES_OLD_APP, BACK = process.env.NOTES_OLD_SERVER;
const older = BACK && (await import(`file://${BACK}/server/notebook.js`)).createNotebook;
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

for (let seed = from; seed <= (to || from); seed++) test(`anything, in any order (${seed})`, async (t) => {
  const r = random(seed), faults = random(seed + 1e6), pick = (l) => l[Math.floor(r() * l.length)], w = world(t), log = [];
  // (one request in eight fails, and half of those were done all the same)
  const real = w.ask; let faulty = false, noBooks = false;
  w.ask = async (...a) => { if (noBooks && a[0] === "POST" && /notebook\/book\?/.test(a[1])) return { status: 503, headers: {}, body: Buffer.from("{}") }; if (!faulty || faults() >= 0.12) return real(...a); if (faults() < 0.5) await real(...a); return { status: 503, headers: {}, body: Buffer.from("{}") }; };
  const devices = [await w.device(), await w.device(), ...(OLD ? [await w.device({ root: OLD })] : [])];
  const pws = ["notes pw 0"], forgot = new Set(), typed = new Map(); // a word typed → the device that kept it
  let no = 0;
  const known = () => [...pws].reverse();
  const say = (s) => { log.push(s); if (process.env.LOCK_LOG) console.log(s); };
  await devices[0].run((D, p) => D.withPasswords([p], () => D.Lk.setUpPassword(), false), pws[0]);
  await devices[0].run((D) => { const a = D.S.saveFolder("one"); D.S.saveFolder("two", undefined, { parent: a }); D.S.saveFolder("three"); return D.L.settle(50); });
  // (every other run is mostly about files that several notes show: it starts with some, and does most with those notes)
  const sharing = seed % 2 === 0;
  if (sharing) await devices[0].run(async (D) => {
    const [a, b] = D.S.notebook.folders.map((f) => f.id), pic = async () => `![x](${await D.S.addPicture(new File([D.PNG], "dot.png", { type: "image/png" }))})`, p = await pic(), q = await pic();
    for (const [folder, body] of [[a, p], [a, `${p}\n${q}`], [null, `${q}\n${p}`], [b, q]]) D.S.editNote(D.S.newNote({ folder, type: "plain" }), { title: "a note", body });
    const k = await D.S.addBook(new File(["%PDF-1.4 a book"], "shared.pdf"), { folder: a, kind: "pdf" }); D.S.addNote({ title: "again", body: D.S.noteById(k.id).body, type: "book", folder: null });
    await D.L.settle(400); await D.sync(2); await D.L.settle(800);
  });
  for (const d of devices) await d.run((D) => D.sync(2));
  faulty = true;
  const see = (d) => d.run((D) => ({ folders: D.S.notebook.folders.filter((f) => !f.gone).map((f) => f.id), notes: D.S.notebook.notes.filter((n) => !n.gone).map((n) => n.id), filed: D.S.notebook.notes.filter((n) => !n.gone && (n.type === "book" || n.pics?.length || n.bks?.length || /note-image:/.test(n.body))).map((n) => n.id), down: D.L.net.down }));
  for (let step = 0; step < 45; step++) {
    const k = Math.floor(r() * devices.length), d = devices[k], old = k === 2;
    if (d.stopped) { await d.restart(); say(`${k} starts again`); }
    // (whether the person here says at once that encryption may be turned off, or leaves the question open for a while)
    await d.run((D, v) => { D.agrees = v; }, (seed * 7 + step * 3) % 5 < 2);
    const { folders, notes, filed, down } = (await see(d)) ?? { folders: [], notes: [], filed: [], down: true }, f = pick([null, ...folders]), g = pick([null, ...folders]), n = pick(sharing && filed.length ? filed : notes);
    if (!old && r() < 0.2 && !down) { d.stopAt = { in: Math.floor(r() * 8), applied: r() < 0.5 }; }
    const op = pick(sharing && r() < 0.75 ? ["move", "move", "lock", "lock", "lockNote", "lockNote", "lockNote", "delete", "forget", "restore", "samePicture", "samePicture", "dropPicture", "sameBook", "version", "sync", "sync", "swap", "offline", "encrypt", "unlock", "later", "bookWaits", "bareLock", "rollback"] : ["write", "write", "edit", "edit", "edit", "move", "moveFolder", "newFolder", "rename", "lock", "lock", "lock", "encrypt", "delete", "deleteFolder", "restore", "offline", "relock", "unlock", "sync", "sync", "later", "password", "restart", "turnOff", "setUp", "remember", "version", "undoDelete", "picture", "samePicture", "samePicture", "book", "sameBook", "dropPicture", "forget", "swap", "bookWaits", "bareLock", "rollback"]);
    const gaveUp = old && !["write", "edit", "rename", "offline", "relock", "unlock", "sync", "restart"].includes(op);
    if (gaveUp) continue;
    // (a change of lock sends much after it: stopped anywhere in that, too)
    if (!old && !down && ["lock", "lockNote", "move", "encrypt", "password", "turnOff"].includes(op) && r() < 0.35) d.stopAt = { in: Math.floor(r() * 30), applied: r() < 0.7 };
    say(`${step}: ${k} ${op} ${JSON.stringify({ f, g, n, stop: d.stopAt })}`);
    const word = `word${seed}x${++no}y`, pw = `password ${no}`;
    let wrote = false;
    if (op === "write") wrote = await d.run(async (D, a) => { const id = D.S.newNote({ folder: a.f, type: "plain" }); D.S.editNote(id, { title: a.word.replace("word", "name"), body: a.word }); await D.L.settle(300); return true; }, { f, word });
    if (op === "edit" && n) wrote = await d.run(async (D, a) => { const x = D.S.noteById(a.n); if (!x || x.sealed || x.thin || x.type === "book" || D.S.isShut(x)) return false; D.S.editNote(a.n, { body: `${x.body}\n${a.word}` }); await D.L.settle(300); return true; }, { n, word });
    if (wrote) typed.set(word, k); else if (wrote === undefined) typed.set(word, -1);
    if (op === "move" && n) await d.run(async (D, a) => { if (a.ask) await D.withPasswords(a.pws, () => D.Lk.openLock(D.S.lockOf({ folder: a.f, set: {} }), "it")); D.S.editNote(a.n, { folder: a.f }, { touch: false }); await D.L.settle(300); }, { n, f, pws: known(), ask: r() < 0.6 });
    if (op === "moveFolder" && f) await d.run(async (D, a) => { if (a.ask) await D.unlockAll(a.pws); D.S.saveFolder(null, a.f, { parent: a.g }); await D.L.settle(100); }, { f, g, pws: known(), ask: r() < 0.5 });
    if (op === "newFolder") await d.run(async (D, a) => { D.S.saveFolder(a.word, undefined, { parent: a.f }); await D.L.settle(50); }, { f, word });
    if (op === "rename" && f) await d.run(async (D, a) => { D.S.saveFolder(a.word, a.f); await D.L.settle(50); }, { f, word });
    if ((op === "lock" || op === "lockNote") && (f || n)) { const at = op === "lockNote" ? null : f; const value = pick(["own", "own", "app", "none", null]); if (value === "own") pws.push(pw);
      await d.run((D, a) => { const x = a.f ? D.S.notebook.folders.find((y) => y.id === a.f) : D.S.noteById(a.n); if (!x) return; return D.withPasswords(a.pws, () => D.Lk.setLock(x, a.f ? "folder" : "note", a.value)).then(() => D.L.settle(50)); }, { f: at, n, value, pws: known() }); }
    if (op === "encrypt" && f) await d.run(async (D, a) => { if (!(await D.withPasswords(a.pws, () => D.Lk.needKey())) || !D.S.notebook.folders.some((x) => x.id === a.f)) return; D.S.saveFolder(null, a.f, { set: { ...(D.S.notebook.folders.find((x) => x.id === a.f).set ?? {}), encrypt: a.on } }); D.S.relocked((x) => x.folder === a.f); await D.L.settle(50); }, { f, on: r() < 0.5, pws: known() });
    if (op === "delete" && n) await d.run(async (D, a) => { D.S.deleteNote(a); await D.L.settle(300); }, n);
    if (op === "deleteFolder" && f) await d.run(async (D, a) => { if (a.ask) await D.unlockAll(a.pws); D.S.deleteFolder(a.f); await D.L.settle(100); }, { f, pws: known(), ask: r() < 0.5 });
    if (op === "restore" && !down) await d.run(async (D, x) => { const l = await D.S.trashList().catch(() => null); if (!l) return; const all = [...l.notes.map((y) => ({ ...y, kind: "note" })), ...l.folders.map((y) => ({ ...y, kind: "folder" }))]; if (all.length) await D.S.restoreTrash(all[Math.floor(x * all.length)]).catch(() => {}); }, r());
    if (op === "offline") await d.run((D) => { D.L.net.down = !D.L.net.down; });
    if (op === "relock") await d.run((D) => { D.V.relockAll(); return D.L.settle(30); });
    if (op === "unlock") await d.run((D, p) => D.unlockAll(p), known());
    if (op === "sync") await d.run((D) => D.sync(2));
    if (op === "later") w.later(20 * 60_000);
    if (op === "password" && !down) { const next = `notes pw ${no}`; pws.push(next); await d.run((D, a) => D.S.notebook.vault && !D.S.notebook.off ? D.withPasswords([...a.pws], () => D.Lk.changePassword()) : null, { pws: known() }); }
    if (op === "restart") { await d.stop(); if (!old && r() < 0.3) { say("  (updated)"); d.state = beforeUpdate(d.state); } await d.restart(); }
    if (op === "turnOff" && !down && r() < 0.6) await d.run((D, p) => (D.S.notebook.vault ? D.withPasswords(p, () => D.Lk.turnOffPassword()) : null), known());
    if (op === "setUp" && !down) { const next = `notes pw ${no}`; pws.push(next); await d.run((D, p) => (D.S.notebook.vault ? null : D.withPasswords([p], () => D.Lk.setUpPassword())), next); }
    if (op === "remember") await d.run((D, on) => D.V.setRemember(on), r() < 0.5);
    if (op === "version" && n && !down) await d.run(async (D, n) => { const x = D.S.noteById(n); if (!x || x.sealed || x.thin) return; const l = await D.S.versionList(x).catch(() => []), v = l.length && (await D.S.versionOf(x, l[0].at).catch(() => null)); if (v && !v.shut) await D.S.restoreVersion(x, v); await D.L.settle(300); }, n);
    if (op === "undoDelete" && n) await d.run(async (D, a) => { const x = D.S.noteById(a.n); if (!x) return; const was = D.S.forUndo(x); D.S.deleteNote(a.n); await D.L.settle(150); if (a.lock) { D.V.relockAll(); await D.L.settle(30); } D.S.undelete(was); await D.L.settle(300); }, { n, lock: r() < 0.5 });
    if (op === "picture" || op === "samePicture") await d.run(async (D, a) => {
      const x = D.S.noteById(a.n); if (!x || x.sealed || x.thin || x.type === "book" || D.S.isShut(x)) return;
      const all = [...new Set(D.S.liveNotes().flatMap((y) => y.body.match(/!\[x\]\(note-image:[0-9a-f-]{36}\)/g) ?? []))], add = a.same ? all[Math.floor(a.x * all.length)] : `![x](${await D.S.addPicture(new File([D.PNG], "dot.png", { type: "image/png" }))})`;
      // (also in front of the ones it has, as a paste at the top)
      if (add && !x.sealed) D.S.editNote(a.n, { body: a.first ? `${add}\n${x.body}` : `${x.body}\n${add}` }); await D.L.settle(300); }, { n, same: op === "samePicture", x: r(), first: r() < 0.5 });
    // a picture goes from the words, and stays in the earlier version
    if (op === "dropPicture" && n) { w.later(20 * 60_000); await d.run(async (D, n) => { const x = D.S.noteById(n); if (!x || x.sealed || x.thin || x.type === "book" || D.S.isShut(x)) return; D.S.editNote(n, { body: x.body.replace(/\n?!\[x\]\([^)]*\)\n?/, "\n") }); await D.L.settle(300); }, n); }
    // the same book in a second note (a copy of its note, a backup put back)
    if (op === "sameBook") await d.run(async (D, a) => { const all = D.S.liveNotes().filter((y) => y.type === "book" && !y.sealed && !D.S.isShut(y)), y = all[Math.floor(a.x * all.length)]; if (!y) return; D.S.addNote({ title: a.word, body: y.body, type: "book", folder: a.f }); await D.L.settle(300); }, { f, word, x: r() });
    // deleted for good: what it shared stays for the others. (Only one that can be read whole here: its words aren't looked for)
    if (op === "forget" && !down) { const gone = await d.run(async (D, x) => {
      const l = (await D.S.trashList().catch(() => null))?.notes ?? [], y = l[Math.floor(x * l.length)]; if (!y) return "";
      const o = await D.S.trashNote(y).catch(() => null); if (!o || o.enc) return "";
      let text = `${o.title}\n${o.body}`;
      for (const v of await D.S.versionList(y).catch(() => [{}])) { const z = await D.S.versionOf(y, v.at).catch(() => null); if (!z || z.shut) return ""; text += z.body; }
      await D.S.forgetTrash({ ...y, kind: "note" }).catch(() => {}); return text;
    }, r()); for (const [word] of typed) if (gone === undefined || gone.includes(word)) forgot.add(word); }
    // a new device in the place of this one, with none of its files (not while something waits on it)
    if (op === "swap" && !down) { const clean = await d.run(async (D) => { await D.sync(3); const b = Object.values(await D.L.idbDump())[0]; return !D.S.notebook.notes.some((y) => y.dirty || y.redo) && !D.S.notebook.folders.some((y) => y.dirty) && ![...(b.pictures ?? []), ...(b.books ?? [])].some((y) => !y.sent) && D.S.notebook.state === "saved"; }); if (clean && !d.stopped) { await d.stop(); d.state = null; say("  (a new device)"); await d.restart(); } }
    // (the three below are things a few steps in any order hardly ever make: each is done as a whole, on both devices)
    const e = devices[1 - k], both = ["bookWaits", "bareLock", "rollback"].includes(op) && !down && !e.stopped && !(await see(e))?.down;
    if (both) d.stopAt = e.stopAt = null;
    const give = (x, l) => x.run(async (D, p) => { for (const y of D.S.toasts.filter((z) => /waits? for (its|their) password/.test(z.title) && z.action)) await D.withPasswords(p, () => y.action.run()); }, l);
    // a book that couldn't be sent yet, whose note is deleted on another device; opened again days later
    if (op === "bookWaits" && both) {
      noBooks = true;
      const id = await d.run(async (D, a) => { const b = await D.S.addBook(new File(["%PDF-1.4 a book"], `${a.word}.pdf`), { folder: a.f, kind: "pdf" }); await D.L.settle(300); await D.sync(2); return b.id; }, { f, word });
      await e.run(async (D, x) => { await D.sync(2); if (D.S.noteById(x)) D.S.deleteNote(x); await D.sync(2); }, id);
      await d.run((D) => D.sync(2)); await d.stop(); w.later(2 * 86_400_000); await d.restart(); await d.run((D) => D.L.settle(100)); noBooks = false;
    }
    // a password of its own taken off where no device has the files any more, stopped anywhere in what follows
    if (op === "bareLock" && both) {
      const clean = (x) => x.run(async (D) => { await D.sync(3); const b = Object.values(await D.L.idbDump())[0]; return !D.S.notebook.notes.some((y) => y.dirty || y.redo) && ![...D.L.kept.keys()].some((y) => y.startsWith("notes:owed:")) && !D.S.notebook.folders.some((y) => y.dirty) && ![...(b.pictures ?? []), ...(b.books ?? [])].some((y) => !y.sent) && D.S.notebook.state === "saved"; });
      pws.push(pw); const own = await d.run(async (D, a) => { const p = `![x](${await D.S.addPicture(new File([D.PNG], "dot.png", { type: "image/png" }))})`, q = D.S.saveFolder(a.word); D.S.editNote(D.S.newNote({ folder: q, type: "plain" }), { title: "a note", body: p }); await D.S.addBook(new File(["%PDF-1.4 a book"], "x.pdf"), { folder: q, kind: "pdf" }); await D.withPasswords(a.pws, () => D.Lk.setLock(D.S.notebook.folders.find((y) => y.id === q), "folder", "own")); await D.L.settle(400); await D.sync(3); await D.L.settle(400); return q; }, { word: `own ${no}`, pws: known() });
      if (await clean(d) && await clean(e)) {
        for (const x of [d, e]) { await x.stop(); x.state = null; await x.restart(); await x.run((D) => D.sync(2)); }
        say("  (two new devices)"); await d.run((D, p) => D.unlockAll(p), known()); d.stopAt = { in: Math.floor(r() * 16), applied: r() < 0.7 };
        await d.run((D, a) => { const x = D.S.notebook.folders.find((y) => y.id === a.q); return x && D.withPasswords(a.pws, () => D.Lk.setLock(x, "folder", "none")); }, { q: own, pws: known() }); await d.run((D) => D.sync(2)); await d.restart();
      }
    }
    // the server goes back to an older version, an encrypted book is opened there, and after the update it gets another lock
    if (op === "rollback" && both && older) {
      const id = await d.run(async (D, a) => { const b = await D.S.addBook(new File(["%PDF-1.4 a book"], `${a.word}.pdf`), { folder: null, kind: "pdf" }); await D.L.settle(200); await D.withPasswords(a.pws, () => D.Lk.setLock(D.S.noteById(b.id), "note", "app")); await D.sync(3); await D.L.settle(300); return b.id; }, { word, pws: known() });
      const ready = (x) => x.run((D) => !D.S.notebook.notes.some((y) => y.dirty || y.redo) && !D.S.notebook.folders.some((y) => y.dirty)); await e.run((D) => D.sync(3)); await e.run((D, p) => D.unlockAll(p), known()); await e.run((D) => D.sync(3));
      if (await ready(d) && await ready(e)) {
        w.server = older(w.data, { now: () => Date.now() + w.shift }); say("  (the server was an older one)");
        await e.run(async (D, x) => { await D.sync(1); const y = D.S.noteById(x); if (y && !y.sealed) await D.S.bookFile(y).catch(() => {}); await D.L.settle(200); }, id);
        w.restartServer(); await e.run((D) => D.sync(2)); await give(e, known());
        if (r() < 0.8) { pws.push(pw); await e.run(async (D, a) => { const y = D.S.noteById(a.id); if (!y) return; await D.withPasswords(a.pws, () => D.Lk.setLock(y, "note", "own")); await D.L.settle(200); await D.sync(3); }, { id, pws: known() }); }
      }
    }
    if (op === "book") await d.run(async (D, a) => { await D.S.addBook(new File(["%PDF-1.4 a book"], `${a.word}.pdf`), { folder: a.f, kind: "pdf" }); await D.L.settle(300); }, { f, word });
  }
  faulty = false;
  for (const d of devices) { d.stopAt = null; await d.stopping; if (d.stopped) await d.restart(); await d.run((D) => { D.L.net.down = false; D.agrees = true; }); }
  for (let k = 0; k < 4; k++) for (const d of devices) { await d.run((D) => D.sync(2)); await d.run((D, p) => D.unlockAll(p), known());
    // (and a pop-up that asks for something gets it: a password, or whether the Notes password was turned off)
    await d.run(async (D, p) => { for (const y of D.S.toasts.filter((z) => /waits? for (its|their) password|Notes password (was )?turned off|^Encryption was turned off/.test(z.title) && z.action)) await D.withPasswords(p, () => y.action.run()); }, known());
    await d.run((D) => D.sync(3)); }
  // (a book that couldn't be sent is tried again after half a minute)
  for (let k = 0; k < 90; k++) {
    const left = await Promise.all(devices.map((d) => d.run(async (D) => { const live = D.S.liveNotes().map((n) => n.body).join(); return Object.values(await D.L.idbDump())[0].books.some((b) => !b.sent && live.includes(b.id)); })));
    if (!left.slice(0, 2).some(Boolean)) break;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  for (const d of devices) await d.run((D) => D.sync(2));
  const waits = await Promise.all(devices.map((d) => d.run((D) => D.S.notebook.notes.filter((n) => n.dirty && !n.stuck).map((n) => ({ id: n.id, enc: n.enc, sealed: n.sealed, waits: n.waits, gone: n.gone, lock: D.S.lockOf(n).value, rec: !!D.S.lockOf(n).rec, rest: !!n.rest, cipher: !!n.cipher, body: n.body, gen: D.S.notebook.vault?.gen, prev: D.S.notebook.vault?.olds?.length ?? Object.keys(D.S.notebook.vault ?? {}), key: !!D.V.ownFor?.(D.S.lockOf(n)), vault: !!D.V.vault.key, unsure: D.S.notebook.unsure, said: D.S.notebook.syncError, toasts: D.S.toasts.map((y) => y.title) })))));
  const x = await w.device(); await x.run((D) => D.sync(3)); await x.run((D, p) => D.unlockAll(p), known());
  const got = await x.run(async (D, pws) => {
    // (an earlier version or a deleted note that kept a password nothing else has now: asked for where it is, as on the screen)
    const opened = async (get) => { let o = await get(); for (let k = 0; k < 4 && o.shut; k++) { await D.withPasswords(pws, () => D.Lk.openShut(o)); o = await get(); } return o; };
    const { S } = D, out = { text: "", open: "", shut: [], locked: [], files: [] };
    const files = async (n) => {
      for (const [, p] of n.body.matchAll(/note-image:([^)]*)/g)) if (!/^[0-9a-f-]{36}$/.test(p) || !(await S.pictureBlob(p).catch(() => null))?.size) out.files.push(`picture ${p} of ${n.id} (${n.what ?? "now"})`);
      if (n.type === "book" && !n.sealed) { const b = await S.bookFile(n, { keep: false }).then((y) => y?.slice(0, 5).text()).catch(String); if (b !== "%PDF-") out.files.push(`book ${n.id}: ${b}`); }
    };
    for (const n of S.liveNotes()) {
      if (n.sealed) out.shut.push(n.id); out.text += `${n.title}\n${n.body}\n`;
      await files(n); if (!S.encOf(n)) out.open += n.body;
      if (S.encOf(n) || n.enc) out.locked.push({ id: n.id, want: S.encOf(n), words: n.body.split("\n").filter(Boolean) });
      for (const v of await S.versionList(n)) { const o = await opened(() => S.versionOf(n, v.at)); if (o.shut) out.shut.push(`${n.id} version ${v.enc} ${JSON.stringify({ rec: o.rec, at: v.at })}`); else await files({ id: n.id, body: o.body ?? "", what: "version" }); out.text += `${o.body ?? ""}\n`; }
    }
    for (const n of (await S.trashList()).notes) { const o = await opened(async () => { const y = await S.trashNote(n); return { ...y, rec: y.rec, shut: !!y.enc }; }); if (o.shut) out.shut.push(`deleted ${n.id} ${JSON.stringify({ enc: o.enc, rec: o.rec })}`); else await files({ id: n.id, body: o.body ?? "", what: "deleted" }); out.text += `${o.title}\n${o.body}\n`; }
    // (the versions of a deleted note are there again once it's back)
    for (const n of (await S.trashList()).notes) await S.restoreTrash({ ...n, kind: "note" });
    await D.sync(3);
    for (const n of S.liveNotes()) { if (n.sealed) await D.withPasswords(pws, () => D.Lk.openLock(S.lockToOpen(n), "a note")); if (n.sealed) out.shut.push(`restored ${n.id}`); else await files({ ...n, what: "restored" }); if (!S.encOf(n) && !n.enc) out.open += n.body; out.text += `${n.title}\n${n.body}\n`; for (const v of await S.versionList(n)) { const o = await opened(() => S.versionOf(n, v.at)); if (o.shut) out.shut.push(`${n.id} version ${v.enc} (restored)`); out.text += `${o.body ?? ""}\n`; } }
    return out;
  }, known());
  // (a file can wait on its device for a password that wasn't typed there, and its note got another lock just now: it goes at
  // that device's next sync. Everything deleted is back by now, so all of it is looked at again)
  if (got.files.length) {
    console.log(`(${seed}: ${got.files.length} looked at again after one more sync)`);
    for (let k = 0; k < 2; k++) for (const d of devices) { await d.run((D) => D.sync(2)); await d.run((D, p) => D.unlockAll(p), known()); await d.run(async (D) => { await D.sync(2); await D.L.settle(300); }); }
    got.files = await x.run(async (D) => { const { S } = D, bad = []; await D.sync(2);
      const look = async (body, what) => { for (const [, p] of body.matchAll(/note-image:([^)]*)/g)) if (!/^[0-9a-f-]{36}$/.test(p) || !(await S.pictureBlob(p).catch(() => null))?.size) bad.push(`picture ${p} of ${what}`); };
      for (const n of S.liveNotes()) { if (n.sealed) continue; await look(n.body, n.id); if (n.type === "book") { const b = await S.bookFile(n, { keep: false }).then((y) => y?.slice(0, 5).text()).catch(String); if (b !== "%PDF-") bad.push(`book ${n.id}: ${b}`); } for (const v of await S.versionList(n)) { const o = await S.versionOf(n, v.at); if (!o.shut) await look(o.body ?? "", `${n.id} version`); } }
      return bad; });
  }
  const told = () => `\n${log.slice(-60).join("\n")}\nwaiting: ${JSON.stringify(waits)}`;
  assert.deepEqual(got.shut, [], "everything opens with its password" + told());
  assert.deepEqual(got.files, [], "every picture and book opens" + told());
  // what one password opens shows its pictures and book, also with no other given: two notes that share one have it each
  // under their own lock
  const keysOf = await x.run((D) => D.S.liveNotes().filter((n) => !n.sealed && n.enc < 2).map((n) => n.id)), only = await w.device();
  await only.run((D) => D.sync(2)); await only.run((D, p) => (D.S.notebook.vault && !D.V.vault.key ? D.withPasswords(p, () => D.Lk.needKey()) : null), known());
  const alone = await only.run(async (D, ids) => { const bad = []; for (const n of D.S.liveNotes()) { if (n.sealed || !ids.includes(n.id)) continue; for (const [, p] of n.body.matchAll(/note-image:([^)]*)/g)) if (!(await D.S.pictureBlob(p).catch(() => null))?.size) bad.push(`picture ${p} of ${n.id}`); if (n.type === "book" && (await D.S.bookFile(n, { keep: false }).then((y) => y?.slice(0, 5).text()).catch(String)) !== "%PDF-") bad.push(`book of ${n.id}`); } return bad; }, keysOf);
  assert.deepEqual(alone, [], "every picture and book opens with the password of its note alone" + told());
  // (what the earlier version typed is left out: it can lose words itself)
  const lost = [...typed].filter(([word, k]) => k >= 0 && k !== 2 && !got.text.includes(word) && !forgot.has(word)).map(([word]) => word);
  assert.deepEqual(lost, [], "no word is lost" + told());
  if (!OLD) {
    assert.deepEqual(waits.flat(), [], "everything is sent" + told());
    const files = new Map(w.files());
    const bare = got.locked.filter((n) => n.want).flatMap((n) => n.words.filter((word) => [...files].some(([f, s]) => f.includes(n.id) && s.includes(word))).map((word) => `${n.id} ${word}`));
    assert.deepEqual(bare, [], "nothing that's locked is readable on the server" + told());
    // once the deleted notes are gone for good, the rest still opens, and no file is left that nothing shows
    await x.run(async (D, pws) => { for (const n of D.S.liveNotes().slice(0, 3)) { D.S.deleteNote(n.id); } await D.L.settle(200); await D.sync(3); await D.S.forgetTrash("all"); await D.sync(2); }, known());
    for (let k = 0; k < 2; k++) { w.later(2 * 86_400_000); w.server.tidy(); }
    const last = await w.device(); await last.run((D) => D.sync(3)); await last.run((D, p) => D.unlockAll(p), known());
    const left = await last.run(async (D) => { const bad = [], used = new Set(); const look = async (body, what) => { for (const [, p] of body.matchAll(/note-image:([^)]*)/g)) { used.add(p); if (!(await D.S.pictureBlob(p).catch(() => null))?.size) bad.push(`${what} ${p}`); } };
      for (const n of D.S.liveNotes()) { if (n.type === "book" && !n.sealed) { used.add(n.body.match(/[0-9a-f-]{36}/)[0]); if ((await D.S.bookFile(n, { keep: false }).then((y) => y?.slice(0, 5).text()).catch(String)) !== "%PDF-") bad.push(`book of ${n.id}`); } await look(n.body, "note"); for (const v of await D.S.versionList(n)) { const o = await D.S.versionOf(n, v.at); if (!o.shut) await look(o.body ?? "", "version"); else used.add("?"); } } return { bad, used: [...used] }; });
    assert.deepEqual(left.bad, [], "what was shared with a note deleted for good still opens" + told());
    if (!left.used.includes("?")) assert.deepEqual(w.files().map(([f]) => f).filter((f) => /[/\\][pb][/\\]/.test(f) && !left.used.some((u) => f.includes(u))), [], "no file is left that nothing shows" + told());
    // (each device locks itself, and doesn't remember the Notes password)
    for (const [k, d] of devices.entries()) {
      const kept = await d.run(async (D) => { await D.sync(2); await D.V.setRemember(false); D.V.relockAll(); await D.L.settle(150); return JSON.stringify([await D.L.idbDump(), [...D.L.kept]]); });
      const left = got.locked.filter((n) => n.want).flatMap((n) => n.words.filter((word) => /^word/.test(word) && !got.open.includes(word) && kept.includes(word)));
      assert.deepEqual(left, [], `nothing that's locked is readable on device ${k}` + told());
    }
  }
});
