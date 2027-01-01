import { fold } from "./fold.js";
// Finding notes to link to and the notes that link here: plain lookups, no editor (noteLinks.js is the editor's part)
// The notes to offer for what's typed after [[: names that start with it first, then names that hold it, most
// recently edited first; never the note itself. Shut (locked) notes show by name only if their name is readable.
export function linkChoices(notes, query, self, nameOf, max = 8) {
  const q = fold(query).trim();
  const ok = notes.filter((n) => !n.gone && n.id !== self);
  const hit = (n) => { const t = fold(nameOf(n)); return !q ? 1 : t.startsWith(q) ? 2 : t.includes(q) ? 1 : 0; };
  return ok.map((n) => [hit(n), n]).filter(([h]) => h).sort((a, b) => b[0] - a[0] || (b[1].at ?? 0) - (a[1].at ?? 0)).slice(0, max).map(([, n]) => n);
}

// Which notes link to this one (Details: "Linked from"): any readable note whose words hold #note=<id>, in a rich
// note's link or a Markdown note's [words](#note=<id>).
export function linksTo(notes, id, isShut) {
  const mark = `#note=${id}`;
  return notes.filter((n) => !n.gone && n.id !== id && !isShut(n) && typeof n.body === "string" && n.body.includes(mark));
}

// In a Markdown note: the [[words before the caret, when the caret is inside an unfinished [[ … on its line.
export function mdLinkQuery(text, caret) {
  const line = text.slice(text.lastIndexOf("\n", caret - 1) + 1, caret);
  const m = /\[\[([^[\]\n]{0,60})$/.exec(line);
  return m ? { query: m[1], from: caret - m[0].length, to: caret } : null;
}
