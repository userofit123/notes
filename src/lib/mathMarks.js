// (R, Round B) $…$ and $$…$$ drawn as formulas when a note is read (View mode, a Markdown note's preview): the words
// stay in the note, hidden behind the drawing; writing shows them again. Not inside code. lib/drawn.js draws them.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { drawMath, mathNow, mathIn } from "./drawn.js";

export const mathKey = new PluginKey("mathMarks");
const shown = new Map(); // tex|block → html (drawn once)
function widget(tex, block) {
  const k = (block ? "B" : "I") + tex;
  return () => {
    const el = document.createElement(block ? "div" : "span");
    el.className = block ? "nb-math nb-math-b" : "nb-math";
    el.setAttribute("role", "img"); el.setAttribute("aria-label", tex);
    el.contentEditable = "false";
    const put = (r) => { el.classList.remove("wait"); if (r.html) { el.innerHTML = r.html; shown.set(k, r); } else { el.textContent = block ? `$$${tex}$$` : `$${tex}$`; el.classList.add("bad"); el.title = r.error ?? ""; } };
    const now = shown.get(k) ?? mathNow(tex, block);
    if (now) put(now); else { el.textContent = tex; el.classList.add("wait"); drawMath(tex, block).then(put); }
    return el;
  };
}
export const MathMarks = Extension.create({
  name: "mathMarks",
  addProseMirrorPlugins() {
    const ed = this.editor;
    return [new Plugin({
      key: mathKey,
      props: {
        decorations(state) {
          if (ed.isEditable) return null;
          const list = [];
          state.doc.descendants((node, pos, parent) => {
            if (node.type.spec.code || node.marks?.some((m) => m.type.spec.code)) return false;
            if (!node.isText || !node.text.includes("$")) return;
            if (parent?.type.spec.code) return;
            for (const m of mathIn(node.text)) {
              list.push(Decoration.widget(pos + m.from, widget(m.tex, m.block), { side: -1, key: (m.block ? "B" : "I") + m.tex }));
              list.push(Decoration.inline(pos + m.from, pos + m.to, { class: "nb-math-src" }));
            }
          });
          return list.length ? DecorationSet.create(state.doc, list) : null;
        },
      },
    })];
  },
});
