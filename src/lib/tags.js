// (R, Round B) Tags: #words in a note's text put it under a topic, as well as in its folder. A tag can hold tags
// (#work/projects), so a note can sit in two topics without a copy. A tag starts with a letter and holds letters,
// digits, _ and -, with / between levels; # at a line's start followed by a space is a heading, not a tag; a tag in
// code or inside a web address isn't one. Tags are matched without case, and shown as first written.
import { plainText } from "./notebook.js";

const TAG = /(^|[\s([{,;:!?"'“‘])#([\p{L}][\p{L}\p{N}_-]*(?:\/[\p{L}\p{N}_-]+)*)/gu;
const cache = new Map();
// a rich note's code (<pre>, <code>) and a Markdown note's code (``` and `…`) are left out
const noCode = (body) => String(body ?? "").replace(/<pre[\s\S]*?<\/pre>/gi, " ").replace(/<code[\s\S]*?<\/code>/gi, " ").replace(/```[\s\S]*?(```|$)/g, " ").replace(/`[^`\n]*`/g, " ");
// where a Markdown link leads: [words](here "title"), and [name]: here on a line of its own, with at most a title after it (not a footnote, [^1]: words)
const TARGET = /\]\(\s*(?:<[^<>\n]*>|[^)\s]*)(?=\s*\)|\s+["'(])|^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*(?:<[^<>\n]*>|\S+)(?=(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$)/gm;
// where tags are not read in a note as written: code, a web address, a link's target, and the marks of a rich note
const NOT_TEXT = new RegExp(`<pre[^]*?</pre>|<code[^]*?</code>|\`\`\`[^]*?(?:\`\`\`|(?![^]))|\`[^\`\\n]*\`|https?://[^\\s<]+|${TARGET.source}|</?[a-z][^<>]*>`, "gim");
// A tag, and the tags inside it, renamed in a note's words as written; to = null takes only the # off, so the words
// stay. What isn't a tag (above) is left as it is.
export function retag(body, tag, to) {
  const skip = [...String(body).matchAll(NOT_TEXT)].map((m) => [m.index, m.index + m[0].length]);
  const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // (where a tag can start, as above, and after a rich note's own marks)
  const re = new RegExp(`(^|[\\s([{,;:!?"'“‘>])#(${esc})(?![\\p{L}\\p{N}_-])`, "giu");
  return String(body).replace(re, (m, pre, name, at) => (skip.some(([a, z]) => at + pre.length >= a && at + pre.length < z) ? m : pre + (to === null ? name : "#" + to)));
}
export function tagsOf(body) {
  const key = String(body ?? "");
  if (cache.has(key)) return cache.get(key);
  const text = plainText(noCode(key).replace(TARGET, (m) => (m.startsWith("](") ? "](" : " "))).replace(/https?:\/\/\S+/g, " ");
  const seen = new Map();
  for (const m of text.matchAll(TAG)) { const t = m[2].replace(/\/+$/, ""); const k = t.toLowerCase(); if (!seen.has(k) && t.length <= 60) seen.set(k, t); }
  const out = [...seen.values()];
  if (cache.size > 6000) cache.clear(); // more than a notebook holds: with fewer, each change read every note again
  cache.set(key, out);
  return out;
}
// Where the tags are in one line of text (for marking them in the note): [{ from, to, tag }]; not in web addresses, nor where a link leads
export function tagRanges(text) {
  const t = String(text ?? ""), out = [];
  const urls = [...t.matchAll(/https?:\/\/\S+/g), ...t.matchAll(TARGET)].map((m) => [m.index, m.index + m[0].length]);
  for (const m of t.matchAll(TAG)) {
    const from = m.index + m[1].length, tag = m[2].replace(/\/+$/, "");
    if (tag.length > 60 || urls.some(([a, b]) => from >= a && from < b)) continue;
    out.push({ from, to: from + 1 + tag.length, tag });
  }
  return out;
}
// does a note with these tags sit under this tag (itself, or a tag inside it)?
export const under = (tags, tag) => { const t = tag.toLowerCase(); return tags.some((x) => { const k = x.toLowerCase(); return k === t || k.startsWith(t + "/"); }); };
// The tags as a tree, for the sidebar: [{ path, name, depth, count (notes under it), kids }], by name
export function tagTree(notes, tagsFor = (n) => tagsOf(n.body)) {
  const root = new Map(), shown = new Map();
  const node = (map, path, name, depth) => { const k = name.toLowerCase(); if (!map.has(k)) map.set(k, { path, name, depth, notes: new Set(), kids: new Map() }); return map.get(k); };
  for (const n of notes) {
    for (const t of tagsFor(n)) {
      const parts = t.split("/"); let map = root, path = "";
      parts.forEach((p, i) => {
        path = path ? `${path}/${p}` : p;
        const key = path.toLowerCase(); if (!shown.has(key)) shown.set(key, path);
        const x = node(map, shown.get(key), p, i); x.notes.add(n.id); map = x.kids;
      });
    }
  }
  const flat = (map) => [...map.values()].sort((a, z) => a.name.localeCompare(z.name, undefined, { sensitivity: "base" })).map((x) => ({ path: x.path, name: x.name, depth: x.depth, count: x.notes.size, kids: flat(x.kids) }));
  return flat(root);
}
