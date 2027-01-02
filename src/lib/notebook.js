// Small rules of the Notes app, shared by its store, its editor and the tests.
import { finder, fold } from "./fold.js";

// A picture in a note is written as ![name](note-image:<id>): the note's text stays small, the picture is kept beside it.
export const PICTURE = "note-image:";
const PICTURE_RE = /note-image:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g;
export const pictureIds = (md) => [...new Set([...String(md ?? "").matchAll(PICTURE_RE)].map((m) => m[1]))];
export const pictureId = (src) => pictureIds(src)[0] ?? null;

// Addresses a note may point to. Anything else ("javascript:", "data:") is no link and no picture.
// Spaces and control characters go first: browsers ignore them, so "java\nscript:" would otherwise pass for harmless.
const clean = (s) => String(s ?? "").replace(/[\p{C}\p{Z}\s]/gu, "");
// (#note=<id>: a link to another note, as [[links]] from Obsidian become: src/core/importFolder.js)
export const NOTE_LINK = /^#note=[0-9a-f-]{36}$/i;
// (never Capacitor's own pass-through address on the Android app's origin, https://localhost/_capacitor_…: it loads
// whatever page it names as the app itself, GHSA-rvm3-566m-v7fv, security audit H-2)
const appTrap = (s) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/+_capacitor/i.test(s);
export const safeLink = (href) => ((/^(https?:\/\/|mailto:|tel:)/i.test(clean(href)) && !appTrap(clean(href))) || NOTE_LINK.test(clean(href)) ? String(href).trim() : null);
export const safePicture = (src) => (new RegExp(`^${PICTURE}[0-9a-f-]{36}$`).test(clean(src)) || (/^https?:\/\//i.test(clean(src)) && !appTrap(clean(src))) ? String(src).trim() : null);
// What someone types in the link box: "example.com" means https://example.com, "a@b.com" an email address.
export function typedLink(v) {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(clean(s))) return safeLink(s);
  return safeLink(/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(s) ? "mailto:" + s : "https://" + s);
}

// A rich note's HTML as plain words: each block on a line of its own, tags gone, the usual entities read.
const htmlText = (h) => String(h).replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>/gi, "\n")
  .replace(/<\/(p|h[1-6]|li|blockquote|pre|tr|div)>/gi, "\n").replace(/<\/t[dh]>/gi, " ").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const looksHtml = (s) => /^\s*<(p|h[1-6]|ul|ol|blockquote|pre|table|hr|div|img)\b/i.test(s);
