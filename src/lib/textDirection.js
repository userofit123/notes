// (R) Right-to-left text: every paragraph, heading, list item, checklist item, quote and table cell takes its own
// direction from its own words (dir="auto"), so a note can mix languages line by line. A block can be set by hand to
// right-to-left or left-to-right (the formatting bar, the "/" menu, Ctrl+Shift+X); "Auto" goes back to its words.
// The choice is kept in the note (dir="rtl" / dir="ltr" on the block).
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

// the direction a piece of text starts in: its first letter (right-to-left scripts: Hebrew, Arabic, Syriac, Thaana, N'Ko…)
const LETTER = /\p{L}/u, RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
export function textDir(text) { const m = LETTER.exec(text ?? ""); return m ? (RTL.test(m[0]) ? "rtl" : "ltr") : null; }
// a block's direction: set by hand, or from its first letters; a container (a list item, a quote, a list, a table) goes
// by its first block that has letters
function blockDir(node) {
  if (node.isTextblock) return node.attrs.dir === "rtl" || node.attrs.dir === "ltr" ? node.attrs.dir : textDir(node.textContent);
  let d = null; node.forEach((c) => { if (!d) d = blockDir(c); }); return d;
}
const CONTAINERS = new Set(["listItem", "taskItem", "blockquote", "bulletList", "orderedList", "taskList", "table"]);
const AUTO = new Set(["listItem", "taskItem", "tableCell", "tableHeader"]);
// (audit L-2 / E-2 / L-24) HTML's dir="auto" skips what has its own dir, so a list item, whose words are all in its own
// paragraph, came out left-to-right: the bullet, number or box sat on the far side from Hebrew words, a Hebrew table's
// first column on the left. Each container takes the direction of its first words; an empty line takes the one before
// it, so the caret on a new last line of a Hebrew note starts on the right
// one node and what's inside it, from pos; last: the direction of the last line with letters before it. Gives the new last
function walk(node, pos, last, decos, inRtl = false) {
  const t = node.type.name;
  // (review 6) only what wouldn't already read its way gets a decoration, a class (nb-dir-rtl / nb-dir-ltr): a container
  // reading right to left, one reading left to right inside a right-to-left one, and an empty line after right-to-left
  // words. Lines are drawn with dir="auto" (or the direction set by hand), which takes their first letters. (A decoration
  // on every line of a long note made each key slower; and a class, not a dir: a dir a decoration puts on an element is
  // taken off with it, not put back to the element's own.)
  const mark = (want, always = false) => { if (want && (always || want !== (inRtl ? "rtl" : "ltr"))) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: "nb-dir-" + want })); };
  // a list item and a table cell are drawn with dir="auto", which looks only at text of their own (none: their lines
  // have their own dir) and so reads left to right: one in a right-to-left place always gets its class
  if (AUTO.has(t)) {
    const hand = node.attrs?.dir === "rtl" || node.attrs?.dir === "ltr" ? node.attrs.dir : null, own = hand ?? blockDir(node) ?? (inRtl ? "rtl" : null);
    if (!hand) mark(own, own === "rtl");
    node.forEach((c, off) => { last = walk(c, pos + 1 + off, last, decos, own === "rtl"); });
    return last;
  }
  if (CONTAINERS.has(t)) {
    const hand = node.attrs?.dir === "rtl" || node.attrs?.dir === "ltr" ? node.attrs.dir : null, own = hand ?? blockDir(node);
    if (!hand) mark(own);
    const inner = own ? own === "rtl" : inRtl;
    node.forEach((c, off) => { last = walk(c, pos + 1 + off, last, decos, inner); });
    return last;
  }
  if (node.isTextblock) {
    const d = blockDir(node);
    if (d) last = d;
    else if (!node.textContent && last) mark(last);
    return last;
  }
  node.forEach((c, off) => { last = walk(c, pos + 1 + off, last, decos, inRtl); });
  return last;
}
function dirDecos(doc) {
  const decos = []; let last = null;
  doc.forEach((c, off) => { last = walk(c, off, last, decos); });
  return DecorationSet.create(doc, decos);
}
// the last direction a top-level block leaves (its last line with letters), or null
function lastOf(node) { let d = null; node.descendants((n) => { if (n.isTextblock) { const x = blockDir(n); if (x) d = x; return false; } return true; }); return node.isTextblock ? blockDir(node) : d; }
// (review 6) on a change, only the top-level blocks it touched are worked out again (and the empty lines after them, which
// take their direction): every block of a long note on each key had made typing slower
export function dirUpdate(tr, set) {
  if (!tr.docChanged) return set;
  const doc = tr.doc, n = doc.childCount; if (!n) return DecorationSet.empty;
  let lo = Infinity, hi = -Infinity;
  tr.mapping.maps.forEach((m, i) => m.forEach((_s, _e, from, to) => {
    const rest = tr.mapping.slice(i + 1); const a = rest.map(from, -1), z = rest.map(to, 1);
    lo = Math.min(lo, a); hi = Math.max(hi, z);
  }));
  if (lo === Infinity) return set.map(tr.mapping, doc);
  const idx = (p) => doc.resolve(Math.max(0, Math.min(p, doc.content.size))).index(0);
  let i0 = Math.max(0, idx(lo) - 1), i1 = Math.min(n - 1, idx(hi));
  // the lines after it that take their direction from it, up to and with the first one that has letters of its own
  while (i1 + 1 < n && blockDir(doc.child(i1 + 1)) == null) i1++;
  if (i1 + 1 < n) i1++;
  let start = 0; for (let i = 0; i < i0; i++) start += doc.child(i).nodeSize;
  let last = null; for (let i = i0 - 1; i >= 0 && last == null; i--) last = lastOf(doc.child(i));
  const decos = []; let pos = start;
  for (let i = i0; i <= i1; i++) { const c = doc.child(i); last = walk(c, pos, last, decos); pos += c.nodeSize; }
  const mapped = set.map(tr.mapping, doc);
  return mapped.remove(mapped.find(start, pos).filter((d) => d.from >= start && d.to <= pos)).add(doc, decos);
}
export { dirDecos };
const dirKey = new PluginKey("noteDirection");

