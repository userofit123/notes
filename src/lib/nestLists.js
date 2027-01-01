// Items in a row as lists in lists. open(item) and close() a list, start(item) and end() an item, body(item) its words
export function nestLists(items, { open, close, start, end, body }) {
  let out = "";
  const at = []; // (the open lists, each with an item open in it)
  const same = (a, b) => a.of === b.of && a.list === b.list;
  const shut = (to) => { while (at.length > to) { out += end() + close(at.pop()); } };
  for (const it of items) {
    if (it.cont && at.length === it.depth + 1) { out += body(it); continue; }
    shut(it.depth + 1);
    if (at.length === it.depth + 1) { if (same(at[it.depth], it)) out += end() + start(it, false); else shut(it.depth); }
    while (at.length < it.depth + 1) { const here = at.length === it.depth; out += open(it) + start(it, here); at.push(here ? it : { ...it, of: null }); }
    out += body(it);
  }
  shut(0);
  return out;
}
