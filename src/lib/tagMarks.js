// (review, Round B) #tags in a rich note (and a Markdown note's preview) read as tags: marked, and a tap opens the tag's
// notes (NoteEditor.vue: handleClick). Not inside code. lib/tags.js finds them.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { tagRanges } from "./tags.js";

export const tagKey = new PluginKey("tagMarks");
function marks(doc) {
  const list = [];
  doc.descendants((node, pos, parent) => {
    if (node.type.spec.code) return false;
    if (!node.isText || !node.text.includes("#") || parent?.type.spec.code || node.marks?.some((m) => m.type.spec.code || m.type.name === "link")) return;
    for (const r of tagRanges(node.text)) list.push(Decoration.inline(pos + r.from, pos + r.to, { class: "nb-tagmark", "data-tag": r.tag }));
  });
  return DecorationSet.create(doc, list);
}
export const TagMarks = Extension.create({
  name: "tagMarks",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: tagKey,
      state: { init: (_, state) => marks(state.doc), apply: (tr, old) => (tr.docChanged ? marks(tr.doc) : old) },
      props: { decorations(state) { return tagKey.getState(state); } },
    })];
  },
});
