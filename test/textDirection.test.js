// (review 6) the right-to-left decorations worked out only where a change is give the same result as working out the
// whole note again, over many random edits (Hebrew, English and empty lines; lists; headings)
import test from "node:test";
import assert from "node:assert/strict";
import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { dirUpdate, dirDecos } from "../src/lib/textDirection.js";

const dir = { dir: { default: null } };
const schema = new Schema({ nodes: {
  doc: { content: "block+" }, text: { group: "inline" },
  paragraph: { group: "block", content: "inline*", attrs: dir }, heading: { group: "block", content: "inline*", attrs: dir },
  bulletList: { group: "block", content: "listItem+" }, listItem: { content: "paragraph block*", attrs: dir },
  blockquote: { group: "block", content: "block+", attrs: dir },
} });
let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const WORDS = ["مرحبا", "hello", "", "عالم", "note", "123", " "];
const para = () => { const w = WORDS[rnd(WORDS.length)]; return schema.node(rnd(5) ? "paragraph" : "heading", { dir: rnd(9) ? null : ["rtl", "ltr"][rnd(2)] }, w ? [schema.text(w)] : []); };
const block = () => { const k = rnd(6); if (k === 0) return schema.node("bulletList", null, Array.from({ length: 1 + rnd(3) }, () => schema.node("listItem", null, [schema.node("paragraph", null, rnd(3) ? [schema.text(WORDS[rnd(2)] || "a")] : [])]))); if (k === 1) return schema.node("blockquote", null, [para(), para()]); return para(); };
const shown = (set, doc) => JSON.stringify(set.find(0, doc.content.size).map((d) => [d.from, d.to, d.type.attrs.dir]).sort((a, b) => a[0] - b[0] || a[1] - b[1]));
test("right-to-left: worked out where a change is, the same as worked out again from the start", () => {
  for (let run = 0; run < 40; run++) {
    let state = EditorState.create({ schema, doc: schema.node("doc", null, Array.from({ length: 3 + rnd(12) }, block)) });
    let set = dirDecos(state.doc);
    for (let k = 0; k < 30; k++) {
      const size = state.doc.content.size, tr = state.tr, a = 1 + rnd(Math.max(1, size - 1));
      try {
        const kind = rnd(5);
        if (kind === 0) tr.insertText(WORDS[rnd(WORDS.length)] || "ا", a);
        else if (kind === 1) { const z = Math.min(size, a + rnd(6)); tr.delete(a, z); }
        else if (kind === 2) tr.split(a);
        else if (kind === 3) tr.insert(rnd(2) ? 0 : size, block());
        else tr.setSelection(TextSelection.create(tr.doc, Math.min(a, tr.doc.content.size))).insertText("x");
      } catch { continue; }
      if (!tr.docChanged) continue;
      set = dirUpdate(tr, set); state = state.apply(tr);
      assert.equal(shown(set, state.doc), shown(dirDecos(state.doc), state.doc), `run ${run}, edit ${k}`);
    }
  }
});
