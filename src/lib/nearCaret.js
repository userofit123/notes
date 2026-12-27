// (R: a long note was slow to take the cursor and to type in) The note's blocks out of sight are skipped by the browser
// (content-visibility, notes.css). The blocks around the cursor are never skipped: the browser places the cursor and
// what's typed by laying them out, and skipping them there could put letters out of order (seen with right-to-left
// lines). This marks the few top-level blocks around the cursor and the selection's other end (nb-near).
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const AROUND = 4;
export const NearCaret = Extension.create({
  name: "nearCaret",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey("nearCaret"),
      props: {
        decorations(state) {
          const { doc, selection } = state;
          if (doc.childCount < 40) return null; // a short note: nothing is skipped (notes.css), nothing to mark
          const want = new Set();
          for (const at of [selection.anchor, selection.head]) {
            const i = doc.resolve(Math.min(at, doc.content.size)).index(0);
            for (let k = Math.max(0, i - AROUND); k <= Math.min(doc.childCount - 1, i + AROUND); k++) want.add(k);
          }
          const deco = []; let pos = 0;
          for (let k = 0; k < doc.childCount; k++) { const n = doc.child(k); if (want.has(k)) deco.push(Decoration.node(pos, pos + n.nodeSize, { class: "nb-near" })); pos += n.nodeSize; if (k > Math.max(...want)) break; }
          return DecorationSet.create(doc, deco);
        },
      },
    })];
  },
});
