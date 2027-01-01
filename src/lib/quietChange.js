// A note changed from outside (another device) goes into the open editor: only the part that differs is put in, so the
// rest stays drawn as it is and the cursor and the selection stay on their words. Not a step of Undo: Undo takes back
// what was written here, never the other device's change. Gives the transaction, or null when nothing differs.
import { TextSelection } from "@tiptap/pm/state";

export function quietChange(state, next) {
  const was = state.doc;
  let a = was.content.findDiffStart(next.content);
  if (a === null) return null;
  let { a: to, b: end } = was.content.findDiffEnd(next.content);
  const over = a - Math.min(to, end); // (the same letters on both sides of the change: the two ends may cross)
  if (over > 0) { to += over; end += over; }
  let tr = null, whole = false;
  try { tr = state.tr.replace(a, to, next.slice(a, end)); } catch {}
  // (a part that doesn't fit by itself, as in some tables and lists: the whole note, so it's always exactly theirs)
  if (!tr?.doc.eq(next)) { tr = state.tr.replaceWith(0, was.content.size, next.content); whole = true; }
  // (a cursor inside what was put in, or any cursor when the whole note was: the same words, or about where it was)
  const { anchor, head } = state.selection;
  if (whole || (Math.max(anchor, head) > a && Math.min(anchor, head) < to)) {
    const at = (x) => tr.doc.resolve(Math.max(0, Math.min(x < a ? x : x >= to ? x + end - to : Math.min(x, end), tr.doc.content.size)));
    tr.setSelection(TextSelection.between(at(anchor), at(head)));
  }
  return tr.setMeta("preventUpdate", true).setMeta("addToHistory", false);
}
