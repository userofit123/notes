// (R) Find and replace inside a rich note: every match marked, the current one stronger; next and previous move to it
// and bring it into sight; Replace changes the current one, Replace all every one (one Undo step). The search looks
// inside each paragraph (or heading, list item, cell) as one text, so a match across bold and plain words is found.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { finder } from "./fold.js";

export const findKey = new PluginKey("find");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// every match in the document: [{ from, to }]. Found as the search finds (lib/fold.js). exact: only words written the
// very same way, which is what Replace changes.
export function matchesIn(doc, query, { caseSensitive = false, exact = false } = {}) {
  const out = [];
  if (!query) return out;
  const re = new RegExp(esc(query), caseSensitive ? "g" : "gi");
  const places = (text) => (exact ? [...text.matchAll(re)].map((m) => [m.index, m.index + m[0].length]) : finder(text, { caseSensitive })(query));
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // the block's text, and where each character of it is in the document
    let text = "";
    const at = [];
    node.forEach((child, offset) => {
      if (child.isText) { for (let i = 0; i < child.text.length; i++) at.push(pos + 1 + offset + i); text += child.text; }
      else { at.push(-1); text += "\ufffc"; } // a picture or a line break: no match runs through it
    });
    for (const [i, j] of places(text)) {
      const a = at[i], z = at[j - 1];
      if (a < 0 || z < 0 || text.slice(i, j).includes("\ufffc")) continue;
      out.push({ from: a, to: z + 1 });
    }
    return false;
  });
  return out;
}

export const FindReplace = Extension.create({
  name: "findReplace",
  addStorage() { return { query: "", caseSensitive: false, exact: false, matches: [], current: 0 }; },
  addCommands() {
    const set = (tr, meta) => tr.setMeta(findKey, meta);
    return {
      setFind: (query, opts = {}) => ({ tr, dispatch }) => { if (dispatch) dispatch(set(tr, { query, caseSensitive: !!opts.caseSensitive, exact: !!opts.exact })); return true; },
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
    const make = (doc, query, { caseSensitive, exact }, current) => {
      const matches = matchesIn(doc, query, { caseSensitive, exact });
      const cur = Math.min(current, Math.max(0, matches.length - 1));
      const deco = DecorationSet.create(doc, matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === cur ? "nb-find nb-find-on" : "nb-find" })));
      Object.assign(ext.storage, { query, caseSensitive, exact, matches, current: cur });
      return { query, caseSensitive, exact, matches, current: cur, deco };
    };
    return [new Plugin({
      key: findKey,
      state: {
        init: (_, { doc }) => make(doc, "", { caseSensitive: false, exact: false }, 0),
        apply(tr, old) {
          const meta = tr.getMeta(findKey);
          if (meta && "query" in meta) {
            // the first match at or after where the cursor is
            const ms = matchesIn(tr.doc, meta.query, meta);
            const from = tr.selection.from, i = ms.findIndex((m) => m.to > from);
            return make(tr.doc, meta.query, meta, i < 0 ? 0 : i);
          }
          if (meta && "after" in meta) { const ms = matchesIn(tr.doc, old.query, old); const i = ms.findIndex((m) => m.from >= meta.after); return make(tr.doc, old.query, old, i < 0 ? 0 : i); }
          if (meta && "current" in meta) return make(tr.doc, old.query, old, meta.current);
          if (tr.docChanged && old.query) return make(tr.doc, old.query, old, old.current);
          return old;
        },
      },
      props: { decorations: (state) => findKey.getState(state)?.deco },
    })];
  },
});
