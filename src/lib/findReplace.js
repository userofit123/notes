// (R) Find and replace inside a rich note: every match marked, the current one stronger; next and previous move to it
// and bring it into sight; Replace changes the current one, Replace all every one (one Undo step). The search looks
// inside each paragraph (or heading, list item, cell) as one text, so a match across bold and plain words is found.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const findKey = new PluginKey("find");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// every match in the document: [{ from, to }]
export function matchesIn(doc, query, { caseSensitive = false } = {}) {
  const out = [];
  if (!query) return out;
  const re = new RegExp(esc(query), caseSensitive ? "g" : "gi");
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // the block's text, and where each character of it is in the document
    let text = "";
    const at = [];
    node.forEach((child, offset) => {
      if (child.isText) { for (let i = 0; i < child.text.length; i++) at.push(pos + 1 + offset + i); text += child.text; }
      else { at.push(-1); text += "\ufffc"; } // a picture or a line break: no match runs through it
    });
    for (const m of text.matchAll(re)) {
      if (!m[0].length) continue;
      const a = at[m.index], z = at[m.index + m[0].length - 1];
      if (a < 0 || z < 0 || m[0].includes("\ufffc")) continue;
      out.push({ from: a, to: z + 1 });
    }
    return false;
  });
  return out;
}

export const FindReplace = Extension.create({
  name: "findReplace",
  addStorage() { return { query: "", caseSensitive: false, matches: [], current: 0 }; },
  addCommands() {
    const set = (tr, meta) => tr.setMeta(findKey, meta);
    return {
      setFind: (query, opts = {}) => ({ tr, dispatch }) => { if (dispatch) dispatch(set(tr, { query, caseSensitive: !!opts.caseSensitive })); return true; },
      findStep: (dir = 1) => ({ state, tr, dispatch, view }) => {
        const st = findKey.getState(state);
        if (!st?.matches.length) return false;
        const current = (st.current + dir + st.matches.length) % st.matches.length;
        const m = st.matches[current];
        if (dispatch) { dispatch(set(tr.setSelection(TextSelection.create(tr.doc, m.from, m.to)).scrollIntoView(), { current })); requestAnimationFrame(() => view.dom.querySelector(".nb-find-on")?.scrollIntoView({ block: "center", behavior: "smooth" })); }
        return true;
      },
      replaceCurrent: (text) => ({ state, tr, dispatch }) => {
        const st = findKey.getState(state);
        const m = st?.matches[st.current];
        if (!m) return false;
        // (audit E-4) the next match is the one after the new words: with "cat" → "cats", the "cat" inside "cats" isn't it
        if (dispatch) dispatch(tr.insertText(text, m.from, m.to).setMeta(findKey, { after: m.from + text.length }));
        return true;
      },
      replaceAll: (text) => ({ state, tr, dispatch }) => {
        const st = findKey.getState(state);
        if (!st?.matches.length) return false;
        if (dispatch) { for (const m of [...st.matches].reverse()) tr.insertText(text, m.from, m.to); dispatch(tr); }
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    const ext = this;
    const make = (doc, query, caseSensitive, current) => {
      const matches = matchesIn(doc, query, { caseSensitive });
      const cur = Math.min(current, Math.max(0, matches.length - 1));
      const deco = DecorationSet.create(doc, matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === cur ? "nb-find nb-find-on" : "nb-find" })));
      Object.assign(ext.storage, { query, caseSensitive, matches, current: cur });
      return { query, caseSensitive, matches, current: cur, deco };
    };
    return [new Plugin({
      key: findKey,
      state: {
        init: (_, { doc }) => make(doc, "", false, 0),
        apply(tr, old) {
          const meta = tr.getMeta(findKey);
          if (meta && "query" in meta) {
            // the first match at or after where the cursor is
            const ms = matchesIn(tr.doc, meta.query, meta);
            const from = tr.selection.from, i = ms.findIndex((m) => m.to > from);
            return make(tr.doc, meta.query, meta.caseSensitive, i < 0 ? 0 : i);
          }
          if (meta && "after" in meta) { const ms = matchesIn(tr.doc, old.query, { caseSensitive: old.caseSensitive }); const i = ms.findIndex((m) => m.from >= meta.after); return make(tr.doc, old.query, old.caseSensitive, i < 0 ? 0 : i); }
          if (meta && "current" in meta) return make(tr.doc, old.query, old.caseSensitive, meta.current);
          if (tr.docChanged && old.query) return make(tr.doc, old.query, old.caseSensitive, old.current);
          return old;
        },
      },
      props: { decorations: (state) => findKey.getState(state)?.deco },
    })];
  },
});
