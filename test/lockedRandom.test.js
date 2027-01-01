// Several devices at once do anything a person can do with folders, locks and passwords, in any order, offline and back,
// each stopped at any moment; in the end every word written is there and opens with its password, on a new device, and
// nothing that's locked is readable on the server.
// LOCK_SEEDS: which runs ("1-40"; a few by default). NOTES_OLD_APP: a folder with the source of an earlier version, which
// one of the devices then runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./lib-devices.js";

const [from, to] = (process.env.LOCK_SEEDS ?? "1-6").split("-").map(Number), OLD = process.env.NOTES_OLD_APP;
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

for (let seed = from; seed <= (to || from); seed++) test(`anything, in any order (${seed})`, async (t) => {
  const r = random(seed), pick = (l) => l[Math.floor(r() * l.length)], w = world(t), log = [];
  const devices = [await w.device(), await w.device(), ...(OLD ? [await w.device({ root: OLD })] : [])];
  const pws = ["notes 0"], typed = new Map(); // a word typed → the device that kept it
  let no = 0;
  const known = () => [...pws].reverse();
  const say = (s) => { log.push(s); if (process.env.LOCK_LOG) console.log(s); };
  await devices[0].run((D, p) => D.withPasswords([p], () => D.Lk.setUpPassword(), false), pws[0]);
  await devices[0].run((D) => { const a = D.S.saveFolder("one"); D.S.saveFolder("two", undefined, { parent: a }); D.S.saveFolder("three"); return D.L.settle(50); });
  for (const d of devices) await d.run((D) => D.sync(2));
  const see = (d) => d.run((D) => ({ folders: D.S.notebook.folders.filter((f) => !f.gone).map((f) => f.id), notes: D.S.notebook.notes.filter((n) => !n.gone).map((n) => n.id), down: D.L.net.down }));
  for (let step = 0; step < 45; step++) {
    const k = Math.floor(r() * devices.length), d = devices[k], old = k === 2;
    if (d.stopped) { await d.restart(); say(`${k} starts again`); }
    const { folders, notes, down } = (await see(d)) ?? { folders: [], notes: [], down: true }, f = pick([null, ...folders]), g = pick([null, ...folders]), n = pick(notes);
    if (!old && r() < 0.2 && !down) { d.stopAt = { in: Math.floor(r() * 8), applied: r() < 0.5 }; }
    const op = pick(["write", "write", "edit", "edit", "edit", "move", "moveFolder", "newFolder", "rename", "lock", "lock", "lock", "encrypt", "delete", "deleteFolder", "restore", "offline", "relock", "unlock", "sync", "sync", "later", "password", "restart"]);
    const gaveUp = old && !["write", "edit", "rename", "offline", "relock", "unlock", "sync", "restart"].includes(op);
    if (gaveUp) continue;
    say(`${step}: ${k} ${op} ${JSON.stringify({ f, g, n, stop: d.stopAt })}`);
    const word = `word${seed}x${++no}y`, pw = `password ${no}`;
    let wrote = false;
    if (op === "write") wrote = await d.run(async (D, a) => { const id = D.S.newNote({ folder: a.f, type: "plain" }); D.S.editNote(id, { title: a.word.replace("word", "name"), body: a.word }); await D.L.settle(300); return true; }, { f, word });
    if (op === "edit" && n) wrote = await d.run(async (D, a) => { const x = D.S.noteById(a.n); if (!x || x.sealed || x.thin || D.S.isShut(x)) return false; D.S.editNote(a.n, { body: `${x.body}\n${a.word}` }); await D.L.settle(300); return true; }, { n, word });
    if (wrote) typed.set(word, k); else if (wrote === undefined) typed.set(word, -1);
    if (op === "move" && n) await d.run(async (D, a) => { if (a.ask) await D.withPasswords(a.pws, () => D.Lk.openLock(D.S.lockOf({ folder: a.f, set: {} }), "it")); D.S.editNote(a.n, { folder: a.f }, { touch: false }); await D.L.settle(300); }, { n, f, pws: known(), ask: r() < 0.6 });
    if (op === "moveFolder" && f) await d.run(async (D, a) => { if (a.ask) await D.unlockAll(a.pws); D.S.saveFolder(null, a.f, { parent: a.g }); await D.L.settle(100); }, { f, g, pws: known(), ask: r() < 0.5 });
    if (op === "newFolder") await d.run(async (D, a) => { D.S.saveFolder(a.word, undefined, { parent: a.f }); await D.L.settle(50); }, { f, word });
    if (op === "rename" && f) await d.run(async (D, a) => { D.S.saveFolder(a.word, a.f); await D.L.settle(50); }, { f, word });
    if (op === "lock" && (f || n)) { const value = pick(["own", "own", "app", "none", null]); if (value === "own") pws.push(pw);
      await d.run((D, a) => { const x = a.f ? D.S.notebook.folders.find((y) => y.id === a.f) : D.S.noteById(a.n); if (!x) return; return D.withPasswords(a.pws, () => D.Lk.setLock(x, a.f ? "folder" : "note", a.value)).then(() => D.L.settle(50)); }, { f, n, value, pws: known() }); }
    if (op === "encrypt" && f) await d.run(async (D, a) => { if (!(await D.withPasswords(a.pws, () => D.Lk.needKey())) || !D.S.notebook.folders.some((x) => x.id === a.f)) return; D.S.saveFolder(null, a.f, { set: { ...(D.S.notebook.folders.find((x) => x.id === a.f).set ?? {}), encrypt: a.on } }); D.S.relocked((x) => x.folder === a.f); await D.L.settle(50); }, { f, on: r() < 0.5, pws: known() });
    if (op === "delete" && n) await d.run(async (D, a) => { D.S.deleteNote(a); await D.L.settle(300); }, n);
    if (op === "deleteFolder" && f) await d.run(async (D, a) => { if (a.ask) await D.unlockAll(a.pws); D.S.deleteFolder(a.f); await D.L.settle(100); }, { f, pws: known(), ask: r() < 0.5 });
    if (op === "restore" && !down) await d.run(async (D, x) => { const l = await D.S.trashList().catch(() => null); if (!l) return; const all = [...l.notes.map((y) => ({ ...y, kind: "note" })), ...l.folders.map((y) => ({ ...y, kind: "folder" }))]; if (all.length) await D.S.restoreTrash(all[Math.floor(x * all.length)]).catch(() => {}); }, r());
    if (op === "offline") await d.run((D) => { D.L.net.down = !D.L.net.down; });
    if (op === "relock") await d.run((D) => { D.V.relockAll(); return D.L.settle(30); });
    if (op === "unlock") await d.run((D, p) => D.unlockAll(p), known());
    if (op === "sync") await d.run((D) => D.sync(2));
    if (op === "later") w.later(20 * 60_000);
    if (op === "password" && !down) { const next = `notes ${no}`; pws.push(next); await d.run((D, a) => D.S.notebook.vault && !D.S.notebook.vault.off ? D.withPasswords([...a.pws], () => D.Lk.changePassword()) : null, { pws: known() }); }
    if (op === "restart") await d.restart();
  }
  for (const d of devices) { d.stopAt = null; await d.stopping; if (d.stopped) await d.restart(); await d.run((D) => { D.L.net.down = false; }); }
  for (let k = 0; k < 4; k++) for (const d of devices) { await d.run((D) => D.sync(2)); await d.run((D, p) => D.unlockAll(p), known());
    // (and a note that says it waits for a password gets it)
    await d.run(async (D, p) => { for (const y of D.S.toasts.filter((z) => /waits for its password/.test(z.title))) await D.withPasswords(p, () => y.action.run()); }, known());
    await d.run((D) => D.sync(3)); }
  const waits = await Promise.all(devices.map((d) => d.run((D) => D.S.notebook.notes.filter((n) => n.dirty && !n.stuck).map((n) => ({ id: n.id, enc: n.enc, sealed: n.sealed, waits: n.waits, gone: n.gone, lock: D.S.lockOf(n).value, rec: !!D.S.lockOf(n).rec, rest: !!n.rest, cipher: !!n.cipher, body: n.body, gen: D.S.notebook.vault?.gen, prev: D.S.notebook.vault?.olds?.length ?? Object.keys(D.S.notebook.vault ?? {}), key: !!D.V.ownFor?.(D.S.lockOf(n)), vault: !!D.V.vault.key, said: D.S.notebook.syncError, toasts: D.S.toasts.map((y) => y.title) })))));
  const x = await w.device(); await x.run((D) => D.sync(3)); await x.run((D, p) => D.unlockAll(p), known());
  const got = await x.run(async (D, pws) => {
    // (an earlier version or a deleted note that kept a password nothing else has now: asked for where it is, as on the screen)
    const opened = async (get) => { let o = await get(); for (let k = 0; k < 4 && o.shut; k++) { await D.withPasswords(pws, () => D.Lk.openShut(o)); o = await get(); } return o; };
    const { S } = D, out = { text: "", shut: [], locked: [] };
    for (const n of S.liveNotes()) {
      if (n.sealed) out.shut.push(n.id); out.text += `${n.title}\n${n.body}\n`;
      if (S.encOf(n) || n.enc) out.locked.push({ id: n.id, want: S.encOf(n), words: n.body.split("\n").filter(Boolean) });
      for (const v of await S.versionList(n)) { const o = await opened(() => S.versionOf(n, v.at)); if (o.shut) out.shut.push(`${n.id} version ${v.enc} ${JSON.stringify({ rec: o.rec, at: v.at })}`); out.text += `${o.body ?? ""}\n`; }
    }
    for (const n of (await S.trashList()).notes) { const o = await opened(async () => { const y = await S.trashNote(n); return { ...y, rec: y.rec, shut: !!y.enc }; }); if (o.shut) out.shut.push(`deleted ${n.id} ${JSON.stringify({ enc: o.enc, rec: o.rec })}`); out.text += `${o.title}\n${o.body}\n`; }
    // (the versions of a deleted note are there again once it's back)
    for (const n of (await S.trashList()).notes) await S.restoreTrash({ ...n, kind: "note" });
    await D.sync(3);
    for (const n of S.liveNotes()) { if (n.sealed) await D.withPasswords(pws, () => D.Lk.openLock(S.lockToOpen(n), "a note")); if (n.sealed) out.shut.push(`restored ${n.id}`); out.text += `${n.title}\n${n.body}\n`; for (const v of await S.versionList(n)) { const o = await opened(() => S.versionOf(n, v.at)); if (o.shut) out.shut.push(`${n.id} version ${v.enc} (restored)`); out.text += `${o.body ?? ""}\n`; } }
    return out;
  }, known());
  const told = () => `\n${log.slice(-60).join("\n")}\nwaiting: ${JSON.stringify(waits)}`;
  assert.deepEqual(got.shut, [], "everything opens with its password" + told());
  // (what the earlier version typed is left out: it can lose words itself)
  const lost = [...typed].filter(([word, k]) => k >= 0 && k !== 2 && !got.text.includes(word)).map(([word]) => word);
  assert.deepEqual(lost, [], "no word is lost" + told());
  if (!OLD) {
    assert.deepEqual(waits.flat(), [], "everything is sent" + told());
    const files = new Map(w.files());
    const bare = got.locked.filter((n) => n.want).flatMap((n) => n.words.filter((word) => [...files].some(([f, s]) => f.includes(n.id) && s.includes(word))).map((word) => `${n.id} ${word}`));
    assert.deepEqual(bare, [], "nothing that's locked is readable on the server" + told());
  }
});
