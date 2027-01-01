// A note changed from outside (another device) goes into the open editor: only the parts that differ are put in, so the
// rest stays drawn as it is and the cursor and the selection stay on their words. Not a step of Undo: Undo takes back
// what was written here, never the other device's change. Gives the transaction, or null when nothing differs.
import { Fragment } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

// The empty lines at the end aren't part of a note's text (NoteEditor's tidyHtml), so a saved note never has them while
// the open one often does: theirs is taken as ending in the same ones as here.
const blank = (n) => n.type.name === "paragraph" && n.content.content.every((x) => x.type.name === "hardBreak" || (x.isText && !x.marks.length && !/[^\s]|\u00a0/.test(x.text)));
const words = (doc) => { let n = doc.childCount; while (n && blank(doc.child(n - 1))) n--; return n; };
function endingAs(was, next) {
  const mine = was.content.content, theirs = next.content.content, n = words(next);
  return n ? next.copy(Fragment.from([...theirs.slice(0, n), ...mine.slice(words(was))])) : next;
}
// Where two runs of blocks differ, in order: { from, to } here, { start, end } there. Changes far apart are parts of their
// own, also inside one list or table.
const FAR = 40; // how many blocks ahead it looks for where the two are alike again; further on, the rest is one part
function parts(a, b, p = 0, q = 0, out = []) {
  const A = a.content, B = b.content;
  let i = 0, j = 0;
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && A[i].eq(B[j])) { p += A[i++].nodeSize; q += B[j++].nodeSize; continue; }
    let x = A.length - i, y = B.length - j;
    look: for (let d = 1; d <= FAR; d++) for (let k = Math.max(0, d - (B.length - j)); k <= d && i + k < A.length; k++) if (j + d - k < B.length && A[i + k].eq(B[j + d - k])) { x = k; y = d - k; break look; }
    if (x === 1 && y === 1 && A[i].sameMarkup(B[j]) && !A[i].isTextblock && !A[i].isLeaf) parts(A[i].content, B[j].content, p + 1, q + 1, out);
    else out.push(part(Fragment.from(A.slice(i, i + x)), Fragment.from(B.slice(j, j + y)), p, q));
    for (; x; x--) p += A[i++].nodeSize;
    for (; y; y--) q += B[j++].nodeSize;
  }
  return out;
}
// the one part of a that differs from b (they start at p and q)
function part(a, b, p = 0, q = 0) {
  const at = a.findDiffStart(b);
  let { a: to, b: end } = a.findDiffEnd(b);
  const over = at - Math.min(to, end); // (the same letters on both sides of the change: the two ends may cross)
  if (over > 0) { to += over; end += over; }
  return { from: p + at, to: p + to, start: q + at, end: q + end };
}

export function quietChange(state, saved) {
  const was = state.doc, next = endingAs(was, saved);
  if (was.eq(next)) return null;
  let tr = null, list;
  for (list of [parts(was.content, next.content), [part(was.content, next.content)]]) {
    try { tr = state.tr; for (const h of [...list].reverse()) tr.replace(h.from, h.to, next.slice(h.start, h.end)); } catch { tr = null; }
    if (tr?.doc.eq(next)) break;
    tr = null;
  }
  // (a part that doesn't fit by itself, as in some tables and lists: the whole note, so it's always exactly theirs)
  const whole = !tr;
  tr ??= state.tr.replaceWith(0, was.content.size, next.content);
  // (a cursor inside what was put in, or any cursor when the whole note was: the same words, or about where it was)
  const { anchor, head } = state.selection;
  if (whole || list.some((h) => Math.max(anchor, head) > h.from && Math.min(anchor, head) < h.to)) {
    const at = (x) => { let to = x; for (const h of list) if (x > h.from) to = x >= h.to ? x + h.end - h.to : Math.min(h.start + x - h.from, h.end); return tr.doc.resolve(Math.max(0, Math.min(to, tr.doc.content.size))); };
    tr.setSelection(TextSelection.between(at(anchor), at(head)));
  }
  return tr.setMeta("preventUpdate", true).setMeta("addToHistory", false);
}
