// With nothing changed, nothing on the page is drawn again: the minute tick of the clock only changes the look when dark
// begins or ends, or another part of the day has its own wallpaper. (It used to fade the whole page every minute.)
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadStore, onServer, serverNote, settle } from "./lib-store.js";

mock.timers.enable({ apis: ["setInterval", "Date"], now: new Date(2026, 0, 5, 12, 0, 0) });
const store = await loadStore();
const { nextTick } = await import("vue");
let drawn = 0;
document.documentElement.style.setProperty = () => { drawn++; };
const { theme } = await import(new URL(`file://${path.resolve(import.meta.dirname, "..", "src/core/theme.js")}`).href);
// so many minutes go by, one tick at a time; gives how often the look was put on the page again
const minutes = async (n) => { drawn = 0; for (let i = 0; i < n; i++) { mock.timers.tick(60_000); await nextTick(); } return drawn; };
const set = async (to) => { Object.assign(theme, to); await nextTick(); };

test("dark mode on a schedule: the look is only put on again when dark begins", async () => {
  await set({ mode: "schedule", darkFrom: "20:00", darkTo: "07:00", byTime: false });
  assert.equal(await minutes(10), 0, "ten minutes at noon change nothing");
  assert.ok(await minutes(8 * 60) > 0, "dark has begun");
  assert.equal(document.documentElement.dataset.mode, "dark");
  assert.equal(await minutes(10), 0, "ten minutes in the evening change nothing");
});
test("a wallpaper for each part of the day: only put on again when another part begins", async () => {
  await set({ mode: "light", byTime: true });
  assert.equal(await minutes(10), 0);
  assert.ok(await minutes(3 * 60) > 0, "night has begun");
});
test("light, dark or like the device: the clock changes nothing, all day", async () => {
  for (const mode of ["light", "dark", "auto"]) { await set({ mode, byTime: false }); assert.equal(await minutes(24 * 60), 0, mode); }
});

// A change from another device goes into the open note (src/lib/quietChange.js), also where only the whole note will do.
const { getSchema } = await import("@tiptap/core");
const { default: StarterKit } = await import("@tiptap/starter-kit");
const { TableKit } = await import("@tiptap/extension-table");
const { EditorState, TextSelection } = await import("@tiptap/pm/state");
const { history, undo } = await import("@tiptap/pm/history");
const { quietChange } = await import("../src/lib/quietChange.js");
const schema = getSchema([StarterKit, TableKit]);
const p = (text, marks) => ({ type: "paragraph", content: text ? [{ type: "text", text, marks }] : undefined });
const table = (...c) => ({ type: "table", content: [{ type: "tableRow", content: [{ type: "tableHeader", content: c }] }] });
const docOf = (...content) => schema.nodeFromJSON({ type: "doc", content });
const where = (doc, text) => { let at = 0; doc.descendants((n, pos) => { if (n.isText && n.text.includes(text)) at = pos + n.text.indexOf(text); }); return at; };
const open = (doc, cursor) => EditorState.create({ doc, selection: TextSelection.create(doc, cursor), plugins: [history()] });

test("another device's change: only that part, the cursor stays on its words, and Undo leaves it alone", () => {
  const was = docOf(p("one"), p("two words"), p("three"));
  let st = open(was, where(was, "words"));
  st = st.apply(st.tr.insertText("my ")); // typed here
  const next = docOf(p("one, from elsewhere"), p("two my words"), p("three"));
  const tr = quietChange(st, next);
  assert.ok(tr.steps[0].from > 0, "not the whole note");
  st = st.apply(tr);
  assert.ok(st.doc.eq(next));
  assert.equal(st.selection.from, where(next, "words"));
  undo(st, (t) => { st = st.apply(t); });
  assert.equal(st.doc.textContent, "one, from elsewheretwo wordsthree");
});
// (the saved text never has the empty lines at the end that the open note has: under a list, a table, or just typed)
const taken = (was, next, cursor) => { const st = open(was, cursor), tr = quietChange(st, next); return { tr, st: st.apply(tr) }; };
const lines = (n, change = {}) => Array.from({ length: n }, (_, i) => p(change[i] ?? `Line ${i}.`));
test("a note ending in empty lines: still only that part, with the cursor, the empty lines and Undo kept", () => {
  for (const end of [[p("")], [p(""), p("")]]) {
    const was = docOf(...lines(20), ...end);
    let st = open(was, where(was, "Line 10.") + 8);
    st = st.apply(st.tr.insertText(" mine"));
    const tr = quietChange(st, docOf(...lines(20, { 1: "From elsewhere", 10: "Line 10. mine" })));
    assert.ok(tr.steps.length === 1 && tr.steps[0].to < where(was, "Line 2."), "only the second line");
    st = st.apply(tr);
    assert.ok(st.doc.eq(docOf(...lines(20, { 1: "From elsewhere", 10: "Line 10. mine" }), ...end)));
    assert.equal(st.selection.from, where(st.doc, "Line 10.") + 13);
    undo(st, (t) => { st = st.apply(t); });
    assert.ok(st.doc.textContent.includes("From elsewhere") && !st.doc.textContent.includes("mine"));
    assert.equal(quietChange(st, docOf(...lines(20, { 1: "From elsewhere" }))), null, "nothing but the empty lines differs");
  }
  const was = docOf(...lines(3), p("")), { st } = taken(was, docOf(...lines(3, { 0: "Changed" })), was.content.size - 1);
  assert.equal(st.selection.from, st.doc.content.size - 1, "a cursor in the empty line stays in it");
});
test("two changes far apart: what is between them, with the cursor, stays; also inside one checklist", () => {
  const was = docOf(...lines(30)), next = docOf(...lines(30, { 1: "One", 28: "Two" }), p("and a new line"));
  const { tr, st } = taken(was, next, where(was, "Line 15.") + 4);
  assert.ok(st.doc.eq(next));
  assert.equal(st.selection.from, where(next, "Line 15.") + 4);
  assert.ok(tr.steps.length > 1 && tr.steps.every((s) => s.to < where(was, "Line 2.") || s.from > where(was, "Line 27.")), "nothing between them");
  const list = (c) => docOf({ type: "bulletList", content: lines(9, c).map((x) => ({ type: "listItem", content: [x] })) }, p(""));
  const a = list({}), b = list({ 0: "First", 8: "Last" }), l = taken(a, b, where(a, "Line 4.") + 2);
  assert.ok(l.st.doc.eq(b));
  assert.equal(l.st.selection.from, where(b, "Line 4.") + 2);
  assert.ok(l.tr.steps.length > 1);
});
test("where a part doesn't fit by itself, the whole note is put in: theirs exactly, with a cursor that can be typed at", () => {
  const was = docOf(table(p("abc")));
  const next = docOf(table(p("abd")), p(""), p("more"));
  let st = open(was, where(was, "abc") + 1);
  const tr = quietChange(st, next);
  assert.deepEqual([tr.steps[0].from, tr.steps[0].to], [0, was.content.size], "the whole note");
  st = st.apply(tr);
  assert.ok(st.doc.eq(next));
  assert.ok(st.selection.$from.parent.isTextblock);
  assert.equal(undo(st), false, "nothing of theirs to undo");
  assert.ok(st.apply(st.tr.insertText("x")).doc.textContent.includes("x"));
  assert.equal(quietChange(st, next), null);
});

