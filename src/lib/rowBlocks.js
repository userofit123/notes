// A long list's rows in blocks of about 25, each drawn and laid out on its own (NoteBlock.vue), so a step of scrolling,
// a sync or a key typed costs the same with 5,000 notes as with 100. Where a block starts depends on the notes
// themselves, not on counting from the top: a note that comes, goes or moves changes the blocks around it and no others.
const LEAST = 12, MOST = 40;
const starts = (id) => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return (h & 15) === 0; };
const same = (a, b) => a.length === b.length && a.every((r, i) => r.n === b[i].n && r.ver === b[i].ver && r.pinSec === b[i].pinSec);

// rows: [{ key, head } | { key, n, ver, pinSec }] in order; was: the blocks of the last time, kept as they are where
// nothing in them changed, so they aren't drawn again.
// Returns [{ key, at, head } | { key, at, rows }], at: how many rows come before it.
export function rowBlocks(rows, was = []) {
  const old = new Map(was.map((b) => [b.key, b])), out = [];
  let open = null;
  rows.forEach((r, at) => {
    if (r.head) { out.push({ key: r.key, at, head: r.head }); open = null; return; }
    if (!open || open.rows.length >= MOST || (open.rows.length >= LEAST && starts(r.key))) out.push(open = { key: r.key, at, rows: [] });
    open.rows.push(r);
  });
  return out.map((b) => { const o = b.rows && old.get(b.key); return o?.rows && same(o.rows, b.rows) ? { ...b, rows: o.rows } : b; });
}