export const DIR_TYPES = ["paragraph", "heading", "listItem", "taskItem", "blockquote", "tableCell", "tableHeader"];
export const TextDirection = Extension.create({
  name: "noteDirection",
  addGlobalAttributes() {
    return [{
      types: DIR_TYPES,
      attributes: {
        dir: {
          default: null,
          parseHTML: (el) => { const d = el.getAttribute("dir"); return d === "rtl" || d === "ltr" ? d : null; },
          renderHTML: (a) => ({ dir: a.dir === "rtl" || a.dir === "ltr" ? a.dir : "auto" }),
          keepOnSplit: true,
        },
      },
    }];
  },
  addCommands() {
    return {
      // the blocks under the cursor or selection: "rtl", "ltr" or null (Auto)
      setTextDirection: (dir) => ({ tr, state, dispatch }) => {
        const { from, to } = state.selection; let did = false;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!DIR_TYPES.includes(node.type.name) || node.type.name === "listItem" || node.type.name === "taskItem") return true;
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, dir }); did = true; return false;
        });
        if (did && dispatch) dispatch(tr);
        return did;
      },
      // Auto → right-to-left → left-to-right → Auto, starting from what the block shows now
      cycleTextDirection: () => ({ state, commands, view }) => {
        const $f = state.selection.$from; let d = null;
        for (let i = $f.depth; i > 0; i--) { const n = $f.node(i); if (DIR_TYPES.includes(n.type.name) && !["listItem", "taskItem"].includes(n.type.name)) { d = n.attrs.dir; if (!d) { const el = /** @type {any} */ (view.nodeDOM($f.before(i))); d = el && getComputedStyle(el).direction === "rtl" ? "auto-rtl" : "auto-ltr"; } break; } }
        const next = d === "rtl" ? "ltr" : d === "ltr" ? null : d === "auto-rtl" ? "ltr" : "rtl";
        return commands.setTextDirection(next);
      },
    };
  },
  addKeyboardShortcuts() { return { "Mod-Shift-x": () => this.editor.commands.cycleTextDirection() }; },
  addProseMirrorPlugins() {
    return [new Plugin({
      key: dirKey,
      state: { init: (_, { doc }) => dirDecos(doc), apply: (tr, set) => dirUpdate(tr, set) },
      props: { decorations: (state) => dirKey.getState(state) },
    })];
  },
});

// What direction the cursor's block has, for the bar's button: "rtl", "ltr" (set by hand) or "auto"
export function directionAt(editor) {
  if (!editor) return "auto";
  const $f = editor.state.selection.$from;
  for (let i = $f.depth; i > 0; i--) { const n = $f.node(i); if (DIR_TYPES.includes(n.type.name) && !["listItem", "taskItem"].includes(n.type.name)) return n.attrs.dir ?? "auto"; }
  return "auto";
}