// Markdown (or a rich note's HTML) as plain words, for a note's line in the list and for search.
export function plainText(md) {
  if (looksHtml(String(md ?? ""))) return htmlText(md);
  return String(md ?? "")
    .replace(/^\s*(```|~~~).*$/gm, "").replace(/^note-book:\S*$/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+|>\s?)+/gm, "").replace(/^\s*(?:[-*_]\s*){3,}$/gm, "")
    .replace(/(\*\*|__|~~|`)/g, "").replace(/(^|[^\w*])[*_](\S(?:.*?\S)?)[*_](?![\w*])/g, "$1$2")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1");
}
const firstLines = (md) => plainText(md).split("\n").map((l) => l.trim()).filter(Boolean);
// (its lines kept apart: "This week · Finish the report", not "This week Finish the report")
const snips = new Map();
export const snippet = (n) => {
  const b = String(n.body ?? "").slice(0, 2000);
  let s = snips.get(b);
  if (s === undefined) { s = firstLines(b).slice(0, 3).reduce((t, l) => (t ? t + (/[.!?:;,]$/.test(t) ? " " : " · ") + l : l), "").slice(0, 160); if (snips.size > 6000) snips.clear(); snips.set(b, s); }
  return s;
};
// A note without a name goes by its first line.
// (a Markdown heading's marks aren't part of the name: "# Guide" goes by "Guide")
// (R8) Which way a line of text reads: right to left when its first letter is from a right-to-left script, else left
// to right. A row of the list takes it from the note's name, so its name, words and date all line up the same way.
const RTL_FIRST = /^[^\p{L}]*[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u;
// (outline review) the search drop-down: the words around the first match in a note's text, and a text split into
// pieces with the words searched for marked ([{ t, m }])
const wordsOf = (raw) => String(raw ?? "").trim().split(/\s+/).filter((w) => w.length > 1);
// (the drop-down is drawn again on every key: each note's text is read for searching once)
const read = new Map();
export function hitText(n, raw) {
  const body = String(n.body ?? "").slice(0, 20000);
  let r = read.get(body);
  if (!r) { const text = plainText(body).replace(/\s+/g, " ").trim(); r = { text, find: finder(text) }; if (read.size > 200) read.clear(); read.set(body, r); }
  const { text, find } = r, at = Math.min(...wordsOf(raw).map((w) => find(w)[0]?.[0] ?? Infinity));
  if (!Number.isFinite(at)) return null;
  // from the start of the word found, so the line reads that word's way and the word is always in sight
  const from = text.lastIndexOf(" ", at) + 1; const s = text.slice(from, from + 110);
  return (from ? "…" : "") + s + (from + 110 < text.length ? "…" : "");
}
export function markWords(text, raw) {
  const s = String(text ?? ""), find = finder(s), out = [];
  let done = 0;
  for (const [a, z] of wordsOf(raw).slice(0, 6).flatMap(find).sort((x, y) => x[0] - y[0])) {
    if (a < done) continue;
    if (a > done) out.push({ t: s.slice(done, a), m: false });
    out.push({ t: s.slice(a, z), m: true });
    done = z;
  }
  if (done < s.length || !out.length) out.push({ t: s.slice(done), m: false });
  return out;
}
export const textDir = (s) => (RTL_FIRST.test(String(s ?? "")) ? "rtl" : "ltr");
export const nameOf = (n) => n.title?.trim().replace(/^#{1,6}\s+/, "") || firstLines(String(n.body ?? "").slice(0, 2000))[0]?.slice(0, 80) || "New note";

// Pinned first, then the last edited.
export const byEdited = (a, b) => (+!!b.pinned - +!!a.pinned) || (b.at ?? 0) - (a.at ?? 0) || (a.id < b.id ? -1 : 1);
// (audit P-H3) a note's searchable text is worked out once per version of its words, not again for every key typed
const found = new Map();
function searchText(n) {
  const k = `${n.title ?? ""}\n${n.body ?? ""}`;
  let t = found.get(k);
  if (t === undefined) { t = fold(`${n.title ?? ""}\n${plainText(n.body)}`); if (found.size > 6000) found.clear(); found.set(k, t); }
  return t;
}
export function findNotes(list, raw) {
  const words = fold(raw).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((n) => { const t = searchText(n); return words.every((w) => t.includes(w)); });
}

// Would showing this Markdown as rich text lose words (raw HTML, a comment)? Every word of the text before must still be
// there after, as often as it was. List numbers are left out: "1. 1. 1." comes back as "1. 2. 3.".
function wordCount(md) {
  const n = new Map();
  for (const w of String(md ?? "").replace(/^[\s>]*\d+[.)]\s/gm, "").replace(/&(nbsp|lt|gt|amp|quot);/g, " ").match(/[\p{L}\p{N}]+/gu) ?? []) n.set(w, (n.get(w) ?? 0) + 1);
  return n;
}
export function losesWords(before, after) {
  const now = wordCount(after);
  return [...wordCount(before)].some(([w, n]) => (now.get(w) ?? 0) < n);
}

// (the name given here, unless it's as it was, or was only cleared while the other device gave it one)
const pickTitle = (base, mine, theirs) => ((mine.title ?? "") === (base.title ?? "") || (!mine.title?.trim() && (theirs.title ?? "") !== (base.title ?? "")) ? theirs.title : mine.title);
// The same note changed here and on another device. base: the copy both started from. One side only: that side wins.
// Both changed the text: both are kept, the other device's as a note of its own ({ mine, copy }).
// Both changed the name only, or one of them the text too: the name given here stays, and wasNamed is the other one.
// The lock and the other settings are settled one by one, like the folder: a change made on one device only is kept. The
// lock changed on both: the stricter one, and of two passwords the one that reached the server first.
const LOCKS = { own: 2, app: 1 };
export function settleSet(base, mine, theirs) {
  const json = (v) => JSON.stringify(v ?? null), at = (x, k) => (x?.set && Object.hasOwn(x.set, k) ? x.set[k] : undefined), set = {};
  const has = (x) => ({ v: at(x, "lock"), rec: x?.lock ?? null }), changed = (x) => !base || json(has(x)) !== json(has(base));
  const mineWins = changed(mine) && (!changed(theirs) || (LOCKS[has(mine).v] ?? 0) > (LOCKS[has(theirs).v] ?? 0));
  for (const k of new Set([...Object.keys(mine.set ?? {}), ...Object.keys(theirs.set ?? {})])) {
    const from = k === "lock" ? (mineWins ? mine : theirs) : json(at(mine, k)) !== json(at(base, k)) ? mine : theirs;
    if (at(from, k) !== undefined) set[k] = at(from, k);
  }
  return { set, lock: (mineWins ? mine : theirs).lock ?? null };
}
/** @returns {{ note: any, copy: any, wasNamed?: string }} */
export function settle(base, mine, theirs, { label = "" } = {}) {
  const pick = (k) => ((mine[k] ?? null) !== (base?.[k] ?? null) ? mine[k] : theirs[k]);
  const meta = { folder: pick("folder") ?? null, pinned: !!pick("pinned"), type: pick("type"), ...("set" in mine || "set" in theirs ? settleSet(base, mine, theirs) : {}),
    ...("link" in mine || "link" in theirs ? { link: (JSON.stringify(mine.link ?? null) !== JSON.stringify(base?.link ?? null) ? mine : theirs).link ?? null } : {}) };
  const same = mine.body === theirs.body && (mine.title ?? "") === (theirs.title ?? "");
  const here = !base || mine.body !== base.body || (mine.title ?? "") !== (base.title ?? "");
  const there = !base || theirs.body !== base.body || (theirs.title ?? "") !== (base.title ?? "");
  if (same || !here) return { note: { ...mine, ...meta, title: theirs.title, body: theirs.body, at: Math.max(mine.at ?? 0, theirs.at ?? 0) }, copy: null };
  if (!there) return { note: { ...mine, ...meta }, copy: null };
  const named = (n) => (n.title ?? "") !== (base?.title ?? "") && !!n.title?.trim(), both = named(mine) && named(theirs) && mine.title !== theirs.title;
  // only one of the two changed the name, the other the text: both fit in one note
  if (base && mine.body === base.body) return { note: { ...mine, ...meta, title: pickTitle(base, mine, theirs), body: theirs.body }, copy: null, ...(both ? { wasNamed: theirs.title } : {}) };
  if (base && theirs.body === base.body) return { note: { ...mine, ...meta, title: pickTitle(base, mine, theirs) }, copy: null, ...(both ? { wasNamed: theirs.title } : {}) };
  // (CS-2) both changed the words: the version that reached the server first keeps the note's name and place (on the
  // device that wrote it nothing changes under the person's eyes); the late one, written here, becomes a copy beside
  // it, named for where and when it was written ("Bread (conflict copy, Android phone, 23:04)")
  return { note: { ...mine, ...meta, title: theirs.title, body: theirs.body }, copy: { title: conflictName(nameOf(mine), label), body: mine.body, folder: meta.folder ?? null, type: mine.type ?? theirs.type, pinned: false, ...(meta.set ? { set: meta.set, lock: meta.lock } : {}) } };
}
// label: the device and time the late words were written on: "Android phone, 23:04"
export const conflictName = (name, label) => `${name} (conflict copy${label ? `, ${label}` : ""})`.slice(0, 200);