// A long note is written out a moment after the keys (NoteEditor): what still waits there is handed to the note before
// another device's change, or a lock, replaces its words. Here the editor is a stand-in that holds some words.
const held = new Map();
addEventListener("notes:hand-in", () => { for (const [id, body] of [...held]) { held.delete(id); store.editNote(id, { body }); } });
const elsewhere = async (id, body) => { const n = await serverNote(id); const r = await fetch("api/notebook/note", { method: "PUT", body: JSON.stringify({ note: { ...n, body, at: n.at + 1000 }, base: n.rev, from: "another device" }) }); assert.ok(r.ok); };
const written = async (body) => { await store.ensureNotebook(); const id = store.addNote({ title: "Long", body }); for (let i = 0; i < 40 && store.noteById(id).dirty; i++) { await store.syncNotebook(); await settle(20); } return id; };
const bodies = async () => Promise.all((await onServer()).notes.map(async (n) => (await serverNote(n.id)).body));
// synced until all of these are on the server (a round may already be under way), or 4 s have gone by
const reach = async (...want) => { let all; for (let i = 0; i < 40; i++) { await store.syncNotebook(); all = await bodies(); if (want.every((w) => all.includes(w))) return; await settle(100); } assert.fail(JSON.stringify(all)); };
test("words still waiting in the editor are kept when another device's change comes in", async () => {
  const id = await written("as it was");
  await elsewhere(id, "theirs");
  held.set(id, "as it was, typed here");
  await reach("theirs", "as it was, typed here");
});
test("and when the two meet while this device's own earlier change is being sent", async () => {
  const id = await written("before");
  await elsewhere(id, "theirs too");
  store.editNote(id, { body: "before, sent" });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => { const r = await real(url, o); if (String(url).includes("notebook/note") && r.status === 409 && !held.size) { held.set(id, "before, sent, and typed"); globalThis.fetch = real; } return r; };
  await reach("theirs too", "before, sent, and typed").finally(() => { globalThis.fetch = real; });
});
test("and when the note was deleted on the other device", async () => {
  const id = await written("gone soon");
  await fetch("api/notebook/delete", { method: "POST", body: JSON.stringify({ id, base: (await serverNote(id)).rev, from: "another device" }) });
  held.set(id, "gone soon, but typed in here");
  await reach("gone soon, but typed in here");
});
test("and when the note is left: a long text just pasted in a new note isn't an empty note", async () => {
  const id = store.newNote();
  held.set(id, "pasted");
  store.dropEmpty(id);
  assert.equal(store.noteById(id)?.body, "pasted");
});
test("and when Notes locks at once: the last words are locked with the note, here and on the server", async () => {
  const V = await import(new URL(`file://${path.resolve(import.meta.dirname, "..", "src/core/vault.js")}`).href);
  const { lock, key } = await V.makeOwnLock("its own password");
  const id = await written("secret");
  V.vault.own = new Map([[id, key]]);
  Object.assign(store.noteById(id), { lock, set: { lock: "own" } });
  store.relocked((n) => n.id === id);
  await store.syncNotebook(); await settle(300);
  assert.equal((await serverNote(id)).enc, 2, "locked on the server");
  held.set(id, "secret, last words");
  V.relockAll();
  await store.syncNotebook(); await settle(300);
  assert.equal(JSON.parse(await V.openWith(key, (await serverNote(id)).body, id)).b, "secret, last words");
});
