// A linked file is the person's own: saving a change back touches only the piece that was changed, and everything else
// in the file (its styles, pictures, comments, footnotes, headers, a web page's code) stays as it was.
// How: when a file is read, each of its paragraphs gets a mark that goes through the reading with it, so every block of
// the note knows the paragraph it came from (docWrite.js MARK, block.src). On saving, the note's blocks are compared with
// the ones first read, and only what differs is written into the file as it was opened. Which letter is which is never
// guessed from the two texts: each is followed through the editing ("where each letter comes from"), and the file as it
// would be written is read once more by readers that know nothing of that ("the last look"). What can't be placed that way
// throws Complex: then the file's text is written anew inside the same file, and the person is asked first (core/linked.js).
import JSZip from "jszip";
import { MARK, isBlock, joined, docxBlocks, docxRun, docxProps, docxParaProps, docxLists, docxNums, DOCX_STYLES, W_NS, odtBlocks, odtPara, odtRun, odtWords, spanProps, odtLists, odtStyles, ODT_LIST, ODT_NS, rtfText, clean } from "./docWrite.js";

export class Complex extends Error {}
const complex = (why) => { throw new Complex(why); };

// ---- plain text: the file's own encoding, byte mark and line endings ----
// How often each letter comes in a hundred thousandth or so of a text, by its byte (from 0xC0), for the alphabets with no
// Latin letters: a text that doesn't say what it's written in is read in the one its letters fit best
const ONES = (n) => Array(n).fill(1), RU = [80, 16, 45, 17, 30, 85, 9, 16, 73, 12, 35, 44, 32, 67, 110, 28, 47, 55, 63, 26, 3, 10, 5, 14, 7, 4, 0.4, 19, 17, 3, 6, 20];
const LETTERS = [
  ["windows-1251", [...ONES(32), ...RU]], ["windows-1251", [...RU, ...ONES(32)]], // (all in capitals)
  ["koi8-r", [6, 80, 16, 5, 30, 85, 3, 17, 10, 73, 12, 35, 44, 32, 67, 110, 28, 20, 47, 55, 63, 26, 9, 45, 17, 19, 16, 7, 3, 4, 14, 0.4, ...ONES(32)]],
  ["windows-1253", [0.5, ...ONES(27), 20, 18, 15, 20, 0.1, 89, 7, 17, 17, 62, 4, 51, 12, 66, 40, 28, 34, 63, 4, 75, 40, 42, 40, 50, 78, 36, 8, 12, 2, 18, 0.3, 0.1, 17, 9, 8, 0]],
  ["windows-1255", [...Array(20).fill(0.5), ...Array(12).fill(0), 60, 47, 13, 26, 99, 103, 13, 24, 12, 110, 8, 24, 74, 29, 49, 14, 29, 15, 32, 2, 17, 1, 13, 21, 56, 45, 50, 0, 0, 0, 0, 0]],
  ["windows-1256", [0.1, 3, 3, 25, 2, 12, 4, 140, 35, 25, 40, 5, 12, 18, 8, 27, 8, 45, 6, 25, 10, 9, 7, 0.1, 11, 2, 35, 4, 1, 27, 25, 22, 0.1, 110, 0.1, 60, 60, 50, 60, 0.1, 0.1, 0.1, 0.1, 0.1, 10, 65, 0.1, 0.1, 2, 1, 1, 3, 0.1, 3, 3, 0.1, 3, 0.1, 1, 0.1, 0.1, 0.1, 0.1, 0.1]],
];
const LAST = [0xea, 0xed, 0xef, 0xf3, 0xf5];
function alphabetOf(b) {
  const plain = (c) => (c > 64 && c < 91) || (c > 96 && c < 123), count = new Float64Array(64);
  let all = 0, words = 0, other = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] < 0xc0) continue;
    const from = i;
    while (b[i + 1] >= 0xc0) i++;
    const n = i - from + 1;
    all += n;
    if (n > 1 && !plain(b[from - 1]) && !plain(b[i + 1])) { words += n; for (let k = from; k <= i; k++) { count[b[k] - 0xc0]++; if (b[k] > 0xfa || (b[k] < 0xe0 && (k === from || b[k] > 0xd3)) || (k < i && LAST.includes(b[k]))) other++; } }
  }
  // (accents stand one by one among plain letters: a Latin alphabet)
  if (words < 3 || words < all * 0.7) return "windows-1252";
  if (words > 5 && other <= words * 0.01) return "windows-1255"; // (its five last-in-a-word letters are nowhere else)
  const fit = (often) => often.reduce((s, x, i) => s + count[i] * Math.log(x + 0.01), 0);
  return LETTERS.map(([enc, often]) => [fit(often), enc]).sort((x, y) => y[0] - x[0])[0][1];
}
// UTF-16 without its byte mark: null, or which of the two reads as text
function utf16(b) {
  if (b.length % 2 || !b.includes(0)) return null;
  // eslint-disable-next-line no-control-regex -- (what no text has in it)
  const plain = (enc) => { let t; try { t = new TextDecoder(enc, { fatal: true, ignoreBOM: true }).decode(b); } catch { return 0; } return /[\x00-\x08\x0e-\x1f\ufffd-\uffff]/.test(t) ? 0 : (t.match(/[\t\n\r -~]/g) ?? []).length; };
  const le = plain("utf-16le"), be = plain("utf-16be");
  return le || be ? (le >= be ? "utf-16le" : "utf-16be") : null;
}
// { text, enc, bom, odd }: enc a TextDecoder's name; odd: not a text Notes understands. Writing it back gives the same bytes.
export function decoded(b, { html = false } = {}) {
  const as = (enc, skip) => ({ text: new TextDecoder(enc, { ignoreBOM: true }).decode(b.subarray(skip)), enc, bom: b.slice(0, skip) });
  if (b[0] === 0xff && b[1] === 0xfe) return as("utf-16le", 2);
  if (b[0] === 0xfe && b[1] === 0xff) return as("utf-16be", 2);
  const two = utf16(b), skip = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0, odd = b.includes(0);
  if (two) return as(two, 0);
  try { return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b.subarray(skip)), enc: "utf-8", bom: b.slice(0, skip), odd }; } catch {
    // (a web page says what it's written in)
    const says = html ? /charset\s*=\s*["']?\s*([\w-]+)/i.exec(new TextDecoder("windows-1252").decode(b.subarray(0, 2048)))?.[1] : null;
    try { return { ...as(says && !/^utf/i.test(says) ? says : alphabetOf(b), 0), odd }; } catch { return { ...as("windows-1252", 0), odd }; }
  }
}
// The bytes of a text in an encoding, or null when it can't hold every letter of it (html: such a letter as its number, &#1078;)
export function encoded(text, { enc, bom }, { html = false } = {}) {
  let body;
  if (enc === "utf-8") body = new TextEncoder().encode(text);
  else if (enc.startsWith("utf-16")) {
    body = new Uint8Array(text.length * 2);
    const dv = new DataView(body.buffer);
    for (let i = 0; i < text.length; i++) dv.setUint16(i * 2, text.charCodeAt(i), enc === "utf-16le");
  } else {
    const back = new Map(), one = new TextDecoder(enc);
    for (let i = 255; i >= 0; i--) { const c = one.decode(new Uint8Array([i])); if (c.length === 1 && c !== "\ufffd") back.set(c, i); }
    if (html) text = Array.from(text, (c) => (back.has(c) ? c : `&#${c.codePointAt(0)};`)).join("");
    body = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) { const v = back.get(text[i]); if (v === undefined) return null; body[i] = v; }
  }
  const out = new Uint8Array(bom.length + body.length);
  out.set(bom); out.set(body, bom.length);
  return out;
}
export const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// How many items two lists (or texts) share at their start and at their end
function ends(a, b, same = (x, y) => x === y) {
  const most = Math.min(a.length, b.length);
  let p = 0, s = 0;
  while (p < most && same(a[p], b[p])) p++;
  while (s < most - p && same(a[a.length - 1 - s], b[b.length - 1 - s])) s++;
  return [p, s];
}
// A text as the note has it (each line ending a plain one) put back into the file's own text: what wasn't edited keeps
// its own line endings, and a new line gets the kind the file uses most
export function spliced(raw, now) {
  const was = raw.replace(/\r\n?/g, "\n");
  if (was === now) return raw;
  const [p, s] = ends(was, now), crlf = (raw.match(/\r\n/g) ?? []).length, lf = (raw.match(/\n/g) ?? []).length - crlf, cr = (raw.match(/\r/g) ?? []).length - crlf;
  const eol = crlf >= lf && crlf >= cr && crlf ? "\r\n" : cr > lf ? "\r" : "\n";
  const at = (k) => { let i = 0; for (let n = 0; n < k; n++) i += raw[i] === "\r" && raw[i + 1] === "\n" ? 2 : 1; return i; };
  return raw.slice(0, at(p)) + now.slice(p, now.length - s).replace(/\n/g, eol) + raw.slice(at(was.length - s));
}

// The most of these pairs that go up in both places (they come in the order of the first)
function rising(pairs) {
  const tops = [], before = new Map(), out = [];
  for (const q of pairs) { let lo = 0, hi = tops.length; while (lo < hi) { const c = (lo + hi) >> 1; if (tops[c][1] < q[1]) lo = c + 1; else hi = c; } before.set(q, tops[lo - 1]); tops[lo] = q; }
  for (let q = tops.at(-1); q; q = before.get(q)) out.push(q);
  return out.reverse();
}
// The items two lists share, in one order: [[place in a, place in b]] (the shortest way from one to the other, Myers;
// where they have little in common, the items each has only once)
/** @returns {[number, number][]} */
export function shared(a, b, most = 1500) {
  const [p, s] = ends(a, b), n = a.length - p - s, m = b.length - p - s, out = Array.from({ length: p }, (_, i) => /** @type {[number, number]} */ ([i, i])), mid = /** @type {[number, number][]} */ ([]);
  if (n && m) {
    const max = Math.min(n + m, most), v = new Int32Array(2 * max + 3), o = max + 1, trace = [];
    let found = -1;
    for (let d = 0; d <= max && found < 0; d++) {
      trace.push(v.slice(o - d - 1, o + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[o + k - 1] < v[o + k + 1]) ? v[o + k + 1] : v[o + k - 1] + 1;
        while (x < n && x - k < m && a[p + x] === b[p + x - k]) x++;
        v[o + k] = x;
        if (x >= n && x - k >= m) { found = d; break; }
      }
    }
    if (found >= 0) {
      let x = n, y = m;
      for (let d = found; d >= 0; d--) {
        const t = trace[d], k = x - y, was = (q) => t[q + d + 1], down = k === -d || (k !== d && was(k - 1) < was(k + 1)), px = d ? was(down ? k + 1 : k - 1) : 0, py = d ? px - (down ? k + 1 : k - 1) : 0;
        while (x > px && y > py) mid.push([p + --x, p + --y]);
        x = px; y = py;
      }
      mid.reverse();
    } else {
      const once = (l) => { const c = new Map(); for (let i = p; i < l.length - s; i++) c.set(l[i], c.has(l[i]) ? -1 : i); return c; };
      const B = once(b), kept = rising([...once(a)].flatMap(([x, i]) => (i >= 0 && B.get(x) >= 0 ? [[i, B.get(x)]] : [])));
      let i = p, j = p;
      for (const [x, y] of [...kept, [a.length - s, b.length - s]]) {
        if (x < i || y < j) continue;
        const [f, l] = ends(a.slice(i, x), b.slice(j, y));
        for (let q = 0; q < f; q++) mid.push([i + q, j + q]);
        for (let q = l; q > 0; q--) mid.push([x - q, y - q]);
        if (x < a.length - s) mid.push([x, y]);
        i = x + 1; j = y + 1;
      }
    }
  }
  for (let i = s; i > 0; i--) mid.push([a.length - i, b.length - i]);
  return out.concat(mid);
}
// What differs between two lists that share these: [[from, to, from, to]]
function between(pairs, n, m) {
  const out = [];
  let i = 0, j = 0;
  for (const [x, y] of [...pairs, [n, m]]) { if (x > i || y > j) out.push([i, x, j, y]); i = x + 1; j = y + 1; }
  return out;
}

// The change between two written-out texts (was → now) put into the file's own text, so nothing else in it is written
// another way: each changed stretch goes where its surroundings are found just once. null: one of them isn't.
const ROOMS = [200, 60, 20, 8, 3, 0, 1000, 5000];
function into(text, was, now) {
  const a = was.split(/(?<=\n|>)/), b = now.split(/(?<=\n|>)/), edits = [];
  const once = (t, x) => { const at = t.indexOf(x); return at >= 0 && t.indexOf(x, at + 1) < 0 ? at : -1; };
  let at = 0, done = 0;
  for (const [i0, i1, j0, j1] of between(shared(a, b), a.length, b.length)) {
    for (; done < i0; done++) at += a[done].length;
    const x = a.slice(i0, i1).join(""), y = b.slice(j0, j1).join(""), [p, s] = ends(x, y), from = at + p, to = at + x.length - s;
    let found = -1;
    for (const l of ROOMS) for (const r of ROOMS) {
      if (found >= 0 || (!l && !r && from === to)) continue;
      const start = Math.max(0, from - l), near = was.slice(start, to + r);
      if (once(was, near) >= 0 && once(text, near) >= 0) found = once(text, near) + from - start;
    }
    if (found < 0) return null;
    edits.push([found, found + to - from, y.slice(p, y.length - s)]);
  }
  return edited(text, edits);
}
function edited(text, edits) {
  edits.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let out = "", done = 0;
  for (const [x, y, t] of edits) { if (x < done) return null; out += text.slice(done, x) + t; done = y; }
  return out + text.slice(done);
}

