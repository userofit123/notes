// (R) Right-to-left text: every paragraph, heading, list item, checklist item, quote and table cell takes its own
// direction from its own words (dir="auto"), so a note can mix languages line by line. A block can be set by hand to
// right-to-left or left-to-right (the formatting bar, the "/" menu, Ctrl+Shift+X); "Auto" goes back to its words.
// The choice is kept in the note (dir="rtl" / dir="ltr" on the block).
import { Extension } from "@tiptap/core";

export const DIR_TYPES = ["paragraph", "heading", "listItem", "taskItem", "blockquote", "tableCell", "tableHeader"];
export const TextDirection = Extension.create({
  name: "textDirection",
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
        for (let i = $f.depth; i > 0; i--) { const n = $f.node(i); if (DIR_TYPES.includes(n.type.name) && !["listItem", "taskItem"].includes(n.type.name)) { d = n.attrs.dir; if (!d) { const el = view.nodeDOM($f.before(i)); d = el && getComputedStyle(el).direction === "rtl" ? "auto-rtl" : "auto-ltr"; } break; } }
        const next = d === "rtl" ? "ltr" : d === "ltr" ? null : d === "auto-rtl" ? "ltr" : "rtl";
        return commands.setTextDirection(next);
      },
    };
  },
  addKeyboardShortcuts() { return { "Mod-Shift-x": () => this.editor.commands.cycleTextDirection() }; },
});

// What direction the cursor's block has, for the bar's button: "rtl", "ltr" (set by hand) or "auto"
export function directionAt(editor) {
  if (!editor) return "auto";
  const $f = editor.state.selection.$from;
  for (let i = $f.depth; i > 0; i--) { const n = $f.node(i); if (DIR_TYPES.includes(n.type.name) && !["listItem", "taskItem"].includes(n.type.name)) return n.attrs.dir ?? "auto"; }
  return "auto";
}
