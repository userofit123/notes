// Folders inside folders, any number of levels up to MAX_DEPTH (R: "allow more subfolders"). Works on a list of
// { id, parent, gone } (the app's folders) and is used by the server too (server/notebook.js), so both agree.
export const MAX_DEPTH = 8; // a top folder is level 1; eight levels deep holds an Obsidian vault and most folder trees

const index = (folders) => { const m = new Map(); for (const f of folders) if (f && !f.gone) m.set(f.id, f); return m; };
// The folders above one, nearest first (a loop in bad data stops it).
export function ancestors(folders, id, m = index(folders)) {
  const out = [], seen = new Set([id]);
  let p = m.get(id)?.parent;
  while (p && m.has(p) && !seen.has(p)) { out.push(p); seen.add(p); p = m.get(p).parent; }
  return out;
}
// How deep a folder is: 1 for a top folder.
export const levelOf = (folders, id, m = index(folders)) => (m.has(id) ? ancestors(folders, id, m).length + 1 : 0);
// Every folder below one.
export function descendants(folders, id, m = index(folders)) {
  const kids = new Map();
  for (const f of m.values()) if (f.parent && m.has(f.parent)) (kids.get(f.parent) ?? kids.set(f.parent, []).get(f.parent)).push(f.id);
  const out = new Set(), todo = [...(kids.get(id) ?? [])];
  while (todo.length) { const x = todo.pop(); if (out.has(x) || x === id) continue; out.add(x); todo.push(...(kids.get(x) ?? [])); }
  return out;
}
// How many levels a folder holds below itself (0: no folders in it).
export function heightOf(folders, id, m = index(folders)) {
  let h = 0;
  for (const d of descendants(folders, id, m)) h = Math.max(h, ancestors(folders, d, m).indexOf(id) + 1);
  return h;
}
// May the folder `id` (new: not in the list yet) go inside `parent`? Not into itself or a folder below it, and its
// deepest folder stays within MAX_DEPTH.
export function canNest(folders, id, parent) {
  if (!parent) return true;
  const m = index(folders);
  if (!m.has(parent) || parent === id) return false;
  if (m.has(id) && descendants(folders, id, m).has(parent)) return false;
  return levelOf(folders, parent, m) + 1 + (m.has(id) ? heightOf(folders, id, m) : 0) <= MAX_DEPTH;
}
// May a new folder go inside this one?
export const roomInside = (folders, id) => !id || levelOf(folders, id) < MAX_DEPTH;