// ---- what changed ----
const LOOKS = ["b", "i", "u", "s", "code", "sup", "sub", "href", "color", "back", "size", "font"];
const lookOf = (r) => LOOKS.map((k) => r[k] || "").join("|");
// a block's letters, one by one, each with its look and where it comes from (id: "where each letter comes from", below);
// a picture counts as one
const idAt = (r, i) => { const x = r.ids?.[i]; return x === undefined || x === null || x < 0 ? null : x; };
const letters = (runs) => runs.flatMap((r) => { const k = lookOf(r); return r.pic ? [{ ch: "\ufffc", k: "", r, pic: r.pic, id: idAt(r, 0) }] : Array.from({ length: r.text.length }, (_, i) => ({ ch: r.text[i], k, r, id: idAt(r, i), or: r.or?.[i] })); });
const sameLetter = (x, y) => x.ch === y.ch && x.pic === y.pic;
const runsOf = (ls) => { const out = []; let was = null; for (const l of ls) { if (l.pic) { out.push(l.r); was = null; } else if (was && was.k === l.k) { was.run.text += l.ch; was.run.ids.push(l.id); } else { was = { k: l.k, run: { ...l.r, text: l.ch, ids: [l.id], or: undefined } }; out.push(was.run); } } return out; };
const shape = (b) => (b.kind === "li" ? `li ${b.list} ${b.depth} ${b.cont ? 1 : 0} ${b.align ?? ""}` : `${b.kind} ${b.align ?? ""}`);
// (what runs say, and in which looks; kept beside them, as they are never changed in place. alike: runs that say the same as others)
const keys = new WeakMap(), alike = new WeakMap();
const runsKey = (runs) => { let k = keys.get(runs); if (k === undefined) { if (alike.has(runs)) k = runsKey(alike.get(runs)); else { const out = []; let was = null; for (const r of runs) { if (r.pic) { out.push([r.pic, ""]); was = null; } else if (r.text) { const l = lookOf(r); if (was?.[1] === l) was[0] += r.text; else out.push(was = [r.text, l]); } } k = JSON.stringify(out); } keys.set(runs, k); } return k; };
const keyOf = (b) => (b.kind === "table" ? "table" + JSON.stringify(b.rows.map((r) => r.map((c) => [c.head, c.blocks.map(keyOf)]))) : shape(b) + "\u0001" + runsKey(b.runs));
const wordsOf = (b) => (b.kind === "table" ? b.rows.flat().flatMap((c) => c.blocks.map(wordsOf)).join(" ") : leafOf(b).text);
const close = (x, y) => { const [p, s] = ends(x, y); return !!x.trim() && !!y.trim() && (p + s) * 2 >= Math.max(x.length, y.length); };
const isTable = (b) => b.kind === "table";
const textual = (b) => (b.kind === "li" ? "p" : b.kind); // (an item's words look as a paragraph's do)
// (what was typed or pasted, without the letters a document can't hold)
export const cleaned = (blocks) => blocks.map((b) => (isTable(b) ? { ...b, rows: b.rows.map((r) => r.map((c) => ({ ...c, blocks: cleaned(c.blocks) }))) } : { ...b, runs: b.runs.map((r) => ({ ...r, text: clean(r.text), ...(r.href ? { href: clean(r.href) } : {}) })) }));
// The old and the new in one order: [[old | null, new | null]]. gap(old ones, new ones, out): the pairs of a stretch that differs
function lined(a, b, key, gap) {
  const out = [];
  let i = 0, j = 0;
  for (const [x, y] of [...shared(a.map(key), b.map(key)), [a.length, b.length]]) { if (x > i || y > j) gap(a.slice(i, x), b.slice(j, y), out); if (x < a.length) out.push([a[x], b[y]]); i = x + 1; j = y + 1; }
  return out;
}
// ---- where each letter comes from ----
// Which letter of the file a letter of the note is can't be told from the two texts alone ("then" twice, one of them red):
// so it is followed while the note is edited, from each text the editor hands over to the next (lib/docFiles.js follow),
// where only one thing changed. A trail: { leaves: the note's paragraphs, text: all their letters in a row, pics: which of
// them are pictures, from: for each letter, its place among the letters first read (-1: typed), or: letters that may as
// well be another one (place → those; UNKNOWN: one that was there, and can't be told), cuts: what was taken out, the last
// first, gone: edited words taken out so long ago that only the words are known, past: how it was before, unsure: more was
// changed at once than can be told apart }. "a|a", one of them taken out: no one can tell which stayed, so what is written
// has to be right for both (harmed, below). Only the paragraphs around a change are looked at, however long the text is.
const WORDS = /\[\d+\]|[\p{L}\p{N}\p{M}]+|[^]/gu, ANY = /[\p{L}\p{N}\p{M}]+/gu, SEP = "\u2029", UNKNOWN = -2;
const leaves = (blocks) => blocks.flatMap((b) => (isTable(b) ? b.rows.flat().flatMap((c) => leaves(c.blocks)) : [b]));
const textOf = (ls) => ls.map((l) => l.ch).join("");
// (a paragraph's letters as one text, and its pictures: kept beside its runs, which are never changed in place)
const spoken = new WeakMap(), leafOf = (b) => { let x = spoken.get(b.runs); if (!x && alike.has(b.runs)) x = leafOf({ runs: alike.get(b.runs) }); if (!x) { x = { text: "", pics: null }; for (const r of b.runs) { if (r.pic) (x.pics ??= []).push([x.text.length, r.pic]); x.text += r.pic ? "\ufffc" : r.text; } } spoken.set(b.runs, x); return x; };
const samePics = (a, b) => a === b || (a?.length === b?.length && a.every((x, i) => x[0] === b[i][0] && x[1] === b[i][1]));
const sameLeaf = (a, b) => a.runs === b.runs || (leafOf(a).text === leafOf(b).text && samePics(leafOf(a).pics, leafOf(b).pics));
const whole = (ls) => { const parts = [], pics = new Map(); let at = 0; for (const b of ls) { const x = leafOf(b); x.pics?.forEach(([i, p]) => pics.set(at + i, p)); parts.push(x.text, SEP); at += x.text.length + 1; } return { leaves: ls, text: parts.join(""), pics }; };
const lettersOf = (ls) => ls.flatMap((b) => [...letters(b.runs), { ch: SEP }]);
export function trailOf(blocks) { const x = whole(leaves(blocks)); return { ...x, from: Int32Array.from({ length: x.text.length }, (_, i) => i), or: new Map(), cuts: [], gone: new Set(), past: [] }; }
// The blocks with each letter's place in the ones first read, and the others it may be (run.or)
export function placedIn(blocks, { from, or }) {
  const marks = [...or.keys()].sort((x, y) => x - y);
  let at = 0, k = 0;
  const go = (list) => list.map((b) => {
    if (isTable(b)) return { ...b, rows: b.rows.map((r) => r.map((c) => ({ ...c, blocks: go(c.blocks) }))) };
    const runs = b.runs.map((r) => {
      const n = r.pic ? 1 : r.text.length, a = at; at += n;
      while (marks[k] < a) k++;
      let maybe = null;
      for (; marks[k] < at; k++) (maybe ??= Array(n))[marks[k] - a] = or.get(marks[k]);
      return { ...r, ids: from.subarray(a, at), ...(maybe ? { or: maybe } : {}) };
    });
    at++;
    alike.set(runs, b.runs);
    return { ...b, runs };
  });
  return go(blocks);
}
// Which letter of a each one of b is (null: a new one), when a became b in one step
function stepped(a, b) {
  const out = Array(b.length).fill(null), [p, s] = ends(a, b, sameLetter), pair = (i, j, n) => { for (let k = 0; k < n; k++) out[j + k] = i + k; };
  // (an emoji is two halves: never between them)
  const half = (l, re) => !!l && re.test(l.ch), p0 = p && half(a[p - 1], /[\ud800-\udbff]/) && p < a.length ? p - 1 : p, s0 = s && half(a[a.length - s], /[\udc00-\udfff]/) && s < a.length ? s - 1 : s;
  pair(0, 0, p0); pair(a.length - s0, b.length - s0, s0);
  const within = (i0, i1, j0, j1, cuts) => {
    if (i0 === i1 || j0 === j1) return;
    const [cutIn, ...rest] = cuts;
    if (!cutIn) { const [f, l] = ends(a.slice(i0, i1), b.slice(j0, j1), sameLetter); pair(i0, j0, f); pair(i1 - l, j1 - l, l); return; }
    const A = cutIn(a, i0, i1), B = cutIn(b, j0, j1), same = shared(A.map((x) => x.key), B.map((x) => x.key));
    for (const [x, y] of same) pair(A[x].from, B[y].from, A[x].to - A[x].from);
    for (const [x0, x1, y0, y1] of between(same, A.length, B.length)) within(A[x0]?.from ?? i1, x1 > x0 ? A[x1 - 1].to : A[x0]?.from ?? i1, B[y0]?.from ?? j1, y1 > y0 ? B[y1 - 1].to : B[y0]?.from ?? j1, rest);
  };
  const blocks = (ls, from, to) => { const list = []; for (let i = from; i < to;) { let z = i; while (z < to && ls[z].ch !== SEP) z++; z = Math.min(to, z + 1); list.push({ key: ls.slice(i, z).map((l) => l.pic ?? l.ch).join(""), from: i, to: z }); i = z; } return list; };
  const words = (ls, from, to) => [...textOf(ls.slice(from, to)).matchAll(WORDS)].map((m) => ({ key: ls[from + m.index].pic ?? m[0], from: from + m.index, to: from + m.index + m[0].length }));
  within(p0, a.length - s0, p0, b.length - s0, [blocks, words]);
  return out;
}
// Something only dragged to another place, in one step: every way it can have gone (for each letter of b, which one of a)
function moved(a, b) {
  if (a.length !== b.length || a.every((x, i) => sameLetter(x, b[i]))) return [];
  const [p, s] = ends(a, b, sameLetter), ways = new Map(), A = textOf(a), B = textOf(b), most = a.length - p - s < 1000 ? 40 : 12;
  if (p + s >= a.length || a.length - p - s > 20_000) return [];
  // (what it changed places with may begin or end as it does: a few letters more on both sides)
  for (let c = 0; c <= Math.min(p, most); c++) for (let d = 0; d <= Math.min(s, most); d++) {
    const from = p - c, to = a.length - s + d, n = to - from, twice = A.slice(from, to).repeat(2), now = B.slice(from, to);
    for (let r = twice.indexOf(now, 1), tries = 0; r > 0 && r < n && tries < 20; r = twice.indexOf(now, r + 1), tries++) {
      const way = a.map((_, j) => (j < from || j >= to ? j : from + ((j - from + r) % n)));
      if (way.every((i, j) => sameLetter(a[i], b[j]))) ways.set(way.join(), way);
    }
  }
  // (it takes its look along, where that's shown)
  const all = [...ways.values()], best = all.filter((way) => way.every((i, j) => a[i].k === b[j].k));
  return best.length ? best : all;
}
// Is a place among the letters the one where the caret is? (null: not known, or the words before it are others)
// ahead: the text before these letters
function caretIn(ahead, b, before) {
  if (before === null) return null;
  const words = before.replace(/\s+/g, ""), lead = ahead.replace(/[\s\ufffc]+/g, "");
  if (!words.startsWith(lead)) return lead.startsWith(words) ? () => false : null;
  const seen = [lead.length];
  for (const l of b) { const n = seen.at(-1), more = !l.pic && !/\s/.test(l.ch); if (more && n < words.length && words[n] !== l.ch) return null; seen.push(n + (more ? 1 : 0)); }
  return seen.at(-1) < words.length ? null : (j) => seen[j] === words.length;
}
// Something put in or taken out may as well have stood a few letters before (-) or after: how far, each way
const slides = (ls, x, y, stays) => { let l = 0, r = 0; while (l < 40 && x - l > 0 && stays(-l - 1) && sameLetter(ls[x - l - 1], ls[y - l - 1])) l++; while (r < 40 && y + r < ls.length && stays(r) && sameLetter(ls[x + r], ls[y + r])) r++; return Array.from({ length: l + r + 1 }, (_, k) => k - l).sort((p, q) => Math.abs(p) - Math.abs(q)); };
const pairsOf = (from) => from.flatMap((x, y) => (x === null ? [] : [[x, y]]));
// (each line of these letters, without the spaces at its ends: [first letter, how many, its words])
const linesOf = (ls, x, y) => [...textOf(ls.slice(x, y)).matchAll(/[^\s\u2029](?:[^\u2029]*[^\s\u2029])?/g)].map((m) => [x + m.index, m[0].length, m[0]]);
// What was taken out is kept for when it comes back: the last CUTS times (a letter or two don't count as one), and no more
// letters than MOST. Of what is older, only the words that were edited are known (the others are found in the file itself)
const CUTS = 20, MOST = 300_000;
function keptCuts(cuts, was) {
  const out = []; let some = 0, few = 0, n = 0, gone = was;
  for (const c of cuts) {
    if ((c.size < 3 ? few++ < CUTS : some++ < CUTS) && (!out.length || n + c.size <= MOST)) { out.push(c); n += c.size; continue; }
    for (const [w, { from }] of c.lines) for (const m of w.matchAll(ANY)) { const ids = from.slice(m.index, m.index + m[0].length); if (m[0].length > 1 && ids.some((x) => x !== null) && ids.some((x, i) => x === null || (i && x !== ids[i - 1] + 1))) { if (gone === was) gone = new Set(was); gone.add(m[0]); } }
  }
  return { cuts: out, gone };
}
const hits = (cuts, w) => cuts.flatMap((c) => (c.lines.has(w) ? [c.lines.get(w)] : []));
const wordsIn = (c) => (c.words ??= (() => { const m = new Map(); for (const [w, { from }] of c.lines) for (const x of w.matchAll(ANY)) if (x[0].length > 1) m.set(x[0], [...(m.get(x[0]) ?? []), from.slice(x.index, x.index + x[0].length)]); return m; })());
// The trail goes on to the next text. first: the trail of the letters first read. rough: more than one change may lie
// between the two (words kept by an older Notes): then a word that comes or goes may be any that says the same
// before: the words that stand before the caret after the change, where the editor shows them: a change ends there, so
// which of two same letters went or came is known. (said by nothing else, they may be either)
export function step(t, blocks, first, rough = false, before = null) {
  const now = whole(leaves(blocks)), A = t.leaves, B = now.leaves, least = Math.min(A.length, B.length);
  let x0 = 0, x1 = 0, w0 = 0, near;
  while (x0 < least && sameLeaf(A[x0], B[x0])) x0++;
  if (x0 === A.length && x0 === B.length) return { ...t, ...now };
  while (x1 < least - x0 && sameLeaf(A[A.length - 1 - x1], B[B.length - 1 - x1])) x1++;
  // (the paragraphs that differ, with enough beside them to see what else may have gone or come)
  if (rough) { x0 = 0; x1 = 0; }
  for (near = 0; x0 > 0 && near < 50;) near += leafOf(A[--x0]).text.length + 1;
  for (near = 0; x1 > 0 && near < 50;) near += leafOf(A[A.length - x1--]).text.length + 1;
  for (let i = 0; i < x0; i++) w0 += leafOf(A[i]).text.length + 1;
  const a = lettersOf(A.slice(x0, A.length - x1)), b = lettersOf(B.slice(x0, B.length - x1)), more = b.length - a.length, all = first.text;
  const was = Array.from(t.from.subarray(w0, w0 + a.length), (x) => (x < 0 ? null : x)), wasOr = (i) => t.or.get(w0 + i);
  const ways = rough ? [] : moved(a, b), by = ways[0] ?? stepped(a, b), lines = linesOf;
  const sure = new Set(), perhaps = [], caret = caretIn(now.text.slice(0, w0), b, before);
  if (!ways.length) for (const [i0, i1, j0, j1] of between(pairsOf(by), a.length, b.length)) {
    if ((i0 === i1) === (j0 === j1)) continue;
    const out = j0 === j1, may = out ? slides(a, i0, i1, (k) => by[j0 + k] === (k < 0 ? i0 : i1) + k) : slides(b, j0, j1, (k) => by[k < 0 ? j0 + k : j1 + k] === i0 + k), known = caret && may.find((k) => caret(j1 + k));
    if (known !== undefined && known !== null) sure.add(j0 + known);
    if (out) {
      for (let k = 1; k <= -known; k++) by[j0 - k] = i1 - k;
      for (let k = 0; k < known; k++) by[j0 + k] = i0 + k;
      continue;
    }
    // (or what was taken out before comes back: that, whole, and not the same letters beside it)
    if (known === undefined || known === null) for (const k of may) for (const [x, n, w] of lines(b, j0 + k, j1 + k)) if (n > 1) for (const h of hits(t.cuts, w)) h.from.forEach((q, i) => perhaps.push([x + i, q]));
    const d = known ?? (t.cuts.length ? may : []).find((k) => { const l = lines(b, j0 + k, j1 + k); return l.length && l.every((x) => x[1] > 3 && hits(t.cuts, x[2]).length); }); // (a few letters alone may be anyone's)
    if (d === undefined) continue;
    for (let k = 1; k <= -d; k++) { by[j1 - k] = i0 - k; by[j0 - k] = null; }
    for (let k = 0; k < d; k++) { by[j0 + k] = i0 + k; by[j1 + k] = null; }
  }
  const from = by.map((x) => (x === null ? null : was[x])), or = new Map(), maybe = (j, x) => { if (x !== null && x !== undefined && x !== -1) or.set(j, [...new Set([...(or.get(j) ?? []), x])]); };
  const as = (j, i) => { maybe(j, was[i]); wasOr(i)?.forEach((y) => maybe(j, y)); };
  for (const [j, x] of perhaps) maybe(j, x);
  by.forEach((x, j) => x !== null && wasOr(x)?.forEach((y) => maybe(j, y)));
  for (const way of ways.slice(1)) way.forEach((i, j) => { if (i !== by[j] && !blank(b[j])) as(j, i); });
  const gaps = ways.length ? [] : between(pairsOf(by), a.length, b.length), went = gaps.filter((g) => g[1] > g[0]), came = gaps.filter((g) => g[3] > g[2]);
  for (const [i0, i1, j0, j1] of gaps) {
    if ((i0 === i1) === (j0 === j1) || sure.has(j0)) continue;
    // (what was taken out, or put in, may as well have stood a few letters before or after)
    const out = j0 === j1, may = (i, j) => { const ok = a[i] && b[j] && sameLetter(a[i], b[j]); if (ok && !blank(b[j])) as(j, i); return ok; };
    for (let k = 1; i0 >= k && by[j0 - k] === i0 - k && (out ? may(i1 - k, j0 - k) : may(i0 - k, j1 - k)); k++);
    for (let k = 0; (out ? by[j0 + k] === i1 + k : by[j1 + k] === i0 + k) && may(i0 + k, j0 + k); k++);
  }
  if (rough) {
    const words = (ls, which) => { const m = new Map(); for (const x of textOf(ls).matchAll(/[\p{L}\p{N}\p{M}]{2,}/gu)) if (which(x.index)) m.set(x[0], [...(m.get(x[0]) ?? []), [x.index, x[0].length]]); return m; };
    const used = new Set(by), olds = words(a, () => true), lost = words(a, (i) => !used.has(i));
    for (const [w, at] of words(b, () => true)) for (const [j, n] of at) for (const [i] of ((by[j] === null ? olds : lost).get(w) ?? []).slice(0, 50)) for (let k = 0; k < n; k++) as(j + k, i + k);
  }
  // (words that came and say what went just now, or before, without it being sure they're those: they may be)
  if (came.length && !ways.length) {
    const lost = new Map(), add = (w, from) => { if (w.length > 1 && lost.size < 300) lost.set(w, [...(lost.get(w) ?? []), from]); }, text = textOf(a), used = new Set(by), is = textOf(b);
    for (const [x, y] of went) for (const m of text.slice(x, y).matchAll(ANY)) add(m[0], was.slice(x + m.index, x + m.index + m[0].length));
    for (const m of went.length ? text.matchAll(ANY) : []) { const ks = Array.from({ length: m[0].length }, (_, k) => m.index + k); if (ks.some((k) => !used.has(k)) && ks.some((k) => used.has(k))) add(m[0], ks.map((k) => was[k])); }
    for (const [w, all] of lost) for (let j = is.indexOf(w); j >= 0; j = is.indexOf(w, j + 1)) if (by.slice(j, j + w.length).includes(null)) for (const from of all) from.forEach((q, k) => maybe(j + k, q));
    if (t.cuts.length || t.gone.size) for (const m of is.matchAll(ANY)) {
      if (!by.slice(m.index, m.index + m[0].length).includes(null)) continue;
      for (const c of t.cuts) for (const from of (wordsIn(c).get(m[0]) ?? []).slice(0, 50)) from.forEach((q, k) => maybe(m.index + k, q));
      if (t.gone.has(m[0])) maybe(m.index, UNKNOWN);
    }
  }
  let { cuts, gone } = t;
  if (went.length) {
    const cut = new Map(); let size = 0;
    for (const [x0, y0, j0, j1] of went) for (const d of j0 === j1 && !sure.has(j0) ? slides(a, x0, y0, (k) => by[j0 + k] === (k < 0 ? x0 : y0) + k) : [0]) for (const [x, n, w] of lines(a, x0 + d, y0 + d)) if (!cut.has(w)) { cut.set(w, { from: was.slice(x, x + n), or: Array.from({ length: n }, (_, k) => wasOr(x + k)) }); size += n; }
    if (size) ({ cuts, gone } = keptCuts([{ lines: cut, size }, ...cuts], gone));
  }
  // what was taken out before and comes back: in its own place (undone, typed again), or moved
  const around = t.from.length - w0 - a.length;
  if (came.length) {
    // (where each letter of the file stands now)
    const here = new Int32Array(all.length).fill(-1), old = t.from;
    for (let i = 0; i < w0; i++) if (old[i] >= 0) here[old[i]] = i;
    for (let i = old.length - around; i < old.length; i++) if (old[i] >= 0) here[old[i]] = i + more;
    from.forEach((x, j) => { if (x !== null) here[x] = w0 + j; });
    const put = (j, x) => { from[j] = x; here[x] = w0 + j; }, free = (q) => q >= 0 && q < all.length && here[q] < 0, same = (q, l) => (l.pic ? first.pics.get(q) === l.pic : all[q] === l.ch && !first.pics.has(q));
    for (const [, , j0, j1] of came) {
      const back = (at, n, w) => { const [is, ...more] = hits(cuts, w); if (!is) return false; for (const h of [is, ...more]) h.from.forEach((q, k) => maybe(at + k, q));
        // (one of them is still there, or so it seemed: then that one is the other it may be)
        for (const q of is.from) if (q !== null && here[q] >= 0) { const k = here[q] - w0, other = or.get(k)?.find((y) => free(y)); if (k < 0 || k >= b.length || (k >= at && k < at + n) || other === undefined) return false; put(k, other); maybe(k, q); here[q] = -1; }
        is.from.forEach((q, k) => { if (q !== null) put(at + k, q); is.or[k]?.forEach((o) => maybe(at + k, o)); }); return true; };
      const told = lines(b, j0, j1); if (told.length && told.every((l) => hits(cuts, l[2]).length) && told.filter((l) => !back(...l)).length === 0) continue;
      const left = w0 + j0 ? (j0 ? from[j0 - 1] : old[w0 - 1] < 0 ? null : old[w0 - 1]) : -1, right = j1 < b.length ? from[j1] : around ? (old[old.length - around] < 0 ? null : old[old.length - around]) : all.length;
      let j = j0, z = j1, x = left === null ? -9 : left + 1, y = right === null ? -9 : right - 1;
      while (j < z && from[j] === null && free(x) && same(x, b[j])) put(j++, x++);
      while (j < z && from[z - 1] === null && free(y) && same(y, b[z - 1])) put(--z, y--);
      for (const [at, n, w] of lines(b, j, z)) {
        if (back(at, n, w)) continue;
        const whole = (!b[at - 1] || b[at - 1].ch === SEP) && b[at + n]?.ch === SEP;
        if (!(n > (whole ? 2 : 7) || /\S\s+\S/.test(w))) continue;
        let one = -1;
        for (let q = all.indexOf(w); q >= 0; q = all.indexOf(w, q + 1)) {
          let k = 0; while (k < n && free(q + k) && same(q + k, b[at + k])) k++;
          if (k < n) continue;
          if (one >= 0) { for (let k = 0; k < n; k++) maybe(at + k, q + k); break; }
          one = q;
        }
        if (one >= 0) for (let k = 0; k < n; k++) put(at + k, one + k);
      }
    }
  }
  // the same text as some moments ago: undone most likely, or moved back by hand (what differs may be either)
  const text = now.text, sum = sumOf(text), back = t.past.findIndex((x) => x.sum === sum && x.size === text.length);
  // (the whole trail: what stands before and after stays as it was)
  let all2 = new Int32Array(text.length);
  const put = (way, w0, mine, was) => { way.set(was.subarray(0, w0)); mine.forEach((x, j) => { way[w0 + j] = x ?? -1; }); way.set(was.subarray(was.length - (way.length - w0 - mine.length)), w0 + mine.length); return way; };
  put(all2, w0, from, t.from);
  const ors = new Map(); for (const [k, v] of t.or) if (k < w0) ors.set(k, v); else if (k >= w0 + a.length) ors.set(k + more, v);
  for (const [k, v] of or) ors.set(w0 + k, v);
  if (back >= 0) {
    let old = t.text, way = t.from;
    for (const x of t.past.slice(0, back + 1)) { way = put(new Int32Array(x.size), x.at, x.from, way); old = old.slice(0, x.at) + x.text + old.slice(x.at + x.now); }
    if (old === text) {
      const { or: then } = t.past[back], own = (j, x) => { if (x >= 0) ors.set(j, [...new Set([...(ors.get(j) ?? []), x])]); };
      for (let j = 0; j < way.length; j++) if (way[j] !== all2[j] && way[j] >= 0 && !/[\s\ufffc]/.test(text[j])) own(j, all2[j]);
      for (const [j, l] of then) l.forEach((x) => own(j, x));
      all2 = way;
    }
  }
  const past = [{ sum: sumOf(t.text), size: t.text.length, at: w0, now: b.length, text: t.text.slice(w0, w0 + a.length), from: Int32Array.from(was, (x) => x ?? -1), or: t.or }], size = (x) => x.from.length; let n = size(past[0]);
  for (const x of t.past) { n += size(x); if (past.length >= 30 || n > MOST) break; past.push(x); }
  return { ...now, from: all2, or: ors, cuts, gone, past, unsure: t.unsure || (rough && (gaps.length > 1 || (went.length > 0 && came.length > 0))) };
}
const sumOf = (s) => { let a = 0x811c9dc5; for (let i = 0; i < s.length; i++) a = Math.imul(a ^ s.charCodeAt(i), 0x01000193); return a >>> 0; };
// A trail in few numbers, to keep with words that wait for their file, and back
const inRuns = (from) => { const runs = []; for (const q of from) { const x = q ?? -1, l = runs.length; if (l && (x < 0 ? runs[l - 2] === -1 : runs[l - 2] >= 0 && x === runs[l - 2] + runs[l - 1])) runs[l - 1]++; else runs.push(x < 0 ? -1 : x, 1); } return runs; };
const ofRuns = (runs) => { const from = []; for (let i = 0; i + 1 < runs.length; i += 2) for (let k = 0; k < runs[i + 1]; k++) from.push(runs[i] < 0 ? null : runs[i] + k); return from; };
export const packed = ({ from, or, cuts, gone, unsure }) => ({ runs: inRuns(from), or: [...or], cuts: cuts.map((c) => [...c.lines].map(([w, x]) => [w, inRuns(x.from), x.or.flatMap((o, i) => (o ? [[i, o]] : []))])), gone: [...gone], ...(unsure ? { unsure } : {}) });
export function unpacked({ runs, or, cuts = [], gone = [], unsure = false }, blocks, first) {
  const now = whole(leaves(blocks)), from = Int32Array.from(ofRuns(runs), (x) => x ?? -1);
  if (from.length !== now.text.length || !from.every((x, j) => x < 0 || (first.text[x] === now.text[j] && first.pics.get(x) === now.pics.get(j)))) return null;
  return { ...now, from, or: new Map(or), cuts: cuts.map((c) => ({ size: c.reduce((n, [w]) => n + w.length, 0), lines: new Map(c.map(([w, ids, o]) => { const more = []; for (const [i, l] of o) more[i] = l; return [w, { from: ofRuns(ids), or: more }]; })) })), gone: new Set(gone), past: [], unsure };
}
// Which old letter each new one is, as far as they stand in the same order (null: typed, or from another place)
function traced(a, b) {
  const at = new Map(a.flatMap((l, i) => (l.id === null || l.id === undefined ? [] : [[l.id, i]]))), out = Array(b.length).fill(null), pairs = b.flatMap((l, j) => (at.has(l.id) ? [[j, at.get(l.id)]] : []));
  for (const [j, i] of rising(pairs)) out[j] = i;
  return out;
}
const WORD = /[\p{L}\p{N}\ufffc\ud800-\udfff]/u;

