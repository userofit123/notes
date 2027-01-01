// With nothing changed, nothing on the page is drawn again: the minute tick of the clock only changes the look when dark
// begins or ends, or another part of the day has its own wallpaper. (It used to fade the whole page every minute.)
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadStore } from "./lib-store.js";

mock.timers.enable({ apis: ["setInterval", "Date"], now: new Date(2026, 0, 5, 12, 0, 0) });
await loadStore();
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
test("where a part doesn't fit by itself, the whole note is put in: theirs exactly, with a cursor that can be typed at", () => {
  const was = docOf(table(p("ab", [{ type: "bold" }])), p(""));
  const next = docOf(table(p("bab")));
  let st = open(was, where(was, "ab") + 1);
  const tr = quietChange(st, next);
  assert.equal(tr.steps[0].to, was.content.size, "the whole note");
  st = st.apply(tr);
  assert.ok(st.doc.eq(next));
  assert.ok(st.selection.$from.parent.isTextblock);
  assert.equal(undo(st), false, "nothing of theirs to undo");
  assert.ok(st.apply(st.tr.insertText("x")).doc.textContent.includes("x"));
  assert.equal(quietChange(st, next), null);
});