// ---- a paragraph of the file ----
// A unit: { root, nodes } the file's own nodes that hold a paragraph's words (root: the element they stand in)
const up = (el, names, root = null) => { let e = el; while (e && e !== root && !names.includes(e.localName)) e = e.parentNode?.nodeType === 1 ? e.parentNode : null; return e === root ? null : e; };
const inside = (el, names) => !!up(el.parentNode?.nodeType === 1 ? el.parentNode : null, names);
const blank = (x) => /\s/.test(x.ch) || !!x.pic;
// Which piece of the file each letter of the old block is; null when they don't match
function placed(old, items) {
  const pics = old.some((l) => l.pic);
  if (pics && old.filter((l) => l.pic).length !== items.filter((x) => x.pic).length) return null;
  const out = [];
  let j = 0;
  for (let i = 0; i < old.length;) {
    const it = items[j], l = old[i];
    if (!it) return null;
    if (it.end) { j++; continue; }
    if (it.note) {
      const m = /^\[\d+\]/.exec(old.slice(i, i + 8).map((x) => x.ch).join(""));
      if (!m) return null;
      for (let k = 0; k < m[0].length; k++) out.push(it);
      i += m[0].length; j++;
    } else if (it.sym) { // (a letter of a sign font: one or two in the note, or none where it has no such sign)
      const n = l.pic || blank(l) || l.ch === items[j + 1]?.ch ? 0 : /[\ud800-\udbff]/.test(l.ch) ? 2 : 1;
      for (let k = 0; k < n; k++) out.push(it);
      i += n; j++;
    } else if (l.pic ? it.pic : !it.pic && (it.ch === l.ch || (/\s/.test(it.ch) && /\s/.test(l.ch)))) { out.push(it); i++; j++; } else if (blank(it)) j++; else return null;
  }
  return items.slice(j).every((x) => x.sym || blank(x)) ? out : null;
}
const found = (unit, b, ctx) => placed(letters(b.runs), ctx.items(unit)) ?? complex("words not found");
const KEEP_WHOLE = ["sdt", "sdtContent", "fldSimple", "note", "annotation", "frame", "text-box"];
const IDS = ["id", "xml:id", "w14:paraId", "w14:textId", "value", "text:start-value"];
// an element with nothing in it, like another: its look, not its name
const like = (el) => { const e = el.cloneNode(false); for (const a of IDS) e.removeAttribute(a); return e; };
// The place in an element right after a letter: what holds it is cut in two there, each half with the same look
function cut(root, it, ctx) {
  let at = it.node ?? it.el;
  if (it.node && it.off + 1 < it.node.length) it.node.splitText(it.off + 1);
  while (at.parentNode !== root) {
    const over = at.parentNode;
    if (!over || KEEP_WHOLE.includes(over.localName)) complex("inside a piece that stays whole");
    if (at.nextSibling) {
      const half = like(over), look = ctx.look?.(over);
      if (look) half.append(look.cloneNode(true));
      while (at.nextSibling) half.append(at.nextSibling);
      over.after(half);
    }
    at = over;
  }
  return at.nextSibling;
}
// Takes letters out of the file, and what held nothing else (an empty run, link or field) with them
function takeOut(unit, gone, ctx) {
  const by = new Map();
  for (const it of gone) if (it.node) by.set(it.node, (by.get(it.node) ?? new Set()).add(it.off)); else it.el.remove();
  for (const [node, off] of by) node.nodeValue = [...Array(node.length).keys()].map((i) => (off.has(i) ? "" : node.nodeValue[i])).join("");
  return [...by.keys()].filter((n) => !n.nodeValue);
}
function patchWords(unit, was, now, ctx) {
  const a = letters(was.runs), b = letters(now.runs);
  if (a.length === b.length && a.every((l, i) => sameLetter(l, b[i]) && l.k === b[i].k)) return;
  const from = traced(a, b);
  let map = found(unit, was, ctx), stale = a.length + 1;
  // (a footnote's sign, [1], is one thing: there as a whole, or gone)
  const at = new Map(from.map((x, j) => [x, j]));
  map.forEach((it, i) => { if ((it.note || it.sym) && !at.has(i)) map.forEach((x, k) => { if (x === it && at.has(k)) from[at.get(k)] = null; }); });
  const jobs = [], pairs = pairsOf(from), alike = (x, y) => x.node === y.node || (x.node.parentNode === y.node.parentNode && ctx.sign(x) === ctx.sign(y));
  for (const h of between(pairs, a.length, b.length)) jobs.push([...h, false]);
  // (only the look of some words: each piece of the file by itself, so each keeps the rest of its own look)
  for (const [x, j] of pairs) {
    if (a[x].k === b[j].k || !map[x].node) continue;
    const l = jobs.at(-1);
    if (l?.[4] && l[1] === x && l[3] === j && alike(map[l[0]], map[x]) && a[l[0]].k === a[x].k && b[l[2]].k === b[j].k) { l[1]++; l[3]++; } else jobs.push([x, x + 1, j, j + 1, true]);
  }
  // (from the last to the first, so the places of the ones before stay right)
  jobs.sort((x, y) => y[0] - x[0] || y[2] - x[2]);
  const empty = [];
  // (a line of words among other things, as in a list's item: what is cut in two or put in belongs to it as well)
  const line = !unit.nodes ? null : unit.nodes.length ? [unit.nodes[0].previousSibling, unit.nodes.at(-1).nextSibling] : [null, null];
  const again = () => { if (!line) return; unit.nodes = []; for (let e = line[0] ? line[0].nextSibling : unit.root.firstChild; e && e !== line[1]; e = e.nextSibling) unit.nodes.push(e); };
  for (const [i0, i1, j0, j1, look] of jobs) {
    if (i1 === stale) map = placed([...a.slice(0, i1), ...b.slice(j1)], ctx.items(unit)) ?? complex("words not found");
    stale = i0;
    const gone = map.slice(i0, i1), mid = b.slice(j0, j1), k = mid[0]?.k;
    const plain = !look && mid.length && mid.every((l) => !l.pic && l.ch !== "\n" && l.k === k);
    const fits = (i) => a[i] && a[i].k === k && map[i]?.node;
    const brought = mid.map((l) => ctx.origin?.get(l.id)), asBeside = (it) => brought.every((o) => !o || (o[0].node && ctx.sign(o[0]) === ctx.sign(it)));
    let put = !plain ? null : gone.length && fits(i0) ? [map[i0], 0] : i0 && fits(i0 - 1) ? [map[i0 - 1], 1] : fits(i1) ? [map[i1], 0] : null;
    if (put && !asBeside(put[0])) put = null;
    if (put) {
      const [it, more] = put, t = it.node.nodeValue, words = mid.map((l) => l.ch).join(""), here = it.off + more;
      it.node.nodeValue = t.slice(0, here) + words + t.slice(here);
      for (const g of new Set(gone)) if (g.node === it.node && g.off >= here) g.off += words.length;
    } else if (mid.length) {
      ctx.check = true;
      const last = gone.at(-1), beside = last ?? map[i0 - 1] ?? null, near = gone.find((x) => x.node) ?? map[i0 - 1] ?? map[i1] ?? null, l = gone.length ? a[i0] : a[i0 - 1] ?? a[i1] ?? null;
      const same = mid.every((x) => (x.r.href ?? "") === (l?.r.href ?? "")), hold = beside ? ctx.holder(beside, same, unit.root) : unit.root;
      // (words from another place bring their own look)
      const parts = []; mid.forEach((x, i) => { const o = brought[i], p = parts.at(-1); if (p && !p.o === !o && (!o || (p.o[1].k === o[1].k && ctx.sign(p.o[0]) === ctx.sign(o[0])))) p.ls.push(x); else parts.push({ o, ls: [x] }); });
      const nodes = parts.flatMap(({ o, ls }) => ctx.inline(runsOf(ls), o?.[0] ?? near, o?.[1] ?? l, hold, o ? { same } : null));
      if (beside) { const at = cut(hold, beside, ctx), next = ctx.past ? ctx.past(at, beside, same) : at; for (const n of nodes) hold.insertBefore(n, next); } else ctx.start(unit, nodes);
    }
    if (gone.some((g) => !g.node)) ctx.check = true;
    empty.push(...takeOut(unit, gone, ctx));
    again();
  }
  ctx.hollow(unit, empty);
  ctx.touched?.(unit);
}

// ---- paragraphs cut in two, put together, moved ----
// Each piece is the file's own: { ...the old block, runs, src: its unit, of: the block as it was read }
function splitAt(piece, k, n, ctx) {
  const unit = ctx.units[piece.src] ?? complex("a piece not found"), ls = letters(piece.runs), map = found(unit, piece, ctx);
  if (map[k - 1] === map[k]) complex("inside one sign");
  const made = ctx.split(unit, map[k - 1], n);
  ctx.touched?.(unit); ctx.touched?.(made);
  ctx.units.push(made);
  piece.runs = runsOf(ls.slice(0, k));
  return { ...piece, runs: runsOf(ls.slice(k)), src: ctx.units.length - 1, ...(n.cont && piece.kind === "li" ? { cont: true } : {}) };
}
function joinTo(one, two, ctx) {
  const u = ctx.units[one.src], v = ctx.units[two.src];
  if (!u || !v) complex("a piece not found");
  // (spaces at the seam that the note doesn't show)
  const a = ctx.items(u), b = ctx.items(v), same = (s) => (t) => s && (s.node ? s.node === t.node && s.off === t.off : s.el === t.el), x = one.runs.length ? a.findLastIndex(same(found(u, one, ctx).at(-1))) : -1, y = two.runs.length ? b.findIndex(same(found(v, two, ctx)[0])) : b.length;
  takeOut(u, a.slice(x + 1).filter((it) => !it.pic), ctx);
  takeOut(v, b.slice(0, Math.max(0, y)).filter((it) => !it.pic), ctx);
  ctx.join(u, v, textual(one) === textual(two));
  ctx.touched?.(u);
  one.runs = [...one.runs, ...two.runs];
}
// A stretch where old and new differ: which old pieces each new one is made of. out gets [piece of the file | null, new | null]
function matched(X, Y, ctx, out) {
  const tx = X.filter(isTable), ty = Y.filter(isTable);
  if (tx.length && ty.length) { // (a table goes with a table, in order, and the text between them by itself)
    let i = 0, j = 0;
    for (const n of ty) {
      const hit = X.findIndex((o, k) => k >= i && isTable(o) && (tx.length === ty.length || close(wordsOf(o), wordsOf(n)))), at = Y.indexOf(n);
      if (hit < 0) continue;
      matched(X.slice(i, hit), Y.slice(j, at), ctx, out); out.push([X[hit], n]); i = hit + 1; j = at + 1;
    }
    if (i) { matched(X.slice(i), Y.slice(j), ctx, out); return; }
  }
  for (const t of tx) out.push([t, null]);
  const xs = X.filter((b) => !isTable(b)), ys = Y.filter((b) => !isTable(b));
  const flat = (bs) => { const ls = [], at = []; bs.forEach((b, i) => { if (i) { ls.push({ ch: SEP }); at.push([-1, 0]); } letters(b.runs).forEach((l, k) => { ls.push(l); at.push([i, k]); }); }); return { ls, at }; };
  const a = flat(xs), b = flat(ys), size = (bl) => letters(bl.runs).filter((l) => l.pic || /\S/.test(l.ch)).length, sx = xs.map(size), sy = ys.map(size), count = new Map();
  const from = xs.length && ys.length ? traced(a.ls, b.ls) : [];
  const ends = (f) => { const first = new Map(), last = new Map(); f.ls.forEach((l, q) => { const [i] = f.at[q]; if (i < 0 || !/\S/.test(l.ch)) return; if (!first.has(i)) first.set(i, q); last.set(i, q); }); return { first, last }; }, ea = ends(a), eb = ends(b);
  // (n: how many letters of an old piece are in a new one; words: whether there's a word among them; end: they are the
  // first or the last of both, as when a stretch over two paragraphs is taken out, or some are pasted into one; run: so many in a row)
  from.forEach((x, q) => {
    const i = x === null ? -1 : a.at[x][0], j = b.at[q][0];
    if (i < 0 || j < 0 || !/\S/.test(b.ls[q].ch)) return;
    const k = `${i} ${j}`, c = count.get(k) ?? { n: 0, words: false, end: false, run: 0, now: 0, at: null };
    c.n++; c.words ||= WORD.test(b.ls[q].ch); c.end ||= (ea.first.get(i) === x && eb.first.get(j) === q) || (ea.last.get(i) === x && eb.last.get(j) === q);
    c.now = c.at && c.at[0] === x - 1 && c.at[1] === q - 1 ? c.now + 1 : 1; c.at = [x, q]; c.run = Math.max(c.run, c.now);
    count.set(k, c);
  });
  const kin = (i, j) => { const c = count.get(`${i} ${j}`); return !!c && (c.n * 2 >= Math.max(1, Math.min(sx[i], sy[j])) || (c.words && (c.end || c.run > 7))); };
  // each new piece's letters in the old: the first and the last
  const spans = ys.map(() => null);
  from.forEach((x, q) => { if (x === null) return; const [i, k] = a.at[x], [j, l] = b.at[q]; if (i < 0 || j < 0 || !kin(i, j)) return; spans[j] = { first: spans[j]?.first ?? [i, k, l], last: [i, k, l] }; });
  const kept = new Map(), linked = spans.flatMap((s, j) => (s ? [j] : [])), olds = new Map();
  const use = (i) => { if (!olds.has(i)) olds.set(i, { piece: { ...xs[i], of: xs[i] }, cut: 0 }); return olds.get(i); };
  for (let q = 0; q < linked.length; q++) {
    const j = linked[q], { first, last } = spans[j], next = spans[linked[q + 1]], mine = [];
    for (let i = first[0]; i <= last[0]; i++) if (kin(i, j)) mine.push(i);
    // (the next new piece begins in the same old one: it's cut there)
    for (const i of mine) {
      const o = use(i);
      if (i === last[0] && next?.first[0] === i) {
        const k = last[2] < letters(ys[j].runs).length - 1 && !next.first[2] ? next.first[1] : last[1] + 1;
        o.rest = splitAt(o.piece, k - o.cut, ys[linked[q + 1]], ctx); o.cut = k;
      }
      const got = o.piece;
      if (o.rest) { o.piece = o.rest; o.rest = null; }
      if (kept.has(j)) joinTo(kept.get(j), got, ctx); else kept.set(j, got);
    }
  }
  let done = 0;
  const gone = (to) => { for (; done < to; done++) if (!olds.has(done)) out.push([xs[done], null]); };
  for (const n of Y) { const j = ys.indexOf(n); if (j >= 0 && kept.has(j)) { gone(spans[j].first[0]); out.push([kept.get(j), n]); } else out.push([null, n]); }
  gone(xs.length);
}
// (the same words, and the same ones: two lines that say the same are still two)
const idsOf = (b) => leaves([b]).flatMap((x) => letters(x.runs)).filter((l) => l.id !== null && /\S/.test(l.ch)).map((l) => l.id), firstId = (b) => { for (const x of leaves([b])) for (const r of x.runs) for (let i = 0; i < (r.ids?.length ?? 0); i++) if (r.ids[i] >= 0 && (r.pic || /\S/.test(r.text[i]))) return r.ids[i]; return null; }, ownKey = (b) => `${firstId(b) ?? ""} ${keyOf(b)}`;
// (an old paragraph, and the one the note has now: nothing was done to it. from: the place of its first letter)
const untouched = (o, n, from) => { if (keyOf(o) !== keyOf(n)) return false; let x = from; for (const r of n.runs) { if (r.or) return false; const k = r.pic ? 1 : r.text.length; if (r.ids?.length !== k) return false; for (let i = 0; i < k; i++) if (r.ids[i] !== x++) return false; } return true; };
function paired(olds, news, ctx) {
  const like = (o, n) => firstId(o) === firstId(n) && keyOf(o) === keyOf(n), most = Math.min(olds.length, news.length); let p = 0, s = 0;
  while (p < most && like(olds[p], news[p])) p++; while (s < most - p && like(olds[olds.length - 1 - s], news[news.length - 1 - s])) s++;
  const as = (from, to, by) => olds.slice(from, to).map((o, i) => [o, news[from + by + i]]);
  const pairs = [...as(0, p, 0), ...lined(olds.slice(p, olds.length - s), news.slice(p, news.length - s), ownKey, (x, y, out) => matched(x, y, ctx, out)), ...as(olds.length - s, olds.length, news.length - olds.length)], moved = new Set();
  // what went from one place and came in another is the same piece, moved
  const gone = pairs.filter(([, n]) => !n), fresh = pairs.filter(([o, n]) => !o && wordsOf(n).trim());
  if (gone.length && fresh.length) {
    const by = new Map(gone.flatMap((g, k) => idsOf(g[0]).map((x) => [x, k])));
    for (const f of fresh) {
      const n = new Map(), ids = idsOf(f[1]);
      for (const x of ids) if (by.has(x)) n.set(by.get(x), (n.get(by.get(x)) ?? 0) + 1);
      const [k, most] = [...n].sort((x, y) => y[1] - x[1])[0] ?? [], g = gone[k];
      if (!g || moved.has(g) || isTable(g[0]) !== isTable(f[1]) || (isTable(f[1]) ? ownKey(g[0]) !== ownKey(f[1]) : most * 2 < Math.min(wordsOf(f[1]).replace(/\s/g, "").length, idsOf(g[0]).length))) continue;
      moved.add(g); f[1] = { ...f[1], from: g[0] };
    }
  }
  // what was written in the place of another takes that one's place in the file
  const out = [];
  for (let i = 0; i < pairs.length;) {
    if (pairs[i][0] && pairs[i][1]) { out.push(pairs[i++]); continue; }
    const os = [], rest = [], ns = [];
    for (; i < pairs.length && !(pairs[i][0] && pairs[i][1]); i++) { const x = pairs[i]; if (x[1]) ns.push(x[1]); else (moved.has(x) || isTable(x[0]) ? rest : os).push(x[0]); }
    const free = ns.filter((n) => !n.from && !isTable(n)), said = free.filter((n) => wordsOf(n).trim()), into = new Map((said.length ? said : free).slice(0, os.length).map((n, k) => [n, os[k]]));
    for (const n of ns) out.push([into.get(n) ?? null, n]);
    for (const o of [...os.slice(into.size), ...rest]) out.push([o, null]);
  }
  return out;
}

// ---- the whole text ----
const tableOf = (b, ctx) => { const src = b.rows.flat().flatMap((c) => c.blocks).find((x) => x.src !== undefined)?.src; return src === undefined ? complex("a table not found") : up(ctx.units[src].root, ["tbl", "table"]); };
const placeOf = (b, ctx) => (b.kind === "table" ? tableOf(b, ctx) : b.src === undefined ? complex("a piece not found") : ctx.units[b.src].root);
const kids = (el, names) => [...el.children].flatMap((c) => (names.includes(c.localName) ? [c] : ["thead", "tbody", "tfoot", "table-header-rows", "table-rows", "table-row-group"].includes(c.localName) ? kids(c, names) : []));
// Where the file has the letters that stand in another place now: [the piece of the file, the letter], by where they come from
function originsOf(olds, news, ctx) {
  const O = leaves(olds), starts = [], out = new Map(), need = new Set(); let all = 0, stay = true;
  for (const b of O) { starts.push(all); all += leafOf(b).text.length + 1; }
  const homeOf = (id) => { let lo = 0, hi = starts.length; while (lo < hi) { const c = (lo + hi) >> 1; if (starts[c] <= id) lo = c + 1; else hi = c; } return lo - 1; };
  for (const b of leaves(news)) {
    const mine = new Set(); let last = -1, from = 0, to = -1;
    for (const r of b.runs) for (const x of r.ids ?? []) { if (x < 0) continue; if (x < from || x >= to) { const h = homeOf(x); stay &&= !mine.size; mine.add(h); from = starts[h]; to = starts[h + 1] ?? all; } stay &&= x > last; last = x; }
    for (const h of mine) if (mine.size > 1 || !untouched(O[h], b, starts[h])) need.add(h);
  }
  // (a copy of each with what holds it, as it is now: the piece itself may be changed or gone by the time it's needed)
  const copies = new Map(), copy = (node, root) => { if (node.parentNode === root) return node; const own = node.cloneNode(true); let c = own; for (let e = node.parentNode; e && e !== root; e = e.parentNode) { const k = like(e), look = ctx.look?.(e); if (look) k.append(look.cloneNode(true)); k.append(c); c = k; } return own; };
  const as = (it, root) => { if (!it.node) return it; if (!copies.has(it.node)) copies.set(it.node, copy(it.node, root)); return { ...it, node: copies.get(it.node) }; };
  if (!stay) for (const h of need) if (O[h].src !== undefined) { const b = O[h], u = ctx.units[b.src], ls = letters(b.runs); placed(ls, ctx.items(u))?.forEach((it, i) => out.set(ls[i].id, [as(it, u.root), ls[i]])); }
  return out;
}
function patchBlocks(olds, news, ctx) {
  ctx.origin ??= originsOf(olds, news, ctx);
  // (an empty line that isn't in the file, as in one with no words yet: what is written there is new.
  // An item moved to another depth or kind of list, where lists stand one in the other: taken out and put in anew)
  const pairs = paired(olds, news, ctx).flatMap(([o, n]) => (o && n && !isTable(o) && o.src === undefined && !wordsOf(o).trim() && keyOf(o) !== keyOf(n) ? [[null, n]] : o && n && ctx.moves?.(o, n) ? [[null, { ...n, from: o }], [o, null]] : [[o, n]])), drop = [];
  let prev = null, last = null; // (last: the last piece whose place in the file is known)
  for (let i = 0; i < pairs.length; i++) {
    const [o, n] = pairs[i];
    if (!n && o.src === undefined && !wordsOf(o).trim() && !isTable(o)) continue;
    if (!o || !n || o.of || shape(o) !== shape(n)) ctx.check = true;
    if (!n) { if (o.kind === "table") { const t = tableOf(o, ctx); drop.push(() => t.remove()); } else { if (o.src === undefined) complex("a piece not found"); drop.push(() => ctx.remove(ctx.units[o.src], o)); } continue; }
    if (!o) {
      const batch = [n];
      while (pairs[i + 1] && !pairs[i + 1][0]) { batch.push(pairs[++i][1]); }
      // (the pieces on both sides, or the nearest ones that are known in the file: those are no part of its list)
      const known = (x) => x && (x.el || x.src !== undefined || (x.kind === "table" && x.rows.flat().some((c) => c.blocks.some((y) => y.src !== undefined)))), far = (x) => (x?.kind === "li" ? { ...x, kind: "p" } : x ?? null);
      const after = pairs.slice(i + 1).map((x) => x[1] && x[0]).filter(Boolean);
      const next = known(after[0]) ? after[0] : far(after.find(known));
      const before = known(prev) ? prev : known(after[0]) ? null : far(last);
      const at = (prev ?? last)?.of ?? prev ?? last;
      const made = joined(batch);
      prev = last = { ...ctx.insert(made, before, next, olds), of: olds.includes(at) ? at : undefined };
      continue;
    }
    if (keyOf(o) !== keyOf(n)) {
      if (n.kind === "table") patchTable(o, n, ctx);
      else {
        if (o.src === undefined) complex("a piece not found");
        if (shape(o) !== shape(n)) ctx.turn(ctx.units[o.src], o, n, olds);
        patchWords(ctx.units[o.src], o, n, ctx);
      }
    }
    prev = o;
    if (o.kind === "table" ? o.rows.flat().some((c) => c.blocks.some((y) => y.src !== undefined)) : o.src !== undefined) last = o;
  }
  drop.forEach((f) => f());
}
const CELLS = ["tc", "td", "th", "table-cell"];
// Rows, or columns, of two tables beside each other: each is its words in every cell
function beside(olds, news, key, words) {
  const same = (x, y) => { const a = words(x), b = words(y); return a.some((c, i) => c && c === b[i]) || close(a.join(" "), b.join(" ")); };
  return lined(olds, news, key, (x, y, out) => {
    let at = 0;
    for (const r of y) { const hit = x.findIndex((q, i) => i >= at && same(q, r)); if (hit < 0) { out.push([null, r]); continue; } for (; at < hit; at++) out.push([x[at], null]); out.push([x[at++], r]); }
    for (; at < x.length; at++) out.push([x[at], null]);
  });
}
const cellKey = (c) => JSON.stringify(c.blocks.map(keyOf)), cellWords = (c) => c.blocks.map(wordsOf).join();
function patchTable(o, n, ctx) {
  ctx.check = true;
  const wide = o.rows[0]?.length, now = n.rows[0]?.length;
  if (o.rows.length === n.rows.length && o.rows.every((r, i) => r.length === n.rows[i].length)) {
    o.rows.forEach((r, i) => r.forEach((c, j) => patchBlocks(c.blocks, n.rows[i][j].blocks, ctx)));
    return;
  }
  const t = tableOf(o, ctx) ?? complex("a table not found"), trs = kids(t, ["tr", "table-row"]), filled = (c, blocks) => { [...c.childNodes].forEach((x) => x.localName !== "tcPr" && x.remove()); c.removeAttribute("id"); c.append(...ctx.make(blocks)); };
  if (trs.length !== o.rows.length || !o.rows.every((r) => r.length === wide) || !n.rows.every((r) => r.length === now) || !trs.every((r) => kids(r, CELLS).length === wide)) complex("a table of another shape");
  if (now !== wide) { // (columns put in or taken out)
    const spans = /^(gridSpan|vMerge|colspan|rowspan|number-(columns|rows)-(spanned|repeated))$/;
    if (o.rows.length !== n.rows.length || !wide || !now || trs.some((r) => kids(r, [...CELLS, "covered-table-cell"]).some((c) => c.localName === "covered-table-cell" || [...c.attributes, ...(w(c, "tcPr")?.children ?? [])].some((x) => spans.test(x.localName))))) complex("a table of another shape");
    const cols = (rows, k) => Array.from({ length: k }, (_, j) => rows.map((r) => r[j])), a = cols(o.rows, wide), b = cols(n.rows, now);
    const list = beside(a, b, (c) => c.map(cellKey).join("\u0001"), (c) => c.map(cellWords)), els = trs.map((r) => kids(r, CELLS)), cells = els.map(() => null), drop = [];
    let at = -1; // (the last column of the file that was passed)
    for (const [x, y] of list) {
      if (x) at = a.indexOf(x);
      if (x && y) x.forEach((c, i) => { patchBlocks(c.blocks, y[i].blocks, ctx); cells[i] = els[i][at]; });
      else if (x) { const k = at; drop.push(k); } else {
        els.forEach((row, i) => { const near = cells[i] ?? row[0], c = near.cloneNode(true); filled(c, y[i].blocks); if (cells[i]) cells[i].after(c); else row[0].before(c); cells[i] = c; });
        ctx.column(t, Math.max(0, at), true);
      }
    }
    for (const k of drop.reverse()) { els.forEach((row) => row[k].remove()); ctx.column(t, k, false); }
    return;
  }
  const el = new Map(o.rows.map((r, i) => [r, trs[i]]));
  let last = null;
  const drop = [];
  for (const [a, b] of beside(o.rows, n.rows, (r) => JSON.stringify(r.map(cellKey)), (r) => r.map(cellWords))) {
    if (!b) { drop.push(el.get(a)); continue; }
    if (a) { a.forEach((c, j) => patchBlocks(c.blocks, b[j].blocks, ctx)); last = el.get(a); continue; }
    const row = (last ?? trs[0]).cloneNode(true);
    kids(row, CELLS).forEach((c, j) => filled(c, b[j].blocks));
    if (last) last.after(row); else trs[0].before(row);
    last = row;
  }
  drop.forEach((r) => r.remove());
}
// A column of a file's table, where it says so beside its rows: one more like it, or one less (repeat: it counts for several)
function columnIn(cols, at, more, repeat = null) {
  const times = (c) => Number(repeat?.(c) ?? 1) || 1;
  for (const c of cols) {
    if (at >= times(c)) { at -= times(c); continue; }
    if (times(c) > 1) repeat(c, times(c) + (more ? 1 : -1)); else if (more) c.after(c.cloneNode(true)); else c.remove();
    return;
  }
}
export const sameBlocks = (a, b) => a.length === b.length && a.every((x, i) => keyOf(x) === keyOf(b[i]));
// The pictures in the blocks that aren't in the file as they are
export function newPictures(olds, news) {
  const have = new Set(olds.map(keyOf)), out = new Set(), look = (b) => (b.kind === "table" ? b.rows.flat().forEach((c) => c.blocks.forEach(look)) : b.runs.forEach((r) => r.pic && out.add(r.pic)));
  news.filter((b) => !have.has(keyOf(b))).forEach(look);
  return out;
}
// A text's shape, words and the looks every kind of document keeps, to see that a change came out as it was written
// (nothing empty: Word's aren't shown)
const PLAIN = ["b", "i", "u", "s", "sup", "sub", "href"];
const looksIn = (runs) => { const out = []; for (const r of runs) { const k = PLAIN.map((x) => r[x] || "").join("|"), t = r.pic ? "\ufffc" : r.text.replace(/\s+/g, ""); if (!t) continue; if (out.at(-1)?.[0] === k) out.at(-1)[1] += t.length; else out.push([k, t.length]); } return out; };
export const outline = (blocks) => JSON.stringify(joined(blocks).map((b) => (b.kind === "table" ? { rows: b.rows.map((r) => r.map((c) => outline(c.blocks))) } : [b.kind === "li" ? `${b.list} ${b.depth}` : b.kind, b.runs.map((x) => x.text).join("").replace(/\s+/g, " ").trim(), looksIn(b.runs)])).filter((x) => "rows" in x || x[1] !== ""));
// Runs the change; what can't be placed is written anew as a whole, on a fresh copy (ctx() makes one)
const anew = (c, news) => { c.whole(news); c.lost = true; c.check = false; return c; };
async function patched(ctx, olds, news, all) {
  let c = await ctx();
  if (all) return anew(c, news);
  try { patchBlocks(olds, news, c); } catch (e) { console[e instanceof Complex ? "debug" : "warn"]("linked file, not placed:", e.message); c = anew(await ctx(), news); }
  return c;
}
const nearest = (olds, like, at) => { const i = Math.max(0, olds.indexOf(at?.of ?? at)); return olds.filter((o) => o.src !== undefined && like(o)).sort((x, y) => Math.abs(olds.indexOf(x) - i) - Math.abs(olds.indexOf(y) - i))[0] ?? null; };

// ---- Word ----
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PKG = "http://schemas.openxmlformats.org/package/2006/";
const w = (el, name) => [...el.children].find((c) => c.localName === name && c.namespaceURI === W) ?? null;
const val = (el) => el?.getAttributeNS(W, "val") ?? null;
const parse = (s) => { const d = new DOMParser().parseFromString(s, "application/xml"); return d.getElementsByTagName("parsererror").length ? null : d; };
const pieces = (s, doc, ns) => [...parse(`<x ${ns}>${s}</x>`).documentElement.childNodes].map((n) => doc.importNode(n, true));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const written = (doc) => HEAD + clean(new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, ""));
const HIDDEN = ["del", "moveFrom", "txbxContent", "Fallback", "delText", "instrText"];
function docxItems({ root }) {
  const out = [], take = (el) => {
    for (const c of el.children) {
      const t = c.localName;
      if (HIDDEN.includes(t) || t === "pPr" || t === "rPr") continue;
      if (t === "t") { if (c.firstChild) { c.normalize(); c.textContent.split("").forEach((ch, off) => out.push({ ch, node: c.firstChild, off })); } }
      else if (t === "drawing" || t === "pict" || t === "object") out.push({ ch: "\ufffc", pic: true, el: c });
      // (a picture with a stand-in for older programs is one picture)
      else if (t === "AlternateContent" && ["drawing", "pict", "object"].some((x) => [...c.getElementsByTagName("*")].some((e) => e.localName === x && !inside(e, HIDDEN)))) out.push({ ch: "\ufffc", pic: true, el: c });
      else if (t === "br" || t === "cr") out.push({ ch: "\n", el: c });
      else if (t === "tab") out.push({ ch: "\t", el: c });
      else if (t === "noBreakHyphen") out.push({ ch: "\u2011", el: c });
      else if (t === "softHyphen") out.push({ ch: "\u00ad", el: c });
      else if (t === "sym") out.push({ ch: "\u2022", sym: true, el: c });
      else if (t === "footnoteReference" || t === "endnoteReference") out.push({ ch: "[", note: true, el: c });
      else take(c);
    }
  };
  take(root);
  return out;
}
export function docxUnits(doc) {
  const ps = [...doc.getElementsByTagNameNS(W, "p")].filter((p) => !inside(p, HIDDEN));
  // (an empty paragraph isn't shown, but an empty cell is)
  const shown = (p) => { for (const c of p.children) { const t = c.localName; if (HIDDEN.includes(t) || t === "pPr" || t === "rPr" || t === "br" || t === "cr" || t === "tab") continue; if (t === "t" ? c.textContent.trim() : ["drawing", "pict", "object", "AlternateContent", "noBreakHyphen", "softHyphen", "sym", "footnoteReference", "endnoteReference"].includes(t) ? docxItems({ root: p }).some((x) => x.ch.trim()) : shown(c)) return true; } return false; };
  return ps.filter((p) => shown(p) || (p.parentNode.localName === "tc" && p === w(p.parentNode, "p") && ![...p.parentNode.getElementsByTagNameNS(W, "p")].some(shown))).map((root) => ({ root }));
}
// The kind and number of each list paragraph: what Word counts by itself isn't written in the text
export function docxNumbering(numbering, styles) {
  const abs = new Map(), nums = new Map(), byStyle = new Map(), counts = new Map();
  for (const a of numbering?.getElementsByTagNameNS(W, "abstractNum") ?? []) abs.set(a.getAttributeNS(W, "abstractNumId"), new Map([...a.children].filter((l) => l.localName === "lvl").map((l) => [Number(l.getAttributeNS(W, "ilvl")), { fmt: val(w(l, "numFmt")), sign: val(w(l, "lvlText")) ?? "", start: Number(val(w(l, "start")) ?? 1) }])));
  for (const n of numbering?.getElementsByTagNameNS(W, "num") ?? []) nums.set(n.getAttributeNS(W, "numId"), { lv: abs.get(val(w(n, "abstractNumId"))), of: val(w(n, "abstractNumId")), over: new Map([...n.children].filter((o) => o.localName === "lvlOverride" && w(o, "startOverride")).map((o) => [Number(o.getAttributeNS(W, "ilvl")), Number(val(w(o, "startOverride")))])) });
  for (const st of styles?.getElementsByTagNameNS(W, "style") ?? []) { const pr = w(st, "pPr"), np = pr && w(pr, "numPr"); if (np) byStyle.set(st.getAttributeNS(W, "styleId"), np); }
  const begun = new Set();
  return (p) => {
    const pr = w(p, "pPr"), own = pr && w(pr, "numPr"), from = own ?? byStyle.get(val(pr && w(pr, "pStyle")));
    const id = from && val(w(from, "numId")), l = Number((from && val(w(from, "ilvl"))) ?? 0), num = nums.get(id), lv = num?.lv?.get(l);
    if (!lv) return null;
    if (lv.fmt === "bullet" || lv.fmt === "none") return { list: lv.sign === "☐" ? "todo" : /[☑☒✓✔]/.test(lv.sign) ? "done" : "ul" };
    // (lists of one abstract list count on together; a numbering with its own first number starts there)
    const at = `${num.of} `;
    if (num.over.has(l) && !begun.has(`${id} ${l}`)) counts.set(at + l, num.over.get(l) - 1);
    begun.add(`${id} ${l}`);
    const n = (counts.get(at + l) ?? lv.start - 1) + 1;
    counts.set(at + l, n);
    for (let d = l + 1; d < 9; d++) counts.delete(at + d);
    return { list: "ol", n };
  };
}
const PROPS = ["rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike", "dstrike", "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid", "vanish", "webHidden", "color", "spacing", "w", "kern", "position", "sz", "szCs", "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign", "rtl", "cs", "em", "lang"];
// A paragraph's own settings stand in this order
const PARA = ["pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl", "numPr", "suppressLineNumbers", "pBdr", "shd", "tabs", "suppressAutoHyphens", "kinsoku", "wordWrap", "overflowPunct", "topLinePunct", "autoSpaceDE", "autoSpaceDN", "bidi", "adjustRightInd", "snapToGrid", "spacing", "ind", "contextualSpacing", "mirrorIndents", "suppressOverlap", "jc", "textDirection", "textAlignment", "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange"];
const setting = (pr, el) => { w(pr, el.localName)?.remove(); pr.insertBefore(el, [...pr.children].find((x) => PARA.indexOf(x.localName) > PARA.indexOf(el.localName)) ?? null); };
const TRACKED = ["ins", "del", "moveFrom", "moveTo"];
const ENDS = /^(bookmark|commentRange|perm)(Start|End)$/;
// A paragraph's fields (a date, a contents list, a link): { whole: [{ runs, result }], half: the runs of one that begins or
// ends in another paragraph, begins: one of them is a beginning }
function fieldsOf(root) {
  const whole = [], half = [], open = [];
  for (const r of root.getElementsByTagNameNS(W, "r")) {
    const sign = w(r, "fldChar")?.getAttributeNS(W, "fldCharType"), f = open.at(-1);
    if (sign === "begin") open.push({ runs: [r], result: [], signs: [r] });
    else if (sign === "end") { if (f) { open.pop(); f.runs.push(r); whole.push(f); if (open.length) { open.at(-1).runs.push(...f.runs); if (open.at(-1).sep) open.at(-1).result.push(...f.result); } } else half.push(r); }
    else if (sign) { if (f) { f.sep = true; f.runs.push(r); f.signs.push(r); } else half.push(r); }
    else if (f) { f.runs.push(r); if (f.sep) f.result.push(r); else f.signs.push(r); }
    else if (w(r, "instrText")) half.push(r);
  }
  return { whole, half: [...half, ...open.flatMap((f) => f.signs)], begins: open.length > 0 };
}
export async function patchDocx(bytes, olds, news, pics, mime, all = false) {
  const ctx = async () => {
    const zip = await JSZip.loadAsync(bytes), main = await zip.file("word/document.xml").async("string"), part = async (name) => { const f = zip.file(name); return f ? parse(await f.async("string")) : null; };
    const doc = parse(main), plain = written(doc), made = new Map();
    const rels = (await part("word/_rels/document.xml.rels")) ?? parse(`<Relationships xmlns="${PKG}relationships"/>`), types = await part("[Content_Types].xml");
    const ids = new Set([...rels.documentElement.children].map((r) => r.getAttribute("Id")));
    const rel = (type, target, outside = false) => {
      const key = type + target;
      if (made.has(key)) return made.get(key);
      let k = 1; while (ids.has(`rIdN${k}`)) k++;
      const id = `rIdN${k}`, r = rels.createElementNS(PKG + "relationships", "Relationship");
      r.setAttribute("Id", id); r.setAttribute("Type", `${R}/${type}`); r.setAttribute("Target", target); if (outside) r.setAttribute("TargetMode", "External");
      rels.documentElement.append(r); ids.add(id); made.set(key, id);
      return id;
    };
    const type = (name, attr, key, ct) => { if ([...types.documentElement.children].some((c) => c.getAttribute(attr)?.toLowerCase() === key.toLowerCase())) return; const c = types.createElementNS(PKG + "content-types", name); c.setAttribute(attr, key); c.setAttribute("ContentType", ct); types.documentElement[name === "Default" ? "prepend" : "append"](c); };
    // (the styles and the numbering of the file, and a new one of either where it has none)
    const file = async (kind, root) => { const r = [...rels.documentElement.children].find((x) => x.getAttribute("Type")?.endsWith(`/${kind}`)), name = r ? r.getAttribute("Target").replace(/^\/word\//, "").replace(/^\.\//, "") : `${kind}.xml`; return { name, known: !!r, doc: (await part(`word/${name}`)) ?? parse(`<w:${root} ${W_NS}/>`), used: false }; };
    const styles = await file("styles", "styles"), numbering = await file("numbering", "numbering");
    const styleId = (kind) => {
      const s = DOCX_STYLES[kind];
      if (!s) return null;
      const has = [...styles.doc.getElementsByTagNameNS(W, "style")].find((x) => val(w(x, "name"))?.toLowerCase() === s[1]);
      if (has) return has.getAttributeNS(W, "styleId");
      styles.used = true;
      const plain = base();
      styles.doc.documentElement.append(...pieces(plain ? s[2].replaceAll('"Normal"', `"${plain}"`) : s[2].replace(/<w:(basedOn|next) [^>]*>/g, ""), styles.doc, W_NS));
      return s[0];
    };
    const most = (name, attr) => Math.max(0, ...[...numbering.doc.getElementsByTagNameNS(W, name)].map((x) => Number(x.getAttributeNS(W, attr)) || 0)) + 1;
    const absFrom = most("abstractNum", "abstractNumId"), lists = docxNums(absFrom, most("num", "numId"));
    let picK = 9000;
    const env = { num: (b) => { numbering.used = true; return lists.num(b); }, style: styleId, link: (href) => { styleId("link"); return rel("hyperlink", href, true); },
      pic: (id) => { const p = pics.get(id); if (!p) { c.lost = true; return null; } zip.file(`word/media/notes-${id}.${p.ext}`, p.bytes); type("Default", "Extension", p.ext, p.type); return { rid: rel("image", `media/notes-${id}.${p.ext}`), k: ++picK, p }; } };
    const make = (blocks) => pieces(docxBlocks(blocks, env), doc, W_NS);
    const runOf = (x) => up(x?.node?.parentNode ?? x?.el ?? null, ["r"]);
    const inline = (runs, near, look, hold = null) => runs.flatMap((r0) => {
      const base = runOf(near), pr = base && w(base, "rPr");
      // (words of a link that stays the same stay in it)
      const kept = r0.href && r0.href === look?.r.href && !r0.pic, link = kept ? up(base, ["hyperlink"]) : null, r = kept ? { ...r0, href: undefined } : r0;
      const put = (nodes) => { if (!link || !hold || link.contains(hold)) return nodes; const l = link.cloneNode(false); l.append(...nodes); return [l]; };
      if (r.pic || !pr) return pieces(docxRun(r, env), doc, W_NS);
      const own = pieces(docxProps(r), doc, W_NS).filter((x) => x.nodeType === 1), over = new Set(own.map((x) => x.localName)), was = look?.r ?? {};
      const stay = [...pr.children].filter((x) => !over.has(x.localName) && !["b", "bCs", "i", "iCs", "strike", "u", "vertAlign"].includes(x.localName) && !(x.localName === "rStyle" && ["b", "i", "u", "s", "href", "code"].some((k) => !was[k] !== !r0[k]))).map((x) => x.cloneNode(true));
      const props = [...own, ...stay].sort((x, y) => PROPS.indexOf(x.localName) - PROPS.indexOf(y.localName)).map((x) => new XMLSerializer().serializeToString(x)).join("").replaceAll(` xmlns:w="${W}"`, "");
      return put(pieces(docxRun(r, env, props), doc, W_NS));
    });
    const body = w(doc.documentElement, "body");
    // (a text's spaces at its ends count only where it says so: the file's own words that don't are left that way)
    const edge = (x) => /^\s|\s$/.test(x.textContent) && !x.hasAttribute("xml:space"), tight = new Set([...doc.getElementsByTagNameNS(W, "t")].filter(edge));
    const props = (root) => { let pr = w(root, "pPr"); if (!pr) { pr = doc.createElementNS(W, "w:pPr"); root.prepend(pr); } return pr; };
    const on = (x) => !!x && !["0", "false", "off"].includes(val(x));
    const styleOf = (id) => [...styles.doc.getElementsByTagNameNS(W, "style")].find((s) => s.getAttributeNS(W, "styleId") === id);
    // (the look a style gives its words, with what it's based on; what the file's plain text has)
    const styled = (id) => { const out = new Map(); for (let k = 0, s = styleOf(id); s && k < 10; k++, s = styleOf(val(w(s, "basedOn")))) for (const x of w(s, "rPr")?.children ?? []) if (!out.has(x.localName)) out.set(x.localName, x); return out; };
    const base = () => [...styles.doc.getElementsByTagNameNS(W, "style")].find((x) => x.getAttributeNS(W, "type") === "paragraph" && ["1", "true"].includes(x.getAttributeNS(W, "default")))?.getAttributeNS(W, "styleId");
    const defaults = new Map([...(styles.doc.getElementsByTagNameNS(W, "rPrDefault")[0]?.firstElementChild?.children ?? [])].map((x) => [x.localName, x]));
    const rightToLeft = (pr) => { let x = w(pr, "bidi"), st = val(w(pr, "pStyle")); for (let k = 0; !x && st && k < 10; k++) { const s = styleOf(st), sp = s && w(s, "pPr"); x = sp && w(sp, "bidi"); st = s && val(w(s, "basedOn")); } return on(x); };
    // (the side a paragraph's lines stand on, by itself or by its style: the note doesn't show it)
    const sideOf = (pr) => { let x = pr && w(pr, "jc"), st = val(pr && w(pr, "pStyle")) ?? base(); for (let k = 0; !x && st && k < 10; k++) { const s = styleOf(st), sp = s && w(s, "pPr"); x = sp && w(sp, "jc"); st = s && val(w(s, "basedOn")); } return val(x) ?? "left"; };
    // (in a right-to-left paragraph Word's left and right are the line's start and end)
    const align = (pr, al) => { w(pr, "jc")?.remove(); if (!al) return; const jc = doc.createElementNS(W, "w:jc"); jc.setAttributeNS(W, "w:val", al === "justify" ? "both" : rightToLeft(pr) ? { left: "end", right: "start" }[al] ?? al : al); setting(pr, jc); };
    const marked = (pr) => { const m = pr && w(pr, "rPr"); return !!m && [...m.children].some((x) => TRACKED.includes(x.localName)); };
    // (what a removal leaves with nothing in it: a content control, a cell with no paragraph)
    const settle = (over) => { if (over.localName === "sdtContent" && !over.children.length) { const sdt = over.parentNode, above = sdt.parentNode; sdt.remove(); settle(above); } else if (over.localName === "tc" && !w(over, "p")) over.append(doc.createElementNS(W, "w:p")); };
    const c = { lost: false, units: docxUnits(doc), items: docxItems, make, inline,
      // (what the note doesn't show of a letter's look)
      sign: (it) => { const r = up(it.node ?? it.el, ["r"]), pr = r && w(r, "rPr"); return r ? [...(pr?.children ?? [])].filter((x) => !["b", "bCs", "i", "iCs", "u", "strike", "lang", "noProof"].includes(x.localName)).map((x) => new XMLSerializer().serializeToString(x)).join("") + (up(r, ["ins"]) ? "ins" : "") : ""; },
      look: (el) => (el.localName === "r" ? w(el, "rPr") : null),
      start: ({ root }, nodes) => { const pr = w(root, "pPr"); if (pr) pr.after(...nodes); else root.prepend(...nodes); },
      touched: ({ root }) => { for (const t of root.getElementsByTagNameNS(W, "t")) if (!tight.has(t) && edge(t)) t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve"); },
      holder: (it, same, root) => { let h = up(it.node ?? it.el, ["r"]).parentNode; if (!same) for (let l; (l = up(h, ["hyperlink"], root));) h = l.parentNode; return h; },
      hollow: ({ root }, empty) => {
        const runs = new Set(empty.map((n) => up(n, ["r"]))), fields = fieldsOf(root).whole.filter((f) => f.result.some((r) => runs.has(r)) && !f.result.some((r) => docxItems({ root: r }).length));
        for (const n of empty) {
          const t = n.parentNode, r = up(t, ["r"]);
          t?.remove();
          if (!r || [...r.children].some((x) => x.localName !== "rPr")) continue;
          let over = r.parentNode;
          r.remove();
          while (over && over !== root && ![...over.children].some((x) => !ENDS.test(x.localName) && !/Pr$/.test(x.localName))) { const above = over.parentNode, e = over.localName === "sdtContent" ? above : over, on = e.parentNode; e.before(...[...over.children].filter((x) => ENDS.test(x.localName))); e.remove(); over = on; }
        }
        for (const f of fields) for (const r of f.runs) { const over = r.parentNode; r.remove(); if (over && over !== root && !over.children.length) over.remove(); }
      },
      split: (unit, it) => {
        const { root } = unit, next = cut(root, it, c), p = like(root), pr = w(root, "pPr");
        // (the second half ends the paragraph, as it did: it keeps the paragraph's own mark and a section's end)
        if (pr) { const first = pr.cloneNode(true), m = w(first, "rPr"); w(first, "sectPr")?.remove(); if (m) [...m.children].forEach((x) => TRACKED.includes(x.localName) && x.remove()); w(pr, "pageBreakBefore")?.remove(); root.prepend(first); p.append(pr); }
        for (let e = next; e;) { const after = e.nextSibling; p.append(e); e = after; }
        root.after(p);
        return { root: p };
      },
      join: ({ root }, { root: two }, alike) => {
        if (root.parentNode !== two.parentNode) complex("two places");
        const pr = w(root, "pPr"), pr2 = w(two, "pPr"), sect = pr2 && w(pr2, "sectPr");
        for (let e = root.nextElementSibling; e && e !== two; e = e.nextElementSibling) if (e.getElementsByTagNameNS(W, "sectPr").length) complex("two sections");
        if ((pr && w(pr, "sectPr")) || marked(pr) || marked(pr2) || (pr2 && w(pr2, "pPrChange"))) complex("a tracked change, or two sections");
        if (sect) setting(props(root), sect);
        // (two paragraphs' styles: the second's words keep what theirs gives them)
        const s1 = val(pr && w(pr, "pStyle")), s2 = val(pr2 && w(pr2, "pStyle"));
        if (alike && s1 !== s2) {
          const one = styled(s1 ?? base()), other = styled(s2 ?? base()), xml = (x) => x && new XMLSerializer().serializeToString(x);
          for (const r of two.getElementsByTagNameNS(W, "r")) {
            let rp = w(r, "rPr");
            const own = styled(val(rp && w(rp, "rStyle")));
            for (const k of new Set([...one.keys(), ...other.keys()])) {
              if (k === "lang" || own.has(k) || (rp && w(rp, k)) || xml(one.get(k)) === xml(other.get(k))) continue;
              const now = (other.get(k) ?? defaults.get(k))?.cloneNode(true) ?? doc.createElementNS(W, `w:${k}`);
              if (!other.has(k) && !defaults.has(k)) now.setAttributeNS(W, "w:val", { color: "auto", sz: "20", szCs: "20", u: "none", highlight: "none", vertAlign: "baseline" }[k] ?? "0");
              if (!rp) { rp = doc.createElementNS(W, "w:rPr"); r.prepend(rp); }
              const el = doc.importNode(now, true);
              rp.insertBefore(el, [...rp.children].find((x) => PROPS.indexOf(x.localName) > PROPS.indexOf(k)) ?? null);
            }
          }
        }
        root.append(...[...two.childNodes].filter((x) => x !== pr2));
        two.remove();
      },
      remove: ({ root }) => {
        const over = root.parentNode, { half, begins } = fieldsOf(root), pr = w(root, "pPr"), next = root.nextElementSibling, before = root.previousElementSibling;
        const only = (over.localName === "tc" && [...over.children].filter((x) => x.localName === "p").length === 1) || (pr && w(pr, "sectPr"));
        // (a field that goes on in another paragraph keeps its beginning and its end)
        half.forEach((r) => [...r.children].forEach((x) => x.localName === "t" && x.remove()));
        // (the ends of a bookmark or a comment may lie in other paragraphs: they stay)
        const ends = [...root.children].filter((x) => ENDS.test(x.localName));
        if (only) { [...root.children].forEach((x) => x !== pr && !ends.includes(x) && x.remove()); root.append(...half); return; }
        if (half.length) {
          if (next?.localName === "p") { const p = w(next, "pPr"); if (p) p.after(...half); else next.prepend(...half); } else if (!begins && before?.localName === "p") before.append(...half); else complex("half a field");
        }
        if (ends.length) { if (next?.localName === "p" && over.localName !== "body") { const p = w(next, "pPr"); if (p) p.after(...ends); else next.prepend(...ends); } else root.before(...ends); }
        root.remove();
        settle(over);
      },
      column: (t, at, more) => columnIn([...(w(t, "tblGrid")?.children ?? [])].filter((x) => x.localName === "gridCol"), at, more),
      turn: ({ root }, o, n, all) => {
        const pr = w(root, "pPr");
        if (shape({ ...o, align: null }) === shape({ ...n, align: null })) { align(props(root), n.align); return; }
        const same = n.kind === "li" && n.list === "ol" ? null : nearest(all, (x) => shape(x) === shape(n) && (!!n.align || sideOf(w(c.units[x.src].root, "pPr")) === sideOf(pr)), o), from = same && w(c.units[same.src].root, "pPr");
        const made = from ? from.cloneNode(true) : pieces(docxParaProps({ ...n, align: null }, env), doc, W_NS)[0];
        for (const k of ["sectPr", "pPrChange", "rPr", "bidi", "framePr", "pageBreakBefore"]) w(made, k)?.remove();
        for (const k of ["bidi", "rPr", "sectPr", "pPrChange"]) { const x = pr && w(pr, k); if (x) setting(made, x); }
        if (!from) { const jc = !n.align && pr && w(pr, "jc"); if (jc) setting(made, jc.cloneNode(true)); else align(made, n.align); }
        if (pr) pr.replaceWith(made); else root.prepend(made);
      },
      insert: (batch, prev, next, all) => {
        let at = prev ? (prev.el ?? placeOf(prev, c)) : null;
        for (const b of batch) {
          let nodes;
          if (b.from) { // (moved: the paragraph itself, with all it has)
            const was = placeOf(b.from, c), p = was.cloneNode(true);
            if (!isTable(b)) {
              if (fieldsOf(was).half.length) complex("half a field");
              // (a bookmark or a comment that goes on in another paragraph stays where it was)
              const mine = [...was.children], now = [...p.children], id = (x) => x.localName.replace(/(Start|End)$/, "") + x.getAttributeNS(W, "id");
              mine.forEach((x, k) => { if (ENDS.test(x.localName)) (mine.filter((y) => ENDS.test(y.localName) && id(y) === id(x)).length === 2 ? x : now[k]).remove(); });
              const pr = w(p, "pPr"); if (pr) w(pr, "sectPr")?.remove();
              const unit = { root: p };
              if (shape(b.from) !== shape(b)) c.turn(unit, b.from, b, all);
              patchWords(unit, b.from, b, c);
            }
            if (at) at.after(p); else if (next) placeOf(next, c).before(p); else body.prepend(p);
            at = p;
            continue;
          }
          // (a new item of a list goes on with the list beside it; a new paragraph looks like its like)
          const beside = [prev, next].find((x) => x && !x.el && x.src !== undefined && shape(x) === shape(b)), same = b.kind === "table" ? null : b.kind === "li" ? beside : nearest(all, (x) => shape(x) === shape(b), prev ?? next);
          if (same) {
            const root = c.units[same.src].root, p = doc.createElementNS(W, root.nodeName), pr = w(root, "pPr")?.cloneNode(true);
            if (pr) { for (const k of ["sectPr", "pPrChange", "pageBreakBefore"]) w(pr, k)?.remove(); const m = w(pr, "rPr"); if (m) [...m.children].forEach((x) => TRACKED.includes(x.localName) && x.remove()); p.append(pr); }
            p.append(...inline(b.runs, docxItems({ root }).find((x) => x.node && !x.node.parentNode.parentNode.parentNode.localName.startsWith("hyper")) ?? null, null));
            nodes = [p];
          } else nodes = make([b]);
          if (at) at.after(...nodes); else if (next) placeOf(next, c).before(...nodes); else body.prepend(...nodes);
          at = nodes.at(-1);
        }
        return { kind: "made", el: at };
      },
      whole: (blocks) => { [...body.children].forEach((x) => x.localName !== "sectPr" && x.remove()); body.prepend(...make(blocks)); },
      file: async () => {
        const now = written(doc);
        zip.file("word/document.xml", into(main, plain, now) ?? now);
        const save = (f, kind, ct) => { if (!f.used) return; if (!f.known) { rel(kind, f.name); type("Override", "PartName", `/word/${f.name}`, `application/vnd.openxmlformats-officedocument.wordprocessingml.${ct}+xml`); } zip.file(`word/${f.name}`, written(f.doc)); };
        if (numbering.used) { // (Word wants every abstract list before the first numbering)
          const root = numbering.doc.documentElement, all = (n) => [...root.children].filter((x) => x.localName === n);
          for (const x of pieces(docxLists(absFrom).join(""), numbering.doc, W_NS)) root.insertBefore(x, all("num")[0] ?? all("numIdMacAtCleanup")[0] ?? null);
          for (const x of pieces(lists.nums.join(""), numbering.doc, W_NS)) root.insertBefore(x, all("numIdMacAtCleanup")[0] ?? null);
        }
        save(styles, "styles", "styles"); save(numbering, "numbering", "numbering");
        if (made.size) { zip.file("word/_rels/document.xml.rels", written(rels)); zip.file("[Content_Types].xml", written(types)); }
        return zip.generateAsync({ type: "blob", mimeType: mime, compression: "DEFLATE" });
      } };
    return c;
  };
  const c = await patched(ctx, olds, joined(news), all);
  return { blob: await c.file(), lost: c.lost, check: c.check };
}

// ---- lists in lists (OpenDocument, web pages) ----
// names: { item, lists } the elements; bare(list, block) a new list; item(like, block) a new item with the block's words
function nested(ctx, names) {
  const itemAt = (el, climb) => { let it = up(el, [names.item]); for (let i = 0; i < climb && it; i++) it = up(it.parentNode, [names.item]); return it; };
  const top = (el) => { let t = el; for (let e = el.parentNode; e?.nodeType === 1 && (e.localName === names.item || names.lists.includes(e.localName)); e = e.parentNode) t = e; return t; };
  const group = (l) => (l === "done" ? "todo" : l);
  // (the same words with all the file has in them, moved: and then what was edited in them)
  const carry = (b, words) => {
    const was = ctx.units[b.from.src], from = was.nodes ?? [...was.root.childNodes];
    words.replaceChildren(...from.map((x) => x.cloneNode(true)));
    const unit = { root: words, nodes: [...words.childNodes] };
    patchWords(unit, b.from, b, ctx);
  };
  const paras = ["p", "h", "h1", "h2", "h3", "h4", "h5", "h6"];
  // (the nodes of one line of words, from one on)
  const line = (e) => { const out = []; for (; e && !ctx.block?.(e); e = e.nextSibling) out.push(e); return out; };
  const split = (unit, it, n) => {
    const { root } = unit, next = cut(root, it, ctx), item = up(root, [names.item]), own = root.localName === names.item;
    let words;
    if (paras.includes(root.localName)) {
      words = like(root);
      if (item && n.kind === "li" && !n.cont) { const two = like(item); let e = root.nextSibling; two.append(words); while (e) { const after = e.nextSibling; two.append(e); e = after; } item.after(two); } else root.after(words);
      for (let e = next; e;) { const after = e.nextSibling; words.append(e); e = after; }
    } else {
      const mine = line(next);
      words = own && !n.cont ? like(root) : ctx.home.ownerDocument.createElement("p");
      if (own && !n.cont) { let e = mine.length ? mine.at(-1).nextSibling : next; words.append(...mine); while (e) { const after = e.nextSibling; words.append(e); e = after; } root.after(words); } else { if (next) next.before(words); else root.append(words); words.append(...mine); }
    }
    const lines = line(words.firstChild);
    if (unit.nodes) unit.nodes = unit.nodes.filter((x) => x.parentNode === root);
    return { root: words, ...(unit.nodes ? { nodes: lines } : {}) };
  };
  const join = (u, v, alike) => {
    const one = u.root, two = v.root, i1 = up(one, [names.item]), i2 = up(two, [names.item]);
    let mine = v.nodes ?? [...two.childNodes];
    if (!ctx.anywhere && top(one).parentNode !== top(two).parentNode) complex("two places");
    if (alike) mine = ctx.carry(one, two, mine);
    const last = u.nodes?.filter((x) => x.parentNode === one).at(-1);
    if (last) last.after(...mine); else if (u.nodes) one.prepend(...mine); else one.append(...mine);
    u.nodes?.push(...mine);
    // (an item's further pieces, such as a list in it, go on in the item it was joined to)
    const rest = i2 && i2 !== i1 ? [...i2.children].filter((x) => x !== two && !x.contains(two) && x.localName !== "label") : [];
    if (rest.length) {
      if (!i1 || i1.nextElementSibling !== i2 || [...i1.children].some((x) => names.lists.includes(x.localName))) complex("a list of another shape");
      i1.append(...rest); i2.remove();
      return;
    }
    if (i2 && i2 !== i1) { const over = i2.parentNode; i2.remove(); tidy(over, [names.item, ...names.lists]); } else if (paras.includes(two.localName)) { const over = two.parentNode; two.remove(); if (ctx.anywhere) tidy(over, ["blockquote", "div"]); } else if (ctx.anywhere) tidy(two, ["div", "blockquote"]);
  };
  const insert = (batch, prev, next, all) => {
    const el = (x) => (x ? x.el ?? placeOf(x, ctx) : null);
    // (words that stand in a cell or a section with no paragraph of their own: what is new goes beside them, in it)
    const loose = (x) => { const u = x && !x.el && x.src !== undefined ? ctx.units[x.src] : null; return u?.nodes?.length && !paras.includes(u.root.localName) ? u.nodes : null; };
    for (const b of batch) {
      const pe = el(prev), ne = el(next), pli = prev?.kind === "li" ? prev : null, nli = next?.kind === "li" ? next : null;
      let made = null;
      if (b.kind === "li") {
        if (pli && pli.depth >= b.depth) {
          const beside = itemAt(pe, pli.depth - b.depth);
          if (b.cont && pli.depth === b.depth && beside) { // (a further paragraph of the same item)
            const p = names.para(b), at = pe === beside ? loose(prev)?.at(-1) ?? null : pe;
            if (at) at.after(p); else beside.insertBefore(p, [...beside.children].find((x) => names.lists.includes(x.localName)) ?? null);
            if (b.from?.src !== undefined) carry(b, p);
            prev = { ...b, el: p };
            continue;
          }
          if (!beside || group(names.kind(beside)) !== group(b.list)) complex("a list of another shape");
          // (an item cut at the end of its words: the list in it goes on in the new one)
          const rest = nli && nli.depth > b.depth ? [...beside.children].find((x) => names.lists.includes(x.localName)) : null;
          if (nli && nli.depth > b.depth && (pli.depth !== b.depth || !rest?.contains(ne))) complex("a list of another shape");
          made = names.make(beside, b); beside.after(made);
          if (rest && !made.firstChild) made.append(names.para(b));
          for (let e = rest; e;) { const after = e.nextSibling; made.append(e); e = after; }
        } else if (nli && nli.depth === b.depth && group(names.kind(itemAt(ne, 0))) === group(b.list) && (pli ? pli.depth === b.depth - 1 : b.depth === 0)) { made = names.make(itemAt(ne, 0), b); itemAt(ne, 0).before(made); }
        else if (pli && pli.depth === b.depth - 1 && !(nli && nli.depth > pli.depth)) { const l = names.bare(b); made = l.firstElementChild; itemAt(pe, 0).append(l); }
        else if (!pli && b.depth === 0) { const l = names.bare(b); made = l.firstElementChild; if (pe) top(pe).after(l); else if (ne) top(ne).before(l); else ctx.home.append(l); }
        else complex("a list of another shape");
        const words = names.words(made);
        if (b.from?.src !== undefined) { const was = ctx.units[b.from.src].root; if (was.localName === words.localName && shape(b.from) === shape(b)) for (const x of was.attributes) words.setAttributeNS(x.namespaceURI, x.name, x.value); carry(b, words); }
        prev = { ...b, el: words };
        continue;
      }
      const from = b.from && (isTable(b) ? tableOf(b.from, ctx) : b.from.src !== undefined && b.kind !== "pre" && b.kind !== "hr" ? ctx.units[b.from.src].root : null), pl = pe && pe.localName !== names.item ? loose(prev)?.at(-1) : null, nl = ne && ne.localName !== names.item ? loose(next)?.[0] : null, T = pl ?? (pe && top(pe));
      const nodes = from && isTable(b) ? [from.cloneNode(true)] : from && shape(b.from) === shape(b) && paras.includes(from.localName) ? [from.cloneNode(false)] : ctx.make([from ? { ...b, runs: [] } : b], nearest(all, (x) => shape(x) === shape(b) && !ctx.shows?.(ctx.units[x.src]) && (!from || isTable(b) || ctx.side?.(ctx.units[x.src].root) === ctx.side?.(from)), prev ?? next));
      if (from && !isTable(b) && nodes[0].nodeType === 1 && ctx.toSide && ctx.side(nodes[0]) !== ctx.side(from)) ctx.toSide(nodes[0], ctx.side(from));
      if (from && !isTable(b)) carry(b, nodes[0].querySelector?.("p") ?? nodes[0]);
      if (T && ne && top(ne) === T && T !== pe) { // (between two items: the list goes on after it)
        if (pli.depth || nli?.depth) complex("inside a list");
        const rest = T.cloneNode(false), first = itemAt(ne, 0);
        rest.removeAttribute("id");
        while (first.nextSibling) rest.prepend(T.lastChild);
        rest.prepend(first); T.after(rest); names.goOn(rest, nli);
      }
      const empty = pe && !prev.el && ctx.units[prev.src]?.nodes?.length === 0 && !paras.includes(pe.localName) && pe.localName !== names.item; // (a cell with nothing in it yet)
      if (empty) pe.append(...nodes); else if (T) T.after(...nodes); else if (ne) (nl ?? top(ne)).before(...nodes); else ctx.home.prepend(...nodes);
      prev = { kind: b.kind, el: nodes.at(-1) };
    }
    return prev;
  };
  return { insert, split, join };
}
// What is left empty by a removal goes with it, up to the page, a cell or a section
const tidy = (el, names) => { for (let e = el; e?.nodeType === 1 && names.includes(e.localName) && !e.children.length && !e.textContent.trim();) { const over = e.parentNode; e.remove(); e = over; } };

// ---- OpenDocument ----
const O = "urn:oasis:names:tc:opendocument:xmlns:", T = O + "text:1.0", S = O + "style:1.0";
const SHOWN = /^(font-weight|font-style|text-underline|text-line-through|text-position)/, FO = O + "xsl-fo-compatible:1.0";
// (a look that is only in the paragraph the words go to, undone: none of it)
/** @type {Record<string, [string, string, string]>} */
const PLAINLY = { color: [S, "style:use-window-font-color", "true"], "font-weight": [FO, "fo:font-weight", "normal"], "font-style": [FO, "fo:font-style", "normal"], "background-color": [FO, "fo:background-color", "transparent"], "text-underline-style": [S, "style:text-underline-style", "none"], "text-line-through-style": [S, "style:text-line-through-style", "none"], "text-transform": [FO, "fo:text-transform", "none"], "font-variant": [FO, "fo:font-variant", "normal"], "letter-spacing": [FO, "fo:letter-spacing", "normal"], "text-position": [S, "style:text-position", "0% 100%"] };
const SKIP_ODT = ["annotation", "tracked-changes"];
function odtItems({ root }) {
  const out = [], take = (el) => {
    for (const c of el.childNodes) {
      if (c.nodeType === 3) { for (let off = 0; off < c.length; off++) out.push({ ch: c.nodeValue[off], node: c, off }); continue; }
      const t = c.localName;
      if (c.nodeType !== 1 || SKIP_ODT.includes(t)) continue;
      if (t === "s" || t === "tab") out.push({ ch: " ", el: c });
      else if (t === "line-break") out.push({ ch: "\n", el: c });
      else if (t === "frame" && c.getElementsByTagNameNS(O + "drawing:1.0", "image").length) out.push({ ch: "\ufffc", pic: true, el: c });
      else take(c);
    }
  };
  take(root);
  return out;
}
export const odtUnits = (doc) => [...doc.getElementsByTagNameNS(T, "*")].filter((e) => (e.localName === "p" || e.localName === "h") && !inside(e, ["p", "h", ...SKIP_ODT])).map((root) => ({ root }));
export async function patchOdt(bytes, olds, news, pics, mime, listKinds, all = false) {
  const ctx = async () => {
    const zip = await JSZip.loadAsync(bytes), main = await zip.file("content.xml").async("string"), doc = parse(main), plain = written(doc), list = zip.file("META-INF/manifest.xml"), man = list && parse(await list.async("string")); // (some programs leave the list of parts out)
    const named = new Set([...doc.getElementsByTagNameNS(S, "style")].map((s) => s.getAttributeNS(S, "name")));
    let n = 1; while ([...named].some((x) => x.startsWith(`Notes${n}`))) n++;
    const st = odtStyles(`Notes${n}`), added = new Set();
    const auto = new Map([...doc.getElementsByTagNameNS(S, "style")].map((s) => [s.getAttributeNS(S, "name"), s]));
    const env = { style: st.style, pic: (id) => { const p = pics.get(id); if (!p) { c.lost = true; return null; } const href = `Pictures/notes-${id}.${p.ext}`; if (!added.has(id)) { added.add(id); zip.file(href, p.bytes); if (man) { const e = man.createElementNS(O + "manifest:1.0", "manifest:file-entry"); e.setAttributeNS(O + "manifest:1.0", "manifest:full-path", href); e.setAttributeNS(O + "manifest:1.0", "manifest:media-type", p.type); man.documentElement.append(e); } } return { href, p }; } };
    const styleOf = (el) => el?.getAttributeNS(T, "style-name") || null;
    const looks = zip.file("styles.xml") && parse(await zip.file("styles.xml").async("string"));
    const every = new Map([looks, doc].flatMap((d) => [...(d?.getElementsByTagNameNS(S, "style") ?? [])].map((s) => [`${s.getAttributeNS(S, "family")} ${s.getAttributeNS(S, "name")}`, s]))), textOf = (s) => [...([...(s?.children ?? [])].find((x) => x.localName === "text-properties")?.attributes ?? [])];
    const ownLook = (name) => { const s = auto.get(name); return s ? [s.getAttributeNS(S, "parent-style-name") || "", textOf(s).filter((x) => !/rsid|language|country/.test(x.localName)).map((x) => [x.localName, x.value])] : [name, []]; };
    const fullLook = (name) => { const out = new Map(), add = (s) => { for (const x of textOf(s)) if (!out.has(x.localName)) out.set(x.localName, x); }; let s = every.get(`paragraph ${name}`); for (let k = 0; s && k < 10; k++) { add(s); s = every.get(`paragraph ${s.getAttributeNS(S, "parent-style-name")}`); } add([...(looks?.getElementsByTagNameNS(S, "default-style") ?? [])].find((x) => x.getAttributeNS(S, "family") === "paragraph")); return out; };
    const body = doc.getElementsByTagNameNS(O + "office:1.0", "text")[0];
    const kindOf = listKinds(doc);
    const inline = (runs, near, look, hold = null) => runs.flatMap((r) => {
      const name = styleOf(up(near?.node?.parentNode ?? null, ["span"]));
      // (words of a link that stays the same stay in it)
      const a = r.href && r.href === look?.r.href && !r.pic ? up(near?.node?.parentNode ?? null, ["a"]) : null, kept = a && hold && a.contains(hold);
      const put = (nodes) => { if (!a || kept) return nodes; const l = a.cloneNode(false); l.append(...nodes); return [l]; };
      if (r.pic || !name) return put(pieces(odtRun(a ? { ...r, href: undefined } : r, env), doc, ODT_NS));
      // (the font, size and colour of the words beside it, with the new words' own boldness)
      const from = auto.get(name), props = from && [...from.children].find((x) => x.localName === "text-properties");
      const own = spanProps(r), mine = own ? [...pieces(own, doc, ODT_NS)[0].attributes] : [], now = /** @type {Element} */ (props?.cloneNode(false) ?? doc.createElementNS(S, "style:text-properties"));
      for (const x of [...now.attributes]) if (/^(font-weight|font-style|text-underline|text-line-through|text-position)/.test(x.localName) || mine.some((y) => y.localName === x.localName)) now.removeAttributeNode(x);
      for (const x of mine) if (x.prefix !== "xmlns") now.setAttributeNS(x.namespaceURI, x.name, x.value);
      const t = `<text:span text:style-name="${st.style(new XMLSerializer().serializeToString(now), "text", from ? from.getAttributeNS(S, "parent-style-name") || null : name)}">${odtWords(r.text)}</text:span>`;
      return put(pieces(r.href && !a ? odtRun({ text: "\u0001", href: r.href }, env).replace("\u0001", "").replace("></text:a>", `>${t}</text:a>`) : t, doc, ODT_NS));
    });
    const para = (b, like) => pieces(odtPara(b, env, like ? styleOf(c.units[like.src].root) : null), doc, ODT_NS);
    const c = { lost: false, 
      // (the looks of the spans a letter is in, without those the note shows)
      sign: (it) => { const has = {}; for (let e = (it.node ?? it.el).parentNode; e && !["p", "h"].includes(e.localName); e = e.parentNode) if (e.localName === "span") { const [style, look] = ownLook(styleOf(e)); has.style ??= style; for (const [k, v] of look) if (!SHOWN.test(k)) has[k] ??= v; } return Object.keys(has).filter((k) => has[k]).sort().map((k) => `${k}=${has[k]}`).join(); },
      // (a paragraph whose style is bold or slanted: no example for a new one)
      shows: ({ root }) => textOf(auto.get(styleOf(root))).some((x) => SHOWN.test(x.localName)),
      // (the side a paragraph's lines stand on, which the note doesn't show)
      side: (root) => { for (let s = every.get(`paragraph ${styleOf(root)}`), k = 0; s && k < 10; k++, s = every.get(`paragraph ${s.getAttributeNS(S, "parent-style-name")}`)) { const al = [...s.children].find((x) => x.localName === "paragraph-properties")?.getAttributeNS(FO, "text-align"); if (al) return { left: "start", right: "end" }[al] ?? al; } return "start"; },
      toSide: (root, al) => {
        const was = auto.get(styleOf(root));
        if (!was) { root.setAttributeNS(T, "text:style-name", st.style(`<style:paragraph-properties fo:text-align="${al}"/>`, "paragraph", styleOf(root) ?? "Standard")); return; }
        // (a look of this paragraph's own: the same, with the new side)
        const now = /** @type {Element} */ (was.cloneNode(true)), name = `Notes${n}A${auto.size}`;
        let pr = [...now.children].find((x) => x.localName === "paragraph-properties");
        if (!pr) { pr = doc.createElementNS(S, "style:paragraph-properties"); now.prepend(pr); }
        pr.setAttributeNS(O + "xsl-fo-compatible:1.0", "fo:text-align", al); now.setAttributeNS(S, "style:name", name);
        was.after(now); auto.set(name, now); root.setAttributeNS(T, "text:style-name", name);
      },
      // (words that go into another paragraph keep the look their own gave them)
      carry: (one, two, mine) => {
        const a = fullLook(styleOf(one)), b = fullLook(styleOf(two)), props = doc.createElementNS(S, "style:text-properties");
        for (const k of new Set([...a.keys(), ...b.keys()])) { if (a.get(k)?.value === b.get(k)?.value || /rsid|language|country/.test(k)) continue; const x = b.get(k); if (x) props.setAttributeNS(x.namespaceURI, x.name, x.value); else if (PLAINLY[k]) props.setAttributeNS(...PLAINLY[k]); }
        if (!props.attributes.length || !mine.length) return mine;
        const span = doc.createElementNS(T, "text:span"); span.setAttributeNS(T, "text:style-name", st.style(new XMLSerializer().serializeToString(props), "text")); span.append(...mine); return [span];
      },
      moves: (o, n) => (o.kind === "li" || n.kind === "li") && o.kind !== "table" && n.kind !== "table" && !(o.kind === n.kind && o.depth === n.depth && !o.cont === !n.cont), units: odtUnits(doc), items: odtItems, inline, home: body,
      make: (blocks, like = null) => (like && blocks.length === 1 ? para(blocks[0], like) : pieces(odtBlocks(blocks, env), doc, ODT_NS)),
      start: ({ root }, nodes) => root.prepend(...nodes),
      holder: (it, same, root) => { let e = it.node?.parentNode ?? it.el.parentNode; const s = e === root ? null : up(e, ["span"], root); if (s) e = s.parentNode; if (!same) for (let l; e !== root && (l = up(e, ["a"], root));) e = l.parentNode; return e; },
      hollow: ({ root }, empty) => { for (const n of empty) { let e = n.parentNode; n.remove(); while (e && e !== root && !e.childNodes.length) { const over = e.parentNode; e.remove(); e = over; } } },
      remove: ({ root }) => { const over = root.parentNode; root.remove(); if (over.localName === "table-cell" && !over.children.length) over.append(doc.createElementNS(T, "text:p")); else tidy(over, ["list-item", "list"]); },
      column: (t, at, more) => { const TB = O + "table:1.0", k = "number-columns-repeated"; columnIn([...t.getElementsByTagNameNS(TB, "table-column")].filter((x) => up(x, ["table"]) === t), at, more, (c, n) => (n ? c.setAttributeNS(TB, `table:${k}`, n) : c.getAttributeNS(TB, k) || 1)); },
      turn: (unit, o, b, all) => {
        const { root } = unit, sameBut = shape({ ...o, align: null }) === shape({ ...b, align: null });
        if (sameBut) return c.toSide(root, { right: "end", left: "start" }[b.align] ?? b.align ?? "start");
        if (o.kind === "li" && b.kind === "li" && o.depth === b.depth && !o.cont && !b.cont) { // (ticked, or another kind of list)
          const item = up(root, ["list-item"]), list = item.parentNode, after = list.cloneNode(false);
          if (item.nextElementSibling) { while (item.nextSibling) after.append(item.nextSibling); list.after(after); names.goOn(after); }
          const mine = item.previousElementSibling ? list.cloneNode(false) : list;
          if (mine !== list) { mine.append(item); list.after(mine); }
          mine.setAttributeNS(T, "text:style-name", ODT_LIST[b.list]);
          return;
        }
        if (o.kind === "li" || b.kind === "li") complex("into or out of a list");
        const made = para({ ...b, runs: [] }, nearest(all, (x) => shape(x) === shape(b), o))[0];
        made.append(...root.childNodes); root.replaceWith(made); unit.root = made;
      },
      whole: (blocks) => { [...body.children].forEach((x) => !/-decls$|^forms$/.test(x.localName) && x.remove()); body.append(...c.make(blocks)); },
      file: async () => {
        let styles = doc.getElementsByTagNameNS(O + "office:1.0", "automatic-styles")[0];
        if (!styles) { styles = doc.createElementNS(O + "office:1.0", "office:automatic-styles"); up(body, ["body"]).before(styles); }
        const have = new Set([...doc.getElementsByTagNameNS(T, "list-style")].map((x) => x.getAttributeNS(S, "name")));
        const used = new Set([...doc.getElementsByTagNameNS(T, "list")].map(styleOf));
        styles.append(...pieces(odtLists() + st.xml(), doc, ODT_NS).filter((x) => { const name = x.getAttributeNS(S, "name"); return x.localName !== "list-style" || (used.has(name) && !have.has(name)); }));
        zip.file("mimetype", mime, { compression: "STORE" });
        const now = written(doc);
        zip.file("content.xml", into(main, plain, now) ?? now);
        if (added.size && man) zip.file("META-INF/manifest.xml", written(man));
        return zip.generateAsync({ type: "blob", mimeType: mime, compression: "DEFLATE" });
      } };
    const names = { item: "list-item", lists: ["list"], kind: (item) => kindOf(item.parentNode)?.list ?? "ul", words: (item) => item.firstElementChild, goOn: (l) => l.setAttributeNS(T, "text:continue-numbering", "true"),
      make: (like, b) => { const item = doc.createElementNS(T, "text:list-item"), p = [...like.children].find((x) => x.localName === "p"); item.append(...pieces(odtPara({ ...b, kind: "p" }, env, styleOf(p)), doc, ODT_NS)); return item; },
      para: (b) => pieces(odtPara({ ...b, kind: "p" }, env), doc, ODT_NS)[0],
      bare: (b) => pieces(odtBlocks([{ ...b, depth: 0 }], env), doc, ODT_NS)[0] };
    Object.assign(c, nested(c, names));
    return c;
  };
  const c = await patched(ctx, olds, news, all);
  return { blob: await c.file(), lost: c.lost, check: c.check };
}

// ---- web pages ----
const NO_WORDS = ["script", "style", "noscript", "template", "iframe", "object", "embed"];
/** @param {{ nodes?: any[], root?: any }} o */
function htmlItems({ nodes, root }, pic) {
  const out = [], take = (c) => {
    if (c.nodeType === 3) { for (let off = 0; off < c.length; off++) out.push({ ch: c.nodeValue[off], node: c, off }); return; }
    if (c.nodeType !== 1 || NO_WORDS.includes(c.localName)) return;
    if (c.localName === "br") out.push({ ch: "\n", el: c });
    else if (c.localName === "img") { if (pic(c.getAttribute("src"))) out.push({ ch: "\ufffc", pic: true, el: c }); } else c.childNodes.forEach(take);
  };
  (nodes ?? root.childNodes).forEach(take);
  return out;
}
const hasBlock = (n) => n.nodeType === 1 && (isBlock(n) || [...n.children].some(hasBlock));
export function htmlUnits(doc, pic) {
  const out = [];
  const look = (el) => {
    let line = [], any = false;
    const flush = () => { if (htmlItems({ nodes: line }, pic).some((x) => x.ch.trim())) { out.push({ root: el, nodes: line }); any = true; } line = []; };
    for (const c of [...el.childNodes]) {
      if (c.nodeType === 1 && (c.localName === "hr" || NO_WORDS.includes(c.localName))) { if (c.localName === "hr") flush(); continue; }
      if (hasBlock(c)) { flush(); any = true; look(c); } else line.push(c);
    }
    flush();
    if (!any && ["p", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th"].includes(el.localName)) out.push({ root: el, nodes: [] });
  };
  if (doc.body) look(doc.body);
  return out;
}
const TAGS = [["b", "strong"], ["i", "em"], ["u", "u"], ["s", "s"], ["code", "code"], ["sup", "sup"], ["sub", "sub"]];
// (a page's words as they are written in it: words are put as text, never as code)
function runHtml(r, doc, data, was = {}) {
  let n;
  if (r.pic) { n = doc.createElement("img"); n.setAttribute("src", data(r.pic)); n.setAttribute("alt", ""); return n; }
  n = doc.createDocumentFragment();
  r.text.split("\n").forEach((t, k) => { if (k) n.append(doc.createElement("br")); if (t) n.append(doc.createTextNode(t)); });
  const wrap = (tag, f) => { const e = doc.createElement(tag); e.append(n); f?.(e); n = e; };
  if (["color", "size", "font"].some((k) => r[k] && r[k] !== was[k])) wrap("span", (e) => { if (r.color) e.style.color = r.color; if (r.size) e.style.fontSize = r.size; if (r.font) e.style.fontFamily = r.font; });
  for (const [k, tag] of TAGS) if (r[k]) wrap(tag);
  if (r.back) wrap("mark", (e) => { e.style.backgroundColor = r.back; });
  if (r.href) wrap("a", (e) => e.setAttribute("href", r.href));
  return n;
}
// A page's text in its pieces: [{ from, to, key }], tags, comments and the words between them. The key is the same for a
// piece however it's written (<P CLASS=a> and <p class="a">, &eacute; and é).
const AS_WRITTEN = /^(script|style|textarea|title|xmp|iframe|noembed|noframes)$/;
const SIGN = /&(?:#x?[\da-f]+|[a-z][a-z\d]*);?/gi, signs = new Map();
const sign = (s) => { if (!signs.has(s)) signs.set(s, new DOMParser().parseFromString(s, "text/html").body?.textContent ?? s); return signs.get(s); };
const said = (s) => s.replace(/\r\n?/g, "\n").replace(SIGN, sign);
function piecesOf(s) {
  const out = [], n = s.length, space = (k) => { while (k < n && /\s/.test(s[k])) k++; return k; };
  const add = (from, to, key) => { if (to > from) out.push({ from, to, key }); return to; };
  for (let i = 0; i < n;) {
    if (s.startsWith("<!--", i)) { const z = s.indexOf("-->", i + 4); i = add(i, z < 0 ? n : z + 3, said(s.slice(i, z < 0 ? n : z + 3))); continue; }
    if (/^<[!?]/.test(s.slice(i, i + 2))) { const z = s.indexOf(">", i), to = z < 0 ? n : z + 1, t = s.slice(i, to); i = add(i, to, /^<!doctype/i.test(t) ? "<!doctype>" : `<!--${t.slice(t[1] === "!" ? 2 : 1, -1)}-->`); continue; }
    const m = /^<(\/?)([a-z][^\s/>]*)/i.exec(s.slice(i, i + 80));
    if (!m) { let z = i + 1; while (z < n && !(s[z] === "<" && /[a-z/!?]/i.test(s[z + 1] ?? ""))) z++; i = add(i, z, said(s.slice(i, z))); continue; }
    const name = m[2].toLowerCase(), has = [];
    let k = i + m[0].length;
    for (;;) {
      while (k < n && /[\s/]/.test(s[k])) k++;
      if (k >= n || s[k] === ">") { k = Math.min(n, k + 1); break; }
      const from = k++;
      while (k < n && !/[\s/>=]/.test(s[k])) k++;
      const attr = s.slice(from, k).toLowerCase(), eq = space(k);
      let v = "";
      if (s[eq] === "=") {
        const q = space(eq + 1);
        if (s[q] === '"' || s[q] === "'") { const z = s.indexOf(s[q], q + 1); v = s.slice(q + 1, z < 0 ? n : z); k = z < 0 ? n : z + 1; } else { k = q; while (k < n && !/[\s>]/.test(s[k])) k++; v = s.slice(q, k); }
      }
      has.push(`${attr}="${said(v)}"`);
    }
    i = add(i, k, m[1] ? `</${name}>` : `<${[name, ...has].join(" ")}>`);
    if (!m[1] && AS_WRITTEN.test(name)) { const end = new RegExp(`</${name}(?=[\\s/>])`, "gi"); end.lastIndex = i; const z = end.exec(s)?.index ?? n; i = add(i, z, said(s.slice(i, z))); }
  }
  return out;
}
// The change between two written-out pages (was → now) put into the page's own text, by where each piece stands in it.
// null: it can't be told where
function placeIn(text, was, now) {
  const S = piecesOf(text), A = piecesOf(was), B = piecesOf(now), at = Array(A.length).fill(-1), edits = [];
  for (const [i, k] of shared(A.map((x) => x.key), S.map((x) => x.key))) at[i] = k;
  const cutOf = (s) => piecesOf(s).flatMap((x) => { const t = s.slice(x.from, x.to); return /^<[a-z/!?]/i.test(t) ? [[t, x.key]] : (t.match(/&(?:#x?[\da-f]+|[a-z][a-z\d]*);?|\r\n|[^]/gi) ?? []).map((c) => [c, said(c)]); });
  for (const [i0, i1, j0, j1] of between(shared(A.map((x) => was.slice(x.from, x.to)), B.map((x) => now.slice(x.from, x.to))), A.length, B.length)) {
    const y = j1 > j0 ? now.slice(B[j0].from, B[j1 - 1].to) : "", mine = at.slice(i0, i1).filter((k) => k >= 0);
    if (!mine.length) {
      if (i1 > i0 && !y) continue; // (an end the page leaves out, gone with what it ended)
      let l = i0 - 1, r = i1;
      if (at[l] === undefined || at[l] < 0) { if (at[r] >= 0) l = -1; else while (l >= 0 && at[l] < 0) l--; }
      const here = l >= 0 ? S[at[l]].to : at[r] >= 0 ? S[at[r]].from : null;
      if (here === null) return null;
      edits.push([here, here, y]);
      continue;
    }
    if (mine.at(-1) - mine[0] + 1 !== mine.length) return null;
    const from = S[mine[0]].from, x = cutOf(text.slice(from, S[mine.at(-1)].to)), z = cutOf(y), [p, s] = ends(x.map((c) => c[1]), z.map((c) => c[1])), len = (l) => l.reduce((n, c) => n + c[0].length, 0);
    edits.push([from + len(x.slice(0, p)), from + len(x.slice(0, x.length - s)), z.slice(p, z.length - s).map((c) => c[0]).join("")]);
  }
  return edited(text, edits);
}
const MARKED = [...TAGS.flat(), "del", "strike", "mark"];
// text: the page as it was read. whole(): the note's own HTML, for when it can't be placed. data(picture) → its address in the file
export function patchHtml(text, olds, news, { pic, whole, data, all = false }) {
  const read = (t = text) => new DOMParser().parseFromString(t, "text/html");
  const said = piecesOf(text).find((x) => x.key === "<!doctype>");
  // (what stands before and after the page itself, a comment, is a part of it too)
  const out = (doc) => [...doc.childNodes].map((n) => (n.nodeType === 10 ? (said ? text.slice(said.from, said.to) : "") : n.nodeType === 8 ? `<!--${n.data}-->` : n.outerHTML ?? "")).join("\n");
  const ctx = () => {
    const doc = read(), make = (blocks) => {
      const box = doc.createElement("div");
      for (const b of blocks) {
        if (b.kind === "hr") { box.append(doc.createElement("hr")); continue; }
        if (b.kind === "table") { const t = doc.createElement("table"), tb = doc.createElement("tbody"); t.append(tb); for (const r of b.rows) { const tr = doc.createElement("tr"); for (const cell of r) { const td = doc.createElement(cell.head ? "th" : "td"); td.append(...(cell.blocks.length === 1 && cell.blocks[0].kind === "p" ? cell.blocks[0].runs.map((x) => runHtml(x, doc, data)) : make(cell.blocks))); tr.append(td); } tb.append(tr); } box.append(t); continue; }
        if (b.kind === "li") complex("a list in a new piece");
        const p = doc.createElement(b.kind === "quote" ? "p" : b.kind);
        if (b.align) p.style.textAlign = b.align;
        if (b.kind === "pre") { const code = doc.createElement("code"); code.textContent = b.runs.map((r) => r.text).join(""); p.append(code); } else p.append(...b.runs.map((x) => runHtml(x, doc, data)));
        if (b.kind === "quote") { const q = doc.createElement("blockquote"); q.append(p); box.append(q); } else box.append(p);
      }
      return [...box.childNodes];
    };
    const plainTags = ["span", "font", "small", "big", "bdi", "bdo", "abbr", "label"];
    const names = { item: "li", lists: ["ul", "ol", "dir", "menu"], kind: (li) => (li.hasAttribute("data-checked") ? "todo" : li.parentNode.localName === "ol" ? "ol" : "ul"), words: (li) => li.querySelector("p") ?? li, goOn: (l, next) => { if (l.localName === "ol" && next) l.setAttribute("start", next.n); },
      make: (like, b) => { const li = like.cloneNode(false); li.removeAttribute("id"); li.removeAttribute("value"); const box = [...like.children].some((x) => x.localName === "p") ? doc.createElement("p") : li; box.append(...b.runs.map((r) => runHtml(r, doc, data))); if (box !== li) li.append(box); if (li.hasAttribute("data-checked")) li.setAttribute("data-checked", String(b.list === "done")); return li; },
      para: (b) => { const p = doc.createElement("p"); p.append(...b.runs.map((x) => runHtml(x, doc, data))); return p; },
      bare: (b) => { const l = doc.createElement(b.list === "ol" ? "ol" : "ul"), li = doc.createElement("li"); if (b.list === "ol" && b.n !== 1) l.setAttribute("start", b.n); if (b.list === "todo" || b.list === "done") { l.setAttribute("data-type", "taskList"); li.setAttribute("data-type", "taskItem"); li.setAttribute("data-checked", String(b.list === "done")); } li.append(...b.runs.map((r) => runHtml(r, doc, data))); l.append(li); return l; } };
    const c = { lost: false, 
      sign: (it) => { let t = ""; for (let e = (it.node ?? it.el).parentNode; e && !isBlock(e); e = e.parentNode) { if (!e.attributes.length && MARKED.includes(e.localName)) continue; const x = e.cloneNode(false); x.removeAttribute("id"); t += x.outerHTML; } return t; },
      // (words that go into another paragraph keep the look their own gave them, where a span can say it)
      carry: (one, two, mine) => {
        const own = (e) => { const s = doc.createElement("span"); for (const k of e.style) if (/^(color|font|background-color|letter-spacing|text-(decoration|transform|shadow)|word-spacing)/.test(k)) s.style.setProperty(k, e.style.getPropertyValue(k)); if (e.className.trim()) s.className = e.className; return s; };
        const a = own(one), b = own(two);
        if (one === two || !mine.length || a.outerHTML === b.outerHTML) return mine;
        if ((a.className && a.className !== b.className) || [...a.style].some((k) => !b.style.getPropertyValue(k))) complex("another look");
        two.insertBefore(b, mine[0]); b.append(...mine); return [b];
      },
      moves: (o, n) => (o.kind === "li" || n.kind === "li") && o.kind !== "table" && n.kind !== "table" && !(o.kind === n.kind && o.depth === n.depth && !o.cont === !n.cont && (o.list === n.list || (o.list !== "ul" && o.list !== "ol" && n.list !== "ul" && n.list !== "ol"))), units: htmlUnits(doc, pic), items: (u) => htmlItems(u, pic), make, home: doc.body, doc, anywhere: true, block: (e) => e.localName === "hr" || hasBlock(e),
      holder: (it, same, root) => { let hold = (it.node ?? it.el).parentNode; for (let e = hold; e && e !== root; e = e.parentNode) if (MARKED.includes(e.localName) || plainTags.includes(e.localName) || (e.localName === "a" && !same)) hold = e.parentNode; return hold; },
      hollow: ({ root }, empty) => { for (const n of empty) { let e = n.parentNode; n.remove(); while (e && e !== root && !e.childNodes.length && !e.id && !isBlock(e)) { const over = e.parentNode; e.remove(); e = over; } } },
      inline: (runs, near, look, hold = null) => runs.map((r) => {
        // (words of a link that stays the same stay in it)
        const a = r.href && r.href === look?.r.href && !r.pic ? up(near?.node?.parentNode ?? null, ["a"]) : null;
        let n = runHtml(a ? { ...r, href: undefined } : r, doc, data, look?.r);
        const wrap = (e) => { const o = e.cloneNode(false); o.removeAttribute("id"); o.append(n); n = o; };
        for (let e = near?.node?.parentNode; e && e !== hold && !isBlock(e) && !r.pic; e = e.parentNode) if (plainTags.includes(e.localName)) wrap(e); else if (MARKED.includes(e.localName) && e.attributes.length) { const s = doc.createElement("span"); for (const x of e.attributes) s.setAttribute(x.name, x.value); wrap(s); } // (bold words with a colour of their own, no longer bold)
        if (a && !(hold && a.contains(hold))) wrap(a);
        return n;
      }),
      start: (u, nodes) => { const first = u.nodes.find((x) => x.parentNode === u.root); if (first) first.before(...nodes); else u.root.prepend(...nodes); },
      remove: (u) => { for (const it of htmlItems(u, pic)) if (it.node) it.node.nodeValue = ""; else it.el.remove(); for (const n of u.nodes) if (n.nodeType === 1 && !n.textContent.trim() && !n.querySelector("img, script, style") && n.localName !== "img") n.remove(); tidy(u.root, ["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "li", "ul", "ol", "blockquote", "div"]); },
      column: (t, at, more) => columnIn([...t.querySelectorAll(":scope > colgroup > col, :scope > col")], at, more, (c, n) => (n ? c.setAttribute("span", n) : c.getAttribute("span") || 1)),
      turn: (u, o, b) => {
        const el = u.root, sameBut = shape({ ...o, align: null }) === shape({ ...b, align: null });
        if (o.kind === "li" && b.kind === "li" && o.depth === b.depth && ["todo", "done"].includes(o.list) && ["todo", "done"].includes(b.list)) { const li = up(el, ["li"]), box = li.querySelector("input[type=checkbox]"); li.setAttribute("data-checked", String(b.list === "done")); box?.toggleAttribute("checked", b.list === "done"); return; }
        if (!/^(p|h[1-6])$/.test(el.localName) || o.kind === "li" || (!sameBut && !/^(p|h\d)$/.test(b.kind)) || o.kind === "quote") complex("another kind of piece");
        if (sameBut || o.align !== b.align) { el.style.textAlign = b.align ?? ""; if (!el.getAttribute("style")) el.removeAttribute("style"); }
        if (sameBut) return;
        const made = doc.createElement(b.kind);
        for (const a of el.attributes) made.setAttribute(a.name, a.value);
        made.append(...el.childNodes); el.replaceWith(made);
        for (const x of c.units) if (x.root === el) x.root = made;
      } };
    Object.assign(c, nested(c, names));
    return c;
  };
  let c = ctx();
  try { if (all) complex("as a whole"); patchBlocks(olds, news, c); } catch (e) {
    console[e instanceof Complex ? "debug" : "warn"]("linked page, not placed:", e.message);
    c = ctx(); c.lost = true; c.check = false; c.doc.body.innerHTML = whole();
  }
  // (a page written out again has its tags and quotes put in order, which nobody asked for: only the change goes in)
  const now = out(c.doc), put = placeIn(text, out(read()), now);
  // (where an item's end isn't written, the line break before the next one counts as either's)
  const loose = (s) => s.split(/(<pre\b[^]*?<\/pre>)/i).map((x, i) => (i % 2 ? x : x.replace(/\s+(?=<\/?(?:li|d[tdl]|[uo]l|dir|menu|p|div|t[rdh]|table|tbody|thead|tfoot|h[1-6]|body|html)\b)|(<\/?(?:li|d[tdl]|[uo]l|dir|menu|p|div|t[rdh]|table|tbody|thead|tfoot|h[1-6]|body|html)\b[^>]*>)\s+/gi, "$1"))).join("");
  const reads = put === null ? null : out(read(put));
  if (reads === now || (reads !== null && loose(reads) === loose(now))) return { text: put, lost: c.lost, check: c.check };
  return { text: now, lost: c.lost || "code", check: c.check };
}

// ---- RTF ----
// rec: where each letter and each paragraph's end stands in the file ({ ch, from, to, … }, docFiles.js readRtf). The file's
// text is taken as paragraphs of letters with its own signs between them, so it changes as the other kinds do; what
// isn't touched is written as it was. null: it can't be placed
const PARAGRAPH = /\\(?:pard|par|s|q[lcrjd]|fi|[lr]i|[lr]in|culi|curi|cufi|s[ab]|s[ab]auto|lis[ab]|sl|slmult|ls|ilvl|outlinelevel|keepn?|(?:no)?widctlpar|hyphpar|t[xbq]r?|tq[cr]|tqdec|tl(?:dot|hyph|ul|th|eq)|(?:ltr|rtl)par|itap|intbl|contextualspace|c[bf]pat|shading|br(?:dr|sp)[a-z]*|wrapdefault|aspalpha|aspnum|faauto|adjustright|pagebb|noline|level|nosnaplinegrid)(?:-?\d+)?(?![a-z\d]) ?/g;
const TAIL = /[{}]|(?:\\[^]|[^{}\\])+/g;
const ON = { b: ["\\b", "\\b0"], i: ["\\i", "\\i0"], u: ["\\ul", "\\ulnone"], s: ["\\strike", "\\strike0"] };
export function patchRtf(rtf, rec, olds, news) {
  const leaves = [], put = (list) => list.map((b) => (isTable(b) ? { ...b, rows: b.rows.map((r) => r.map((c) => ({ ...c, blocks: put(c.blocks) }))) } : (leaves.push({ ...b, src: leaves.length }), leaves.at(-1))));
  const was = put(olds);
  // (where a paragraph's letters begin and end among those of the file, from one on; null: they aren't there)
  let next = 0;
  const span = (b) => {
    const { text, pics } = leafOf(b); let first = -1, last = -1;
    if (pics) return null;
    for (let i = 0; i < text.length;) { const it = rec[next]; if (!it) return null; if (!it.end && (it.ch === text[i] || (/\s/.test(it.ch) && /\s/.test(text[i])))) { if (first < 0) first = next; last = next; i++; } else if (!it.end && !/\s/.test(it.ch)) return null; next++; }
    return [first, last];
  };
  const doc = parse("<r/>"), body = doc.documentElement, info = new WeakMap(), endAt = (i) => { while (i < rec.length && !rec[i].end) i++; return i; };
  const raw = (t, at = null) => [...(t.match(TAIL) ?? [])].map((x) => { const e = doc.createElement("w"); info.set(e, { t: x, ...at }); return e; });
  const units = [];
  let before = 0, k = 0; // (before: where the last paragraph ended; k: its place in rec)
  for (const b of leaves) {
    const mine = span(b); if (!mine) return null;
    const n = leafOf(b).text.length, last = n ? mine[1] : k, e = endAt(Math.max(last, k)), end = rec[e] ?? null, root = doc.createElement("p");
    if (n && mine[0] < k) return null;
    info.set(root, { end: end ? rtf.slice(end.from, end.to) : "", par: !!end?.par, cell: !!end && !end.par });
    const u = { root, from: before, to: end ? end.from : n ? rec[last].to : before, its: [k, e] }; units.push({ ...u, own: { ...u, end, before: rec[k - 1] ?? null } });
    body.append(root);
    before = end ? end.to : n ? rec[last].to : before; k = e + 1;
  }
  // (a stretch of the file, with these letters in it)
  const nodesOf = (from, its, to) => {
    const nodes = [];
    let i = from;
    for (const x of its) {
      if (x.end) continue; // (an empty paragraph the note doesn't show)
      nodes.push(...raw(rtf.slice(i, x.from)));
      const e = x.ch === "\n" ? doc.createElement("br") : doc.createTextNode(x.ch);
      info.set(e, { ...x, t: rtf.slice(x.from, x.to) }); nodes.push(e); i = x.to;
    }
    return [...nodes, ...raw(rtf.slice(i, to))];
  };
  const fill = (u) => {
    if (u.its) {
      u.root.append(...nodesOf(u.from, rec.slice(...u.its), u.to));
      u.its = null;
    }
    return u;
  };
  const items = (u) => [...fill(u).root.childNodes].flatMap((e) => (e.nodeType === 3 ? e.nodeValue.split("").map((ch, off) => ({ ch, node: e, off })) : e.localName === "br" ? [{ ch: "\n", el: e }] : []));
  const P = (u) => info.get(u.root), signOf = (e) => info.get(e)?.t, isRaw = (e) => e?.localName === "w";
  // (the number or bullet written for older readers, and a paragraph's own settings)
  const unlist = (root) => { const es = [...root.childNodes]; for (let i = 0; i + 1 < es.length; i++) if (signOf(es[i]) === "{" && /^\\(listtext|pntext)\b/.test(signOf(es[i + 1]) ?? "")) { let d = 0; do { d += { "{": 1, "}": -1 }[signOf(es[i])] ?? 0; es[i].remove(); i++; } while (d && i < es.length); i--; } };
  const rawOf = (u) => (u.its ? rtf.slice(u.from, rec.slice(...u.its).find((x) => !x.end)?.from ?? u.to) : [...u.root.childNodes].filter(isRaw).map(signOf).join("")), sets = (u) => /\\pard(?![a-z])/.test(rawOf(u).replace(/\{\\(?:listtext|pntext)(?![a-z])[^{}]*\}/g, ""));
  const unitOf = (root) => c.units.find((u) => u.root === root);
  const plainly = (r, near, head) => {
    if (r.pic || ["color", "back", "size", "font", "code"].some((x) => r[x]) || (r.href ?? "") !== (near?.href ?? "")) complex("a look an RTF file gets anew");
    const on = Object.keys(ON).filter((x) => !(x === "b" && head) && !(x === "u" && r.href) && (!near || !!r[x] !== !!near[x])).map((x) => ON[x][r[x] ? 0 : 1]).join(""), v = r.sup ? "sup" : r.sub ? "sub" : "";
    return on + (near && v === near.v ? "" : { sup: "\\super", sub: "\\sub", "": "\\nosupersub" }[v]);
  };
  const typed = (r, near, head = false) => { const on = plainly(r, near, head), t = []; r.text.split("\n").forEach((x, i) => { if (i) { const e = doc.createElement("br"); info.set(e, { t: "\\line " }); t.push(e); } if (x) { const e = doc.createTextNode(x); info.set(e, { ...near, t: null, ch: null }); t.push(e); } }); return on ? [...raw("{"), ...raw(on + " "), ...t, ...raw("}")] : t; };
  // (a look as the file says it, from nothing: for words, or a paragraph, that stand somewhere else now)
  const asBefore = (x) => `\\plain${(x.look ?? "").split(" ").filter(Boolean).map((k) => `\\${k}`).join("")}${Object.keys(ON).filter((k) => x[k] && !(k === "u" && x.href)).map((k) => ON[k][0]).join("")}${x.v === "sup" ? "\\super" : x.v === "sub" ? "\\sub" : ""}\\uc${x.uc ?? 1} `;
  const brought = (r, near, same) => {
    if (r.pic || ["color", "back", "size", "font", "code"].some((x) => r[x])) complex("a look an RTF file gets anew");
    const link = r.href && !same, t = [], own = { ...near, t: null, ch: null, href: r.href, b: !!r.b, i: !!r.i, u: !!r.u, s: !!r.s, v: r.sup ? "sup" : r.sub ? "sub" : "" };
    r.text.split("\n").forEach((x, i) => { if (i) { const e = doc.createElement("br"); info.set(e, { t: "\\line " }); t.push(e); } if (x) { const e = doc.createTextNode(x); info.set(e, own); t.push(e); } });
    return [...raw(link ? `{\\field{\\*\\fldinst{HYPERLINK "${rtfText(r.href.replace(/"/g, "%22"))}"}}{\\fldrslt{` : "{"), ...raw(asBefore(own)), ...t, ...raw(link ? "}}}" : "}")];
  };
  // (a paragraph that goes to another place, as the file has it: from its own settings to its end, in a group of its own, so
  // that what comes after it is as it was)
  const taken = (b) => {
    const { from, to, its, end, before } = (c.units[b.src] ?? complex("a piece not found")).own ?? complex("a piece not found"), list = rec.slice(...its).filter((x) => !x.end), one = list[0]?.from ?? to, mine = end?.pard && end.pard.from >= from && end.pard.from < one;
    if (!end?.par || (!mine && !before)) complex("a paragraph with no end of its own");
    const start = mine ? end.pard.from : from, as = mine ? end.pard : before, t = rtf.slice(start, to).replace(/\\[^]/g, "");
    let d = 0, least = 0; for (const x of t) { if (x === "{") d++; else if (x === "}") least = Math.min(least, --d); }
    if (d || least || as.depth !== end.depth || as.href || /\\(?:sect|sectd|trowd|row|cell|intbl)(?![a-z])/.test(rtf.slice(start, to))) complex("a paragraph that isn't whole");
    const set = mine ? "" : `\\pard${(rtf.slice(end.pard?.from ?? complex("no beginning"), from).replace(/\{[^{}]*\}/g, "").match(PARAGRAPH) ?? []).filter((x) => !/^\\(?:pard?|pagebb)(?![a-z])/.test(x)).map((x) => x.trim()).join("")}`;
    if (/\\intbl(?![a-z])/.test(set)) complex("a cell of a table");
    const root = doc.createElement("p");
    root.append(...raw("{"), ...raw(`${set}${asBefore(as)}`), ...nodesOf(start, list, to));
    return root;
  };
  const c = { lost: false, units, items, sign: (it) => info.get(it.node ?? it.el)?.look ?? "", holder: (it, same, root) => root, make: () => complex("a table"), turn: () => complex("another kind of paragraph"),
    inline: (runs, near, _look, _hold, from) => { c.check = true; const x = near ? info.get(near.node ?? near.el) : null; return runs.flatMap((r) => (from && x ? brought(r, x, from.same) : typed(r, x))); },
    // (words after a link, and not in it: past the end of its group)
    past: (next, it, same) => { let n = same ? 0 : info.get(it.node ?? it.el)?.out ?? 0; while (n && isRaw(next) && next.nextSibling) { if (signOf(next) === "}") n--; else if (signOf(next) === "{") complex("inside a link"); next = next.nextSibling; } return n && signOf(next) === "}" ? null : next; },
    start: (u, nodes) => { const first = [...u.root.childNodes].find((e) => !isRaw(e)); if (first) first.before(...nodes); else u.root.append(...nodes); },
    hollow: (u, empty) => empty.forEach((n) => n.remove()),
    split: (u, it) => {
      c.check = true;
      const two = doc.createElement("p"), next = cut(u.root, it, c), { end, par, cell } = P(u);
      if (/\\pagebb(?![a-z0])/.test(rawOf(u))) two.append(...raw("\\pagebb0 "));
      for (let e = next; e;) { const after = e.nextSibling; two.append(e); e = after; }
      u.root.after(two);
      info.set(two, { end, par, cell }); Object.assign(P(u), { end: "\\par ", par: true, cell: false });
      return { root: two };
    },
    join: (u, v) => {
      c.check = true;
      if (!P(u).par || u.root.nextSibling !== v.root || /\\(trowd|sect|sectd|row|cell)(?![a-z])/.test(rawOf(v))) complex("two places");
      unlist(v.root);
      if (sets(v)) {
        const next = unitOf(v.root.nextSibling);
        // (the next paragraph goes on with the settings of this one: they are said there now)
        if (next && !sets(next)) fill(next).root.prepend(...raw([...v.root.childNodes].filter(isRaw).flatMap((e) => signOf(e).match(PARAGRAPH) ?? []).join("")));
        for (const e of [...v.root.childNodes]) if (isRaw(e)) info.set(e, { t: signOf(e).replace(PARAGRAPH, "") });
      }
      const { end, par, cell } = P(v);
      u.root.append(...v.root.childNodes); Object.assign(P(u), { end, par, cell }); v.root.remove();
    },
    remove: (u) => {
      c.check = true;
      const one = unitOf(u.root.previousSibling);
      fill(u); for (const e of [...u.root.childNodes]) if (!isRaw(e)) e.remove();
      if (P(u).par) { unlist(u.root); P(u).end = ""; } else if (one && P(one).par) c.join(fill(one), u);
    },
    insert: (batch, prev, next, all) => {
      c.check = true;
      const place = (root, one, next) => {
        const two = unit(next);
        info.set(root, { end: "\\par}\n", par: true, cell: false });
        if (one) { if (!P(one).par) complex("the end of a cell"); one.root.after(root); return; }
        const es = two ? [...fill(two).root.childNodes] : [], k0 = es.findIndex((e) => !isRaw(e)), k1 = es.findLastIndex((e, i) => i < (k0 < 0 ? es.length : k0) && /\\pard(?![a-z])/.test(signOf(e) ?? ""));
        if (k1 < 0) complex("no beginning");
        const t = signOf(es[k1]), z = t.lastIndexOf("\\pard");
        root.prepend(...es.slice(0, k1), ...raw(t.slice(0, z))); info.set(es[k1], { t: t.slice(z) }); two.root.before(root);
      };
      const unit = (x) => (x ? (x.el ? unitOf(x.el) : c.units[x.src]) : null);
      let one = unit(prev), like = prev;
      for (const b of batch) {
        if (isTable(b) || b.kind === "hr") complex("a piece an RTF file gets anew");
        const head = /^h\d$/.test(b.kind);
        let root;
        if (b.from) {
          if (shape(b.from) !== shape(b)) complex("another kind of paragraph");
          root = taken(b.from); place(root, one, next);
          patchWords({ root }, b.from, b, c);
        } else if (one && shape(like) === shape(b)) { // (a new line after a paragraph: it goes on as that one)
          const last = items(one).at(-1), made = last ? c.split(one, last) : null;
          if (!made) { root = doc.createElement("p"); one.root.after(root); info.set(root, { ...P(one) }); Object.assign(P(one), { end: "\\par ", par: true, cell: false }); root.append(...b.runs.flatMap((r) => typed(r, null, head))); } else {
            root = made.root;
            const near = info.get(last.node ?? last.el), go = c.past(root.firstChild, last, !near.href);
            const nodes = b.runs.flatMap((r) => typed(r, near.href ? { ...near, href: undefined, u: undefined } : near, head));
            if (go) go.before(...nodes); else root.append(...nodes);
          }
        } else {
          const same = nearest(all, (x) => shape(x) === shape(b) && sets(units[x.src]), prev ?? next);
          if (!same && b.kind !== "p") complex("a kind of paragraph the file has none of");
          const set = same ? rawOf({ ...units[same.src], its: units[same.src].its ?? null }).replace(/^[^]*(?=\\pard(?![a-z]))/, "").replace(/\{[^{}]*\}/g, "").replace(/[{}]/g, "").trimEnd() : "\\pard";
          root = doc.createElement("p");
          root.append(...raw("{"), ...raw(`${set} `), ...b.runs.flatMap((r) => typed(r, null, head)));
          place(root, one, next);
        }
        one = { root }; c.units.push(one); like = b;
      }
      return { kind: "made", el: one.root };
    } };
  try { patchBlocks(was, joined(news), c); } catch (e) { console[e instanceof Complex ? "debug" : "warn"]("linked file, not placed:", e.message); return null; }
  // (a code word ends at the first space or sign: one is put where a letter comes to stand right after it)
  const asRead = new Map(units.filter((x) => x.its).map((x) => [x.root, x]));
  const out = []; let end = ""; // (its last letters)
  const add = (t) => { if (!t) return; if (/^[a-z0-9 -]/i.test(t) && /\\[a-z]+-?\d*$/i.test(end)) { out.push(" "); end = " "; } out.push(t); end = (end + t.slice(-40)).slice(-40); };
  // (a letter's stand-in for older readers is one sign: where the file counts them another way, that's said beside it)
  const words = (t, uc) => { const x = rtfText(t); return (uc ?? 1) !== 1 && x.includes("\\u") ? `{\\uc1 ${x}}` : x; };
  for (const u of body.children) {
    const own = asRead.get(u);
    if (own) add(rtf.slice(own.from, own.to)); else for (const e of u.childNodes) {
      const { t, ch, uc } = info.get(e) ?? {}, v = e.nodeValue;
      if (e.nodeType !== 3 || v === ch) { add(t ?? ""); continue; }
      const i = t ? v.indexOf(ch) : -1;
      if (i < 0) add(words(v, uc)); else { add(words(v.slice(0, i), uc)); add(t); add(words(v.slice(i + ch.length), uc)); }
    }
    add(info.get(u).end);
  }
  add(rtf.slice(before));
  return { rtf: out.join(""), check: c.check };
}

// ---- the last look ----
// What is about to be saved is read again as a file, by these readers and nothing of what wrote it: every letter's whole
// look (with what its paragraph's style gives it, except what the note shows), its link, and what stands between letters
// (a bookmark, a comment). A letter that stayed has to have what it had: harmed() says whether one hasn't.
// A file seen: { count: how many paragraphs, of(k): the letters of one, without spaces: items with own, full (looks by
// name) and link, sign(k): all it says, as written (the same: nothing in it is another way), env: the styles and links it
// takes its looks from, spots(): what stands between letters, [{ key, unit, off: how many letters before it in there }] }
// (each paragraph is only looked into where it's asked for: in a long file that's the few that changed)
const own = (names, get) => { const o = {}; for (const e of names) for (const [k, v] of get(e)) if (!(k in o)) o[k] = v; return o; };
const real = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
const solidIn = (x) => x.pic || /\S/.test(x.ch);
function seenIn(root, units, items, lookAt, hiddenKey, env, sign) {
  const looks = new Map(), got = [], signs = [];
  const of = (k) => (got[k] ??= items(units[k]).filter(solidIn).map((x) => { const el = x.node?.parentNode ?? x.el.parentNode; if (!looks.has(el)) looks.set(el, lookAt(el, units[k])); return { ...x, ...looks.get(el) }; }));
  const spots = () => {
    const at = new Map(), heads = units.map((u, k) => { for (const n of u.nodes ?? [u.root]) at.set(n, k); return u.nodes?.[0] ?? u.root; }), out = [];
    const walk = root.ownerDocument.createTreeWalker(root, 129); // (elements and comments)
    for (let el = walk.currentNode; el; el = walk.nextNode()) {
      const key = hiddenKey(el); if (!key) continue;
      let e = el; while (e && !at.has(e)) e = e.parentNode;
      if (e) { const unit = at.get(e); out.push({ key, el, unit, get off() { return of(unit).filter((x) => (x.node ?? x.el).compareDocumentPosition(el) & 4).length; } }); continue; }
      let lo = 0, hi = heads.length; while (lo < hi) { const c = (lo + hi) >> 1; if (heads[c].compareDocumentPosition(el) & 4) lo = c + 1; else hi = c; }
      out.push({ key, el, unit: lo, off: 0 });
    }
    return out;
  };
  return { count: units.length, of, sign: (k) => (signs[k] ??= sign(units[k])), env, spots };
}
const attrs = (e, skip) => [...(e?.attributes ?? [])].filter((a) => a.prefix !== "xmlns" && a.name !== "xmlns" && !skip.test(a.localName)).map((a) => `${a.localName}=${a.value}`).sort().join(" ");
const asXml = (e) => new XMLSerializer().serializeToString(e);
export function seenDocx(doc, styles, rels) {
  const by = new Map([...(styles?.getElementsByTagNameNS(W, "style") ?? [])].map((s) => [s.getAttributeNS(W, "styleId"), s])), to = new Map([...(rels?.documentElement.children ?? [])].map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
  const plain = [...by.values()].find((x) => x.getAttributeNS(W, "type") === "paragraph" && ["1", "true"].includes(x.getAttributeNS(W, "default"))), rest = styles?.getElementsByTagNameNS(W, "rPrDefault")[0]?.firstElementChild;
  const chain = (s) => { const out = []; for (let k = 0; s && k < 10; k++, s = by.get(val(w(s, "basedOn")))) out.push(w(s, "rPr")); return out; };
  const props = (pr) => [...(pr?.children ?? [])].filter((x) => !/^(b|bCs|i|iCs|u|strike|vertAlign|lang|noProof|rStyle)$/.test(x.localName)).flatMap((x) => {
    if (x.localName === "rFonts") return [...x.attributes].map((a) => [`font ${a.localName}`, a.value]);
    const v = attrs(x, /^rsid/), none = /^val=(0|false|off|none|auto)$/.test(v) || (/^szC?s?$/.test(x.localName) && v === "val=20");
    return [[x.localName, none ? "" : v || "on"]];
  });
  return seenIn(doc.documentElement, docxUnits(doc), docxItems, (el, { root }) => {
    const r = el.localName === "r" ? el : up(el, ["r"]), pr = r && w(r, "rPr"), mine = [pr, ...chain(by.get(val(pr && w(pr, "rStyle"))))], p = w(root, "pPr"), in_ = [];
    for (let e = r?.parentNode; e && e !== root; e = e.parentNode) if (!["hyperlink", "sdtContent"].includes(e.localName)) in_.push(e.localName);
    const a = up(el, ["hyperlink"], root), inside = [["in", in_.join(" ")]];
    return { own: real(own([...mine, inside], (x) => (Array.isArray(x) ? [x[0]] : props(x)))), full: real(own([...mine, ...chain(by.get(val(p && w(p, "pStyle"))) ?? plain), rest, inside], (x) => (Array.isArray(x) ? [x[0]] : props(x)))), link: a ? `${to.get(a.getAttributeNS(R, "id")) ?? ""} ${attrs(a, /^(id|history|rsid.*)$/)}` : "",
      para: p ? [...p.children].filter((x) => !["rPr", "sectPr", "pPrChange", "pageBreakBefore"].includes(x.localName)).map(asXml).join("") : "" };
  }, (n) => (n.nodeType !== 1 ? null : ENDS.test(n.localName) ? `${n.localName} ${n.getAttributeNS(W, "id")}` : n.localName === "fldChar" ? `field ${n.getAttributeNS(W, "fldCharType")}` : /^(commentReference|instrText|delText|drawing|pict|object|sym|oMath)$/.test(n.localName) && !inside(n, ["AlternateContent", "object"]) ? `${n.localName} ${/^(instrText|delText)$/.test(n.localName) ? n.textContent : n.getAttributeNS(W, "id") ?? ""}` : null),
  new Map(/** @type {[string, string][]} */ ([...[...by].map(([k, s]) => [`style ${k}`, asXml(s)]), ["rest", rest ? asXml(rest) : ""], ...[...to].map(([k, t]) => [`to ${k}`, t])])), ({ root }) => asXml(root));
}
export function seenOdt(doc, styles) {
  const by = new Map([styles, doc].flatMap((d) => [...(d?.getElementsByTagNameNS(S, "style") ?? [])].map((s) => [`${s.getAttributeNS(S, "family")} ${s.getAttributeNS(S, "name")}`, s]))), rest = [...(styles?.getElementsByTagNameNS(S, "default-style") ?? [])].find((x) => x.getAttributeNS(S, "family") === "paragraph"), name = (e) => e.getAttributeNS(T, "style-name");
  const part = (s, k) => [...(s?.children ?? [])].find((x) => x.localName === k), chain = (kind, n) => { const out = []; let s = by.get(`${kind} ${n}`); for (let k = 0; s && k < 10; k++, s = by.get(`${kind} ${s.getAttributeNS(S, "parent-style-name")}`)) out.push(s); return out; };
  const props = (s) => (Array.isArray(s) ? [s] : [...(part(s, "text-properties")?.attributes ?? [])].filter((x) => x.prefix !== "xmlns" && !SHOWN.test(x.localName) && !/rsid|language|country/.test(x.localName)).map((x) => (x.localName === "use-window-font-color" ? ["color", x.value === "true" ? "" : undefined] : [x.localName, /^(none|normal|transparent)$/.test(x.value) ? "" : x.value])).filter((x) => x[1] !== undefined));
  return seenIn(doc.documentElement, odtUnits(doc), odtItems, (el, { root }) => {
    const mine = [], in_ = [];
    for (let e = el; e && e !== root; e = e.parentNode) if (e.localName === "span") mine.push(...chain("text", name(e))); else if (e.localName !== "a") in_.push(e.localName);
    const a = el.localName === "a" ? el : up(el, ["a"], root), ps = chain("paragraph", name(root)), inside = ["in", in_.join(" ")];
    return { own: real(own([...mine, inside], props)), full: real(own([...mine, ...ps, rest, inside], props)), link: a ? attrs(a, /^$/) : "", para: ps.map((s) => attrs(part(s, "paragraph-properties"), /^$/) + (part(s, "paragraph-properties")?.innerHTML ?? "")).join("|") };
  }, (n) => (n.nodeType === 1 && /^(bookmark|reference-mark|change|annotation|toc-mark|alphabetical-index-mark|user-index-mark|note$|frame$)/.test(n.localName) && !inside(n, ["tracked-changes", "annotation"]) ? `${n.localName} ${n.getAttributeNS(T, "name") ?? n.getAttributeNS(T, "change-id") ?? n.getAttributeNS(T, "id") ?? ""}` : null),
  new Map(/** @type {[string, string][]} */ ([...[...by].map(([k, s]) => [k, asXml(s)]), ["rest", rest ? asXml(rest) : ""]])), ({ root }) => asXml(root));
}
export function seenHtml(doc, pic) {
  const props = (e) => [...[...e.style].filter((k) => k !== "text-align" && !(MARKED.includes(e.localName) && /^(font-weight|font-style|text-decoration)/.test(k))).map((k) => [k, e.style.getPropertyValue(k)]), ...[...e.classList].map((c) => [`.${c}`, "on"]), ...[...e.attributes].filter((a) => !/^(style|class|id|start|value|align|data-(type|checked))$/.test(a.name)).map((a) => [a.name, a.value || "on"])];
  const tag = (e) => (MARKED.includes(e.localName) || ["span", "a", "font"].includes(e.localName) ? [] : [[`<${e.localName}>`, "on"]]);
  return seenIn(doc.documentElement, htmlUnits(doc, pic), (u) => htmlItems(u, pic), (el, { root }) => {
    const mine = []; let link = "";
    for (let e = el; e && e !== root && !isBlock(e); e = e.parentNode) if (e.localName === "a" && e.hasAttribute("href")) link = attrs(e, /^id$/); else mine.push(e);
    const inline = mine.length ? own(mine, (e) => [...props(e), ...tag(e)]) : {};
    return { own: inline, full: own([inline, root], (x) => (x === inline ? Object.entries(x) : props(x))), link, para: attrs(root, /^$/) };
  }, (n) => (n.nodeType === 8 ? `comment ${n.data}` : n.nodeType !== 1 || n.localName === "hr" ? null : NO_WORDS.includes(n.localName) || /^(img|input|button|select|textarea|video|audio|canvas|svg)$/.test(n.localName) ? `${n.localName} ${attrs(n, /^(style|class|width|height)$/)}` : n.id && !n.textContent ? `#${n.id}` : null),
  new Map(), ({ root, nodes }) => root.cloneNode(false).outerHTML + nodes.map((n) => n.outerHTML ?? (n.nodeType === 8 ? `<!--${n.data}-->` : n.nodeValue)).join("").trim());
}
const SPOT = /\\(bkmkstart|bkmkend|footnote|pict|annotation|atnid|shp|object|xe|tc)(?![a-z])[^{}]*/g;
export function seenRtf(rtf, rec) {
  const units = [], spots = [], looks = new Map();
  let was = 0, unit = null;
  for (const x of rec) {
    if (x.from > was) { const t = rtf.slice(was, x.from); if (t.length > 2) for (const m of t.matchAll(SPOT)) spots.push({ key: m[0].trim(), unit: unit ? units.length - 1 : units.length, off: unit?.ls.length ?? 0 }); }
    was = x.to;
    if (x.end) { unit = null; continue; }
    if (!solidIn(x)) continue;
    if (!unit) units.push(unit = { ls: [], text: "" });
    unit.ls.push(x); unit.text += x.ch;
  }
  const lookOf = (x) => { const k = x.look ?? ""; if (!looks.has(k)) looks.set(k, Object.fromEntries(k.split(" ").filter((y) => y && y !== "cf0").map((y) => [y.replace(/-?\d+$/, ""), y]))); return looks.get(k); };
  const sign = (k) => { const { ls, text } = units[k]; let out = text, l = null; ls.forEach((x, i) => { if (x.look !== l) out += `\u0001${i} ${x.look}`; l = x.look; }); return out; };
  return { count: units.length, of: (k) => (units[k].seen ??= units[k].ls.map((x) => { const look = lookOf(x); return { ...x, own: look, full: look, link: "", para: "" }; })), text: (k) => units[k].text, sign, env: new Map(), spots: () => spots };
}
// (what a person changed themselves about some words)
const CHANGED = { color: /^(color|cf|themeColor)$/, back: /^(highlight|shd|background|cb|chcbpat|chshdng)/, size: /^(sz|font-size|fs)/, font: /^(font|f$)/, code: /^(font|f$|shd|sz|background)/, href: /^(color|cf|text-underline)/ };
// was: what was seen of the file first read, now: of the one to be saved. olds: the blocks first read, each letter with its
// place in them (trailOf), news: the note's. loose: every paragraph is looked at, not only the ones that differ
export function harmed(was, now, olds, news, loose = false) {
  const solid = (bs) => bs.flatMap((b) => letters(b.runs).flatMap((l, at) => (solidIn(l) ? [{ ...l, b, at }] : []))), some = (b) => b.kind !== "hr" && /\S/.test(leafOf(b).text), O = leaves(olds), N = leaves(news).filter(some);
  const starts = []; let all = 0; for (const b of O) { starts.push(all); all += leafOf(b).text.length + 1; }
  const homeOf = (id) => { let lo = 0, hi = starts.length; while (lo < hi) { const c = (lo + hi) >> 1; if (starts[c] <= id) lo = c + 1; else hi = c; } return lo - 1; };
  // Which paragraphs of the file each old one is: [the old ones, the file's] (one with no mark of its own: what stands between its neighbours')
  const groups = [], groupOf = new Map(), add = (bs, us) => { const g = { bs, us }; for (const b of bs) groupOf.set(b, g); groups.push(g); };
  if (was.text) { // (RTF has no marks: its paragraphs stand in the same order)
    const shown = O.filter(some), flat = (b) => leafOf(b).text.replace(/\s+/g, "");
    if (shown.length === was.count && shown.every((b, k) => flat(b) === was.text(k))) shown.forEach((b, k) => add([b], [k])); else add(shown, Array.from({ length: was.count }, (_, k) => k));
  } else {
    let free = [], last = -1;
    const between = (to) => { if (free.length) add(free, Array.from({ length: Math.max(0, to - last - 1) }, (_, k) => last + 1 + k)); free = []; };
    for (const b of O.filter(some)) if (b.src === undefined) free.push(b); else { between(b.src); add([b], [b.src]); last = b.src; }
    between(was.count);
  }
  // (a letter first read, as it was in the file: { l, it }; null: it isn't in there, as a footnote's words under the text)
  const opened = (g) => (g.map ??= (() => { const ls = solid(g.bs), m = placed(ls, g.us.flatMap((u) => was.of(u))); return new Map(m?.map((it, k) => [ls[k].id, { l: ls[k], it }]) ?? []); })());
  const before = (id) => { const g = id >= 0 && groupOf.get(O[homeOf(id)]); return (g && opened(g).get(id)) || null; };
  // Which paragraph each of the note's is now: the ones nothing was done to, and that are written as they were, say so themselves
  const same = new Map();
  if (!loose && [...was.env].every(([k, v]) => now.env.get(k) === v)) {
    const ids = (was.ids ??= (() => { const m = new Map(), l = Array.from({ length: was.count }, (_, k) => { const s = was.sign(k); if (!m.has(s)) m.set(s, m.size); return m.get(s); }); return { m, l }; })());
    const to = new Map(shared(ids.l, Array.from({ length: now.count }, (_, k) => ids.m.get(now.sign(k)) ?? -1 - k)));
    const pairs = N.flatMap((b, j) => {
      const id = firstId(b), i = id === null ? -1 : homeOf(id), o = O[i], g = o && groupOf.get(o);
      return o && g.us.length === 1 && g.bs.length === 1 && to.has(g.us[0]) && untouched(o, b, starts[i]) ? [[j, to.get(g.us[0]), g.us[0]]] : [];
    });
    for (const [j, v, u] of rising(pairs)) same.set(j, [v, u]);
  }
  const done = new Set([...same.values()].map((x) => x[1]));
  // (the others, between those: [the letter in the note, the letter in the file])
  const put = [], whereOf = new Map(); // (put: [letter, item, its paragraph in the file, which letter of it])
  const fits = (bs, us) => {
    const items = us.flatMap((u) => now.of(u).map((it, k) => ({ it, u, k }))), m = (ls, list) => placed(ls, list.map((x) => x.it))?.map((it) => list.find((x) => x.it === it));
    const quick = (ls, list) => { const got = placed(ls, list.map((x) => x.it)); if (!got) return null; let k = 0; return got.map((it) => { while (list[k].it !== it) k++; return list[k]; }); };
    const ls = solid(bs), one = quick(ls, items) ?? (ls.length < 50 ? m(ls, items) : null);
    if (one) { ls.forEach((l, k) => put.push([l, one[k].it, one[k].u, one[k].k])); return true; }
    // (words the note has from elsewhere, as footnotes under the text, aren't in there: then paragraph by paragraph)
    let at = 0;
    for (const b of bs) {
      const mine = solid([b]), known = mine.some((l) => l.id === null || before(l.id)), u = known ? us.findIndex((x, k) => k >= at && placed(mine, now.of(x))) : -1;
      if (u < 0) { if (known) return false; continue; }
      const got = quick(mine, now.of(us[u]).map((it, k) => ({ it, u: us[u], k })));
      mine.forEach((l, k) => put.push([l, got[k].it, us[u], got[k].k])); at = u + 1;
    }
    return true;
  };
  let j0 = 0, v0 = 0, ok = true;
  for (const [j, [v]] of [...same, [N.length, [now.count]]]) {
    if (ok && (j > j0 || v > v0)) ok = fits(N.slice(j0, j), Array.from({ length: v - v0 }, (_, k) => v0 + k));
    j0 = j + 1; v0 = v + 1;
  }
  if (!ok) return loose || !same.size ? "words" : harmed(was, now, olds, news, true);
  // Is a letter's look or link another one?
  const other = (o, n, it) => {
    if (n.pic || it.sym || it.note || o.it.note || o.it.sym) return null;
    const changed = Object.keys(CHANGED).filter((k) => (o.l.r[k] ?? "") !== (n.r[k] ?? "")).map((k) => CHANGED[k]), part = textual(o.l.b) === textual(n.b) ? "full" : "own", a = o.it[part], b = it[part];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k] && !changed.some((c) => c.test(k))) return `look ${k}: ${a[k]} > ${b[k]}`;
    return (o.l.r.href ?? "") === (n.r.href ?? "") && o.it.link !== it.link ? `link: ${o.it.link} > ${it.link}` : null;
  };
  for (const [n, it] of put) for (const id of [n.id, ...(n.or ?? [])]) {
    if (id === UNKNOWN) return "words taken out long ago";
    const o = id === null ? null : before(id), why = o && other(o, n, it);
    if (why) return why;
  }
  // (where each letter first read is now: paragraph and place in the file)
  const here = new Uint8Array(all); for (const b of N) for (const r of b.runs) for (const x of r.ids ?? []) if (x >= 0) here[x] = 1;
  for (const [n] of put) n.or?.forEach((x) => { if (x >= 0) here[x] = 1; });
  // (a word that was in the file, and is no more, and one that says the same and came as a new one: that may be it, however
  // it came back. With another look, that's a change nobody made)
  const typed = new Map(); // (word → [[letter, item, which letter of the word]])
  for (let k = 0; k < put.length;) {
    const { b } = put[k][0]; let z = k; while (z < put.length && put[z][0].b === b) z++;
    if (put.slice(k, z).some((x) => x[0].id === null)) { const at = new Map(put.slice(k, z).map((x) => [x[0].at, x])); for (const m of leafOf(b).text.matchAll(ANY)) { const mine = Array.from({ length: m[0].length }, (_, i) => at.get(m.index + i)).flatMap((x, i) => (x && x[0].id === null ? [[x[0], x[1], i]] : [])); if (m[0].length > 1 && mine.length) typed.set(m[0], [...(typed.get(m[0]) ?? []), mine]); } }
    k = z;
  }
  if (typed.size) for (const [i, b] of O.entries()) {
    const { text } = leafOf(b), from = starts[i];
    let gone = false; for (let k = 0; k < text.length && !gone; k++) gone = !here[from + k] && /\S/.test(text[k]);
    if (gone) for (const m of text.matchAll(ANY)) for (const mine of typed.get(m[0]) ?? []) for (const [n, it, k] of mine) {
      if (here[from + m.index + k]) continue;
      const o = before(from + m.index + k), why = o && other(o, n, it);
      if (why) return `came back with another ${why}`;
    }
  }
  // (what stood between two letters that stayed stands between them still)
  const spots = was.spots().filter((h) => !done.has(h.unit));
  if (spots.length) {
    for (const [l, , u, k] of put) if (l.id !== null) whereOf.set(l.id, [u, k]);
    const back = new Map(); for (const g of groups) for (const u of g.us) back.set(u, g);
    const fixed = new Map([...same.values()].map(([v, u]) => [u, v])), into = new Map(); // (the file's letter → its place now)
    const places = (u) => { if (into.has(u)) return into.get(u); const list = was.of(u), v = fixed.get(u); let out; if (v !== undefined) out = list.map((_, k) => [v, k]); else { const at = new Map(list.map((x, k) => [x, k])); out = Array(list.length).fill(null); const g = back.get(u); if (g) for (const [id, { it }] of opened(g)) if (at.has(it) && whereOf.has(id)) out[at.get(it)] = whereOf.get(id); } into.set(u, out); return out; };
    const shown = (h) => { const g = h.el && /^(drawing|pict|object|img|frame)/.test(h.key) && back.get(h.unit); return !!g && [...opened(g).values()].some((x) => x.it.el === h.el); };
    const next = now.spots(), keys = new Map(); for (const h of next) keys.set(h.key, [...(keys.get(h.key) ?? []), h]);
    const less = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
    for (const h of spots) {
      let u = h.unit, k = h.off - 1; while (k < 0 && u > 0) { u--; k = was.of(u).length - 1; }
      let u2 = h.unit, k2 = h.off; while (u2 < was.count && k2 >= was.of(u2).length) { u2++; k2 = 0; }
      const x = k < 0 ? null : places(u)[k], y = u2 < was.count ? places(u2)[k2] : null;
      if (!x || !y || !less(x, y) || shown(h)) continue;
      if (!keys.get(h.key)?.some((s) => { const at = [s.unit, s.off]; return less(x, at) && !less(y, at); })) return `gone: ${h.key}`;
    }
  }
  // (a paragraph nobody joined or turned has its own settings)
  const lines = new Map(); for (const x of put) { const l = lines.get(x[0].b); if (l) l.push(x); else lines.set(x[0].b, [x]); }
  for (const [b, ls] of lines) {
    const o = before(ls.find((x) => x[0].id !== null)?.[0].id ?? -1);
    if (!o || shape(o.l.b) !== shape(b) || o.l.b.cont || b.cont) continue;
    const mine = solid([o.l.b]).map((l) => l.id), ids = ls.map((x) => x[0].id).filter((x) => x !== null);
    // (nor has one that only lost or got some words)
    const its = new Set(mine);
    if (2 * ids.length > ls.length && ids.every((x) => its.has(x)) && o.it.para !== ls[0][1].para) return `paragraph: ${o.it.para} > ${ls[0][1].para}`;
  }
  return null;
}

// ---- marks ----
export const mark = (i, info = null) => `\uE000nb${i}${info ? `,${info.list},${info.n ?? ""}` : ""}\uE001`;
const MARKS = new RegExp(`(<code[^>]*>)?${MARK.source}( *)`, "g");
export const unmarked = (html) => html.replace(MARKS, (m, code, _i, _l, _n, gap) => (code ? code + gap : ""));
