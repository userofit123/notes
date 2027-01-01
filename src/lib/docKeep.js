// A linked file is the person's own: saving a change back touches only the piece that was changed, and everything else
// in the file (its styles, pictures, comments, footnotes, headers, a web page's code) stays as it was.
// How: when a file is read, each of its paragraphs gets a mark that goes through the reading with it, so every block of
// the note knows the paragraph it came from (docWrite.js MARK, block.src). On saving, the note's blocks are compared with
// the ones first read, and only what differs is written into the file as it was opened. What can't be placed that way
// throws Complex: then the file's text is written anew inside the same file, and the person is asked first (core/linked.js).
import JSZip from "jszip";
import { MARK, isBlock, joined, docxBlocks, docxRun, docxProps, docxParaProps, docxLists, docxNums, DOCX_STYLES, W_NS, odtBlocks, odtPara, odtRun, odtWords, spanProps, odtLists, odtStyles, ODT_LIST, ODT_NS, rtfText } from "./docWrite.js";

export class Complex extends Error {}
const complex = (why) => { throw new Complex(why); };

// ---- plain text: the file's own encoding, byte mark and line endings ----
// { text, enc, bom }: enc a TextDecoder's name. exact: writing it back gives the same bytes
export function decoded(b, { html = false } = {}) {
  const as = (enc, skip) => ({ text: new TextDecoder(enc, { ignoreBOM: true }).decode(b.subarray(skip)), enc, bom: b.slice(0, skip) });
  let got;
  if (b[0] === 0xff && b[1] === 0xfe) got = as("utf-16le", 2);
  else if (b[0] === 0xfe && b[1] === 0xff) got = as("utf-16be", 2);
  else {
    const skip = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
    try { got = { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b.subarray(skip)), enc: "utf-8", bom: b.slice(0, skip) }; } catch {
      // (a web page says what it's written in)
      const says = html ? /charset\s*=\s*["']?\s*([\w-]+)/i.exec(new TextDecoder("windows-1252").decode(b.subarray(0, 2048)))?.[1] : null;
      try { got = as(says && !/^utf/i.test(says) ? says : "windows-1252", 0); } catch { got = as("windows-1252", 0); }
    }
  }
  return got;
}
// The bytes of a text in an encoding, or null when it can't hold every letter of it
export function encoded(text, { enc, bom }) {
  let body;
  if (enc === "utf-8") body = new TextEncoder().encode(text);
  else if (enc.startsWith("utf-16")) {
    body = new Uint8Array(text.length * 2);
    const dv = new DataView(body.buffer);
    for (let i = 0; i < text.length; i++) dv.setUint16(i * 2, text.charCodeAt(i), enc === "utf-16le");
  } else {
    const back = new Map(), one = new TextDecoder(enc);
    for (let i = 255; i >= 0; i--) { const c = one.decode(new Uint8Array([i])); if (c.length === 1 && c !== "\ufffd") back.set(c.charCodeAt(0), i); }
    body = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) { const v = back.get(text.charCodeAt(i)); if (v === undefined) return null; body[i] = v; }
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

// The change between two written-out texts (was → now) put into the file's own text, so nothing else in it is written
// another way: each changed stretch goes where its surroundings are found just once. null: one of them isn't.
const ROOMS = [200, 60, 20, 8, 3, 0, 1000, 5000];
function into(text, was, now) {
  const a = was.split(/(?<=\n|>)/), b = now.split(/(?<=\n|>)/), edits = [];
  const once = (t, x) => { const at = t.indexOf(x); return at >= 0 && t.indexOf(x, at + 1) < 0 ? at : -1; };
  let at = 0;
  const pairs = lined(a, b, (x) => x, () => false);
  for (let i = 0; i < pairs.length;) {
    if (pairs[i][0] === pairs[i][1]) { at += pairs[i++][0].length; continue; }
    let x = "", y = "";
    for (; i < pairs.length && pairs[i][0] !== pairs[i][1]; i++) { x += pairs[i][0] ?? ""; y += pairs[i][1] ?? ""; }
    const [p, s] = ends(x, y), from = at + p, to = at + x.length - s;
    at += x.length;
    let found = -1;
    for (const l of ROOMS) for (const r of ROOMS) {
      if (found >= 0 || (!l && !r && from === to)) continue;
      const start = Math.max(0, from - l), near = was.slice(start, to + r);
      if (once(was, near) >= 0 && once(text, near) >= 0) found = once(text, near) + from - start;
    }
    if (found < 0) return null;
    edits.push([found, found + to - from, y.slice(p, y.length - s)]);
  }
  edits.sort((x, y) => x[0] - y[0]);
  let out = "", done = 0;
  for (const [x, y, t] of edits) { if (x < done) return null; out += text.slice(done, x) + t; done = y; }
  return out + text.slice(done);
}

// ---- what changed ----
const LOOKS = ["b", "i", "u", "s", "code", "sup", "sub", "href", "color", "back", "size", "font"];
const lookOf = (r) => LOOKS.map((k) => r[k] || "").join("|");
// a block's letters, one by one, each with its look; a picture counts as one
const letters = (runs) => runs.flatMap((r) => { const k = lookOf(r); return r.pic ? [{ ch: "\ufffc", k: "", r, pic: r.pic }] : Array.from({ length: r.text.length }, (_, i) => ({ ch: r.text[i], k, r })); });
const sameLetter = (x, y) => x.ch === y.ch && x.k === y.k && x.pic === y.pic;
const runsOf = (ls) => { const out = []; let was = null; for (const l of ls) { if (l.pic) { out.push(l.r); was = null; } else if (was && was.k === l.k) was.run.text += l.ch; else { was = { k: l.k, run: { ...l.r, text: l.ch } }; out.push(was.run); } } return out; };
const shape = (b) => (b.kind === "li" ? `li ${b.list} ${b.depth} ${b.cont ? 1 : 0} ${b.align ?? ""}` : `${b.kind} ${b.align ?? ""}`);
const keyOf = (b) => (b.kind === "table" ? "table" + JSON.stringify(b.rows.map((r) => r.map((c) => [c.head, c.blocks.map(keyOf)]))) : shape(b) + "\u0001" + JSON.stringify(runsOf(letters(b.runs)).map((r) => [r.pic || r.text, r.pic ? "" : lookOf(r)])));
const wordsOf = (b) => (b.kind === "table" ? b.rows.flat().flatMap((c) => c.blocks.map(wordsOf)).join(" ") : b.runs.map((r) => r.text).join(""));
const alike = (a, b, paired) => {
  if ((a.kind === "table") !== (b.kind === "table")) return false;
  if (paired) return true;
  const x = wordsOf(a), y = wordsOf(b), [p, s] = ends(x, y);
  return (p + s) * 2 >= Math.max(x.length, y.length);
};
// The old and the new in one order: [[old | null, new | null]], the ones that stay, changed or not, side by side
function lined(a, b, key = keyOf, like = alike) {
  const ka = a.map(key), kb = b.map(key), [p, s] = ends(ka, kb), out = [];
  for (let i = 0; i < p; i++) out.push([a[i], b[i]]);
  const A = a.slice(p, a.length - s), B = b.slice(p, b.length - s), KA = ka.slice(p, a.length - s), KB = kb.slice(p, b.length - s);
  const gap = (x, y) => {
    if (x.length === y.length && x.every((o, i) => (o.kind === "table") === (y[i].kind === "table") && like(o, y[i], true))) { x.forEach((o, i) => out.push([o, y[i]])); return; }
    let at = 0;
    for (const n of y) {
      const hit = x.findIndex((o, i) => i >= at && i < at + 200 && like(o, n));
      if (hit < 0) { out.push([null, n]); continue; }
      for (; at < hit; at++) out.push([x[at], null]);
      out.push([x[at++], n]);
    }
    for (; at < x.length; at++) out.push([x[at], null]);
  };
  const w = B.length + 1;
  if (A.length * B.length > 4_000_000 || !A.length || !B.length) gap(A, B);
  else {
    const t = new Uint16Array((A.length + 1) * w);
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) t[i * w + j] = KA[i] === KB[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let i = 0, j = 0, fromI = 0, fromJ = 0;
    while (i < A.length && j < B.length) {
      if (KA[i] === KB[j]) { gap(A.slice(fromI, i), B.slice(fromJ, j)); out.push([A[i++], B[j++]]); fromI = i; fromJ = j; } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++; else j++;
    }
    gap(A.slice(fromI), B.slice(fromJ));
  }
  for (let i = s; i > 0; i--) out.push([a[a.length - i], b[b.length - i]]);
  return out;
}

// ---- a paragraph of the file ----
// A unit: { root, nodes } the file's own nodes that hold a paragraph's words (root: the element they stand in)
const up = (el, names) => { let e = el; while (e && !names.includes(e.localName)) e = e.parentNode?.nodeType === 1 ? e.parentNode : null; return e; };
const inside = (el, names) => !!up(el.parentNode?.nodeType === 1 ? el.parentNode : null, names);
const blank = (x) => /\s/.test(x.ch) || x.pic;
// Which piece of the file each letter of the old block is; null when they don't match
function placed(old, items) {
  const pics = old.some((l) => l.pic);
  if (pics && old.filter((l) => l.pic).length !== items.filter((x) => x.pic).length) return null;
  const out = [];
  let j = 0;
  for (let i = 0; i < old.length;) {
    const it = items[j], l = old[i];
    if (!it) return null;
    if (it.note) {
      const m = /^\[\d+\]/.exec(old.slice(i, i + 8).map((x) => x.ch).join(""));
      if (!m) return null;
      for (let k = 0; k < m[0].length; k++) out.push(it);
      i += m[0].length; j++;
    } else if (l.pic ? it.pic : !it.pic && (it.ch === l.ch || (/\s/.test(it.ch) && /\s/.test(l.ch)))) { out.push(it); i++; j++; } else if (blank(it)) j++; else return null;
  }
  return items.slice(j).every(blank) ? out : null;
}
const KEEP_WHOLE = ["sdt", "sdtContent", "fldSimple", "note", "annotation", "frame", "text-box"];
// The place in root right after a letter: what holds it is cut in two there, each half with the same look
function cut(root, it, ctx) {
  let at = it.node ?? it.el;
  if (it.node && it.off + 1 < it.node.length) it.node.splitText(it.off + 1);
  while (at.parentNode !== root) {
    const over = at.parentNode;
    if (!over || KEEP_WHOLE.includes(over.localName)) complex("inside a piece that stays whole");
    if (at.nextSibling) {
      const half = over.cloneNode(false);
      half.removeAttribute("id");
      const look = ctx.look?.(over);
      if (look) half.append(look.cloneNode(true));
      while (at.nextSibling) half.append(at.nextSibling);
      over.after(half);
    }
    at = over;
  }
  return at.nextSibling;
}
function patchWords(unit, was, now, ctx) {
  const a = letters(was.runs), b = letters(now.runs);
  let [p, s] = ends(a, b, sameLetter);
  if (p === a.length && p === b.length) return;
  // (an emoji is two halves: never between them)
  if (p && /[\ud800-\udbff]/.test(a[p - 1].ch)) p--;
  if (s && /[\udc00-\udfff]/.test(a[a.length - s].ch)) s--;
  const items = ctx.items(unit), map = placed(a, items);
  if (!map) {
    ctx.lost = true;
    for (const it of items) if (it.node) it.node.nodeValue = ""; else it.el.remove();
    ctx.start(unit, ctx.inline(now.runs, null, null));
    return;
  }
  const gone = map.slice(p, a.length - s), mid = b.slice(p, b.length - s), k = mid[0]?.k;
  const plain = mid.length && mid.every((l) => !l.pic && l.ch !== "\n" && l.k === k);
  const fits = (i) => a[i] && a[i].k === k && map[i].node;
  const put = !plain ? null : gone.length && fits(p) ? [map[p], 0] : p && fits(p - 1) ? [map[p - 1], 1] : fits(p) ? [map[p], 0] : null;
  const edits = new Map(), of = (n) => edits.get(n) ?? edits.set(n, { out: new Set(), at: -1 }).get(n);
  for (const it of gone) if (it.node) of(it.node).out.add(it.off);
  if (put) of(put[0].node).at = put[0].off + put[1];
  // (new pieces go in first, while the old ones still say where)
  if (!put && mid.length) {
    const near = gone.find((x) => x.node) ?? map[p - 1] ?? map[p] ?? null, look = gone.length ? a[p] : a[p - 1] ?? a[p] ?? null;
    for (const [node, e] of edits) node.nodeValue = [...Array(node.length).keys()].map((i) => (e.out.has(i) ? "\ue002" : node.nodeValue[i])).join("");
    const nodes = ctx.inline(runsOf(mid), near, look);
    if (p) { const next = cut(unit.root, map[p - 1], ctx); for (const n of nodes) unit.root.insertBefore(n, next); } else ctx.start(unit, nodes);
    const clean = (n) => { if (n.nodeType === 3) { if (n.nodeValue.includes("\ue002")) n.nodeValue = n.nodeValue.replaceAll("\ue002", ""); } else n.childNodes.forEach(clean); };
    clean(unit.root);
  } else for (const [node, e] of edits) { let t = ""; for (let i = 0; i <= node.length; i++) { if (i === e.at) t += mid.map((l) => l.ch).join(""); if (i < node.length && !e.out.has(i)) t += node.nodeValue[i]; } node.nodeValue = t; }
  for (const it of gone) if (!it.node) it.el.remove();
  ctx.touched?.(unit);
}

// ---- the whole text ----
const tableOf = (b, ctx) => { const src = b.rows.flat().flatMap((c) => c.blocks).find((x) => x.src !== undefined)?.src; return src === undefined ? complex("a table not found") : up(ctx.units[src].root, ["tbl", "table"]); };
const placeOf = (b, ctx) => (b.kind === "table" ? tableOf(b, ctx) : b.src === undefined ? complex("a piece not found") : ctx.units[b.src].root);
const kids = (el, names) => [...el.children].flatMap((c) => (names.includes(c.localName) ? [c] : ["thead", "tbody", "tfoot", "table-header-rows", "table-rows", "table-row-group"].includes(c.localName) ? kids(c, names) : []));
function patchBlocks(olds, news, ctx) {
  // (an item moved to another depth or kind of list, where lists stand one in the other: taken out and put in anew)
  const pairs = lined(olds, news).flatMap(([o, n]) => (o && n && ctx.moves?.(o, n) ? [[null, { ...n, from: o }], [o, null]] : [[o, n]])), drop = [];
  let prev = null, last = null; // (last: the last piece whose place in the file is known)
  for (let i = 0; i < pairs.length; i++) {
    const [o, n] = pairs[i];
    if (!o || !n || shape(o) !== shape(n)) ctx.check = true;
    if (!n) { if (o.kind === "table") { const t = tableOf(o, ctx); drop.push(() => t.remove()); } else { if (o.src === undefined) complex("a piece not found"); drop.push(() => ctx.remove(ctx.units[o.src], o)); } continue; }
    if (!o) {
      const batch = [n];
      while (pairs[i + 1] && !pairs[i + 1][0]) batch.push(pairs[++i][1]);
      // (the pieces on both sides, or the nearest ones that are known in the file: those are no part of its list)
      const known = (x) => x && (x.el || x.src !== undefined || (x.kind === "table" && x.rows.flat().some((c) => c.blocks.some((y) => y.src !== undefined)))), far = (x) => (x?.kind === "li" ? { ...x, kind: "p" } : x ?? null);
      const after = pairs.slice(i + 1).map((x) => x[1] && x[0]).filter(Boolean);
      const next = known(after[0]) ? after[0] : far(after.find(known));
      const before = known(prev) ? prev : known(after[0]) ? null : far(last);
      prev = last = ctx.insert(joined(batch), before, next, olds);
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
function patchTable(o, n, ctx) {
  ctx.check = true;
  const t = tableOf(o, ctx), wide = o.rows[0]?.length;
  if (o.rows.length === n.rows.length && o.rows.every((r, i) => r.length === n.rows[i].length)) {
    o.rows.forEach((r, i) => r.forEach((c, j) => patchBlocks(c.blocks, n.rows[i][j].blocks, ctx)));
    return;
  }
  const trs = kids(t, ["tr", "table-row"]);
  if (trs.length !== o.rows.length || ![...o.rows, ...n.rows].every((r) => r.length === wide) || !trs.every((r) => kids(r, ["tc", "td", "th", "table-cell"]).length === wide)) complex("a table of another shape");
  const el = new Map(o.rows.map((r, i) => [r, trs[i]])), text = (r) => JSON.stringify(r.map((c) => c.blocks.map(keyOf)));
  let last = null;
  const drop = [];
  for (const [a, b] of lined(o.rows, n.rows, text, (x, y) => x.some((c, i) => c.blocks.map(wordsOf).join() && c.blocks.map(wordsOf).join() === y[i].blocks.map(wordsOf).join()))) {
    if (!b) { drop.push(el.get(a)); continue; }
    if (a) { a.forEach((c, j) => patchBlocks(c.blocks, b[j].blocks, ctx)); last = el.get(a); continue; }
    const row = (last ?? trs[0]).cloneNode(true);
    kids(row, ["tc", "td", "th", "table-cell"]).forEach((c, j) => { [...c.childNodes].forEach((x) => x.localName !== "tcPr" && x.remove()); c.append(...ctx.make(b[j].blocks)); });
    if (last) last.after(row); else trs[0].before(row);
    last = row;
  }
  drop.forEach((r) => r.remove());
}
export const sameBlocks = (a, b) => a.length === b.length && a.every((x, i) => keyOf(x) === keyOf(b[i]));
// The pictures in the blocks that aren't in the file as they are
export function newPictures(olds, news) {
  const have = new Set(olds.map(keyOf)), out = new Set(), look = (b) => (b.kind === "table" ? b.rows.flat().forEach((c) => c.blocks.forEach(look)) : b.runs.forEach((r) => r.pic && out.add(r.pic)));
  news.filter((b) => !have.has(keyOf(b))).forEach(look);
  return out;
}
// A text's shape and words, to see that a change came out as it was written (nothing empty: Word's aren't shown)
export const outline = (blocks) => JSON.stringify(blocks.map((b) => (b.kind === "table" ? b.rows.map((r) => r.map((c) => outline(c.blocks))) : [b.kind === "li" ? `${b.list} ${b.depth}` : b.kind, b.runs.map((x) => x.text).join("").replace(/\s+/g, " ").trim()])).filter((x) => x.length !== 2 || x[1] !== ""));
// Runs the change; what can't be placed is written anew as a whole, on a fresh copy (ctx() makes one)
const anew = (c, news) => { c.whole(news); c.lost = true; c.check = false; return c; };
async function patched(ctx, olds, news, all) {
  let c = await ctx();
  if (all) return anew(c, news);
  try { patchBlocks(olds, news, c); } catch (e) { if (!(e instanceof Complex)) console.warn("linked file:", e); c = anew(await ctx(), news); }
  return c;
}
const nearest = (olds, like, at) => { const i = Math.max(0, olds.indexOf(at)); return olds.filter((o) => o.src !== undefined && like(o)).sort((x, y) => Math.abs(olds.indexOf(x) - i) - Math.abs(olds.indexOf(y) - i))[0] ?? null; };

// ---- Word ----
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PKG = "http://schemas.openxmlformats.org/package/2006/";
const w = (el, name) => [...el.children].find((c) => c.localName === name && c.namespaceURI === W) ?? null;
const val = (el) => el?.getAttributeNS(W, "val") ?? null;
const parse = (s) => { const d = new DOMParser().parseFromString(s, "application/xml"); return d.getElementsByTagName("parsererror").length ? null : d; };
const pieces = (s, doc, ns) => [...parse(`<x ${ns}>${s}</x>`).documentElement.childNodes].map((n) => doc.importNode(n, true));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const written = (doc) => HEAD + new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, "");
const HIDDEN = ["del", "moveFrom", "txbxContent", "Fallback", "delText", "instrText"];
function docxItems({ root }) {
  const out = [], take = (el) => {
    for (const c of el.children) {
      const t = c.localName;
      if (HIDDEN.includes(t) || t === "pPr" || t === "rPr") continue;
      if (t === "t") { if (c.firstChild) { c.normalize(); c.textContent.split("").forEach((ch, off) => out.push({ ch, node: c.firstChild, off })); } }
      else if (t === "drawing" || t === "pict" || t === "object") out.push({ ch: "\ufffc", pic: true, el: c });
      else if (t === "br" || t === "cr") out.push({ ch: "\n", el: c });
      else if (t === "tab") out.push({ ch: "\t", el: c });
      else if (t === "noBreakHyphen") out.push({ ch: "\u2011", el: c });
      else if (t === "softHyphen") out.push({ ch: "\u00ad", el: c });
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
  const shown = (p) => docxItems({ root: p }).some((x) => x.ch.trim());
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
      const base = [...styles.doc.getElementsByTagNameNS(W, "style")].find((x) => x.getAttributeNS(W, "type") === "paragraph" && ["1", "true"].includes(x.getAttributeNS(W, "default")))?.getAttributeNS(W, "styleId");
      styles.doc.documentElement.append(...pieces(base ? s[2].replaceAll('"Normal"', `"${base}"`) : s[2].replace(/<w:(basedOn|next) [^>]*>/g, ""), styles.doc, W_NS));
      return s[0];
    };
    const most = (name, attr) => Math.max(0, ...[...numbering.doc.getElementsByTagNameNS(W, name)].map((x) => Number(x.getAttributeNS(W, attr)) || 0)) + 1;
    const absFrom = most("abstractNum", "abstractNumId"), lists = docxNums(absFrom, most("num", "numId"));
    let picK = 9000;
    const env = { num: (b) => { numbering.used = true; return lists.num(b); }, style: styleId, link: (href) => { styleId("link"); return rel("hyperlink", href, true); },
      pic: (id) => { const p = pics.get(id); if (!p) { c.lost = true; return null; } zip.file(`word/media/notes-${id}.${p.ext}`, p.bytes); type("Default", "Extension", p.ext, p.type); return { rid: rel("image", `media/notes-${id}.${p.ext}`), k: ++picK, p }; } };
    const make = (blocks) => pieces(docxBlocks(blocks, env), doc, W_NS);
    const runOf = (x) => up(x?.node?.parentNode ?? x?.el ?? null, ["r"]);
    const inline = (runs, near, look) => runs.flatMap((r) => {
      const base = runOf(near), pr = base && w(base, "rPr");
      if (r.pic || !pr) return pieces(docxRun(r, env), doc, W_NS);
      const own = pieces(docxProps(r), doc, W_NS), over = new Set(own.map((x) => x.localName)), was = look?.r ?? {};
      const stay = [...pr.children].filter((x) => !over.has(x.localName) && !["b", "bCs", "i", "iCs", "strike", "u", "vertAlign"].includes(x.localName) && !(x.localName === "rStyle" && ["b", "i", "u", "s", "href", "code"].some((k) => !was[k] !== !r[k]))).map((x) => x.cloneNode(true));
      const props = [...own, ...stay].sort((x, y) => PROPS.indexOf(x.localName) - PROPS.indexOf(y.localName)).map((x) => new XMLSerializer().serializeToString(x)).join("").replaceAll(` xmlns:w="${W}"`, "");
      return pieces(docxRun(r, env, props), doc, W_NS);
    });
    const body = w(doc.documentElement, "body");
    const c = { lost: false, units: docxUnits(doc), items: docxItems, make, inline, look: (el) => (el.localName === "r" ? w(el, "rPr") : null),
      start: ({ root }, nodes) => { const pr = w(root, "pPr"); if (pr) pr.after(...nodes); else root.prepend(...nodes); },
      touched: ({ root }) => { for (const t of root.getElementsByTagNameNS(W, "t")) if (/^\s|\s$/.test(t.textContent)) t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve"); },
      remove: ({ root }) => {
        const only = root.parentNode.localName === "tc" && [...root.parentNode.children].filter((x) => x.localName === "p").length === 1;
        if (only || root.getElementsByTagNameNS(W, "sectPr").length) { [...root.children].forEach((x) => x.localName !== "pPr" && x.remove()); return; }
        // (the ends of a bookmark or a comment may lie in other paragraphs: they stay)
        root.before(...[...root.children].filter((x) => /^(bookmark|commentRange|perm)(Start|End)$/.test(x.localName)));
        root.remove();
      },
      turn: ({ root }, o, n, all) => {
        const pr = w(root, "pPr"), sect = pr && w(pr, "sectPr");
        if (shape({ ...o, align: null }) === shape({ ...n, align: null }) && pr) {
          w(pr, "jc")?.remove();
          const jc = n.align && pieces(docxParaProps({ kind: "p", align: n.align }, env), doc, W_NS)[0].firstChild;
          if (jc) { const after = [...pr.children].find((x) => ["textDirection", "textAlignment", "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange"].includes(x.localName)); pr.insertBefore(jc, after ?? null); }
        } else {
          const like = n.kind === "li" && n.list === "ol" ? null : nearest(all, (x) => shape(x) === shape(n), o), from = like && w(c.units[like.src].root, "pPr");
          const made = from ? from.cloneNode(true) : pieces(docxParaProps(n, env), doc, W_NS)[0];
          w(made, "sectPr")?.remove();
          if (sect) made.append(sect);
          if (pr) pr.replaceWith(made); else root.prepend(made);
        }
      },
      insert: (batch, prev, next, all) => {
        let at = prev ? (prev.el ?? placeOf(prev, c)) : null;
        for (const b of batch) {
          let nodes;
          // (a new item of a list goes on with the list beside it; a new paragraph looks like its like)
          const beside = [prev, next].find((x) => x && !x.el && x.src !== undefined && shape(x) === shape(b)), like = b.kind === "table" ? null : b.kind === "li" ? beside : nearest(all, (x) => shape(x) === shape(b), prev ?? next);
          if (like) {
            const root = c.units[like.src].root, p = doc.createElementNS(W, root.nodeName), pr = w(root, "pPr")?.cloneNode(true);
            if (pr) { w(pr, "sectPr")?.remove(); p.append(pr); }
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
  const c = await patched(ctx, olds, news, all);
  return { blob: await c.file(), lost: c.lost, check: c.check };
}

// ---- lists in lists (OpenDocument, web pages) ----
// names: { item, lists } the elements; bare(list, block) a new list; item(like, block) a new item with the block's words
function nested(ctx, names) {
  const itemAt = (el, climb) => { let it = up(el, [names.item]); for (let i = 0; i < climb && it; i++) it = up(it.parentNode, [names.item]); return it; };
  const top = (el) => { let t = el; for (let e = el.parentNode; e?.nodeType === 1 && (e.localName === names.item || names.lists.includes(e.localName)); e = e.parentNode) t = e; return t; };
  const group = (l) => (l === "done" ? "todo" : l);
  return (batch, prev, next, all) => {
    const el = (x) => (x ? x.el ?? placeOf(x, ctx) : null);
    for (const b of batch) {
      const pe = el(prev), ne = el(next), pli = prev?.kind === "li" ? prev : null, nli = next?.kind === "li" ? next : null;
      let made = null;
      if (b.kind === "li") {
        if (pli && pli.depth >= b.depth) {
          const beside = itemAt(pe, pli.depth - b.depth);
          if (!beside || group(names.kind(beside)) !== group(b.list) || (nli && nli.depth > b.depth)) complex("a list of another shape");
          made = names.make(beside, b); beside.after(made);
        } else if (nli && nli.depth === b.depth && group(names.kind(itemAt(ne, 0))) === group(b.list) && (pli ? pli.depth === b.depth - 1 : b.depth === 0)) { made = names.make(itemAt(ne, 0), b); itemAt(ne, 0).before(made); }
        else if (pli && pli.depth === b.depth - 1 && !(nli && nli.depth > pli.depth)) { const l = names.bare(b); made = l.firstElementChild; itemAt(pe, 0).append(l); }
        else if (!pli && b.depth === 0) { const l = names.bare(b); made = l.firstElementChild; if (pe) top(pe).after(l); else if (ne) top(ne).before(l); else ctx.home.append(l); }
        else complex("a list of another shape");
        const words = names.words(made), was = b.from && b.from.src !== undefined && letters(b.from.runs).length === letters(b.runs).length && letters(b.runs).every((l, i) => sameLetter(l, letters(b.from.runs)[i])) ? ctx.units[b.from.src] : null;
        if (was) words.replaceChildren(...[...(was.nodes ?? was.root.childNodes)].map((x) => x.cloneNode(true))); // (moved as it was)
        prev = { ...b, el: words };
        continue;
      }
      const nodes = ctx.make([b], nearest(all, (x) => shape(x) === shape(b), prev ?? next)), T = pe && top(pe);
      if (T && ne && top(ne) === T && T !== pe) { // (between two items: the list goes on after it)
        if (pli.depth || nli?.depth) complex("inside a list");
        const rest = T.cloneNode(false), first = itemAt(ne, 0);
        rest.removeAttribute("id");
        while (first.nextSibling) rest.prepend(T.lastChild);
        rest.prepend(first); T.after(rest); names.goOn(rest, nli);
      }
      if (T) T.after(...nodes); else if (ne) top(ne).before(...nodes); else ctx.home.prepend(...nodes);
      prev = { kind: b.kind, el: nodes.at(-1) };
    }
    return prev;
  };
}
// What is left empty by a removal goes with it, up to the page, a cell or a section
const tidy = (el, names) => { for (let e = el; e?.nodeType === 1 && names.includes(e.localName) && !e.children.length && !e.textContent.trim();) { const over = e.parentNode; e.remove(); e = over; } };

// ---- OpenDocument ----
const O = "urn:oasis:names:tc:opendocument:xmlns:", T = O + "text:1.0", S = O + "style:1.0";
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
    const zip = await JSZip.loadAsync(bytes), main = await zip.file("content.xml").async("string"), doc = parse(main), plain = written(doc), man = parse(await zip.file("META-INF/manifest.xml").async("string"));
    const named = new Set([...doc.getElementsByTagNameNS(S, "style")].map((s) => s.getAttributeNS(S, "name")));
    let n = 1; while ([...named].some((x) => x.startsWith(`Notes${n}`))) n++;
    const st = odtStyles(`Notes${n}`), added = new Set();
    const auto = new Map([...doc.getElementsByTagNameNS(S, "style")].map((s) => [s.getAttributeNS(S, "name"), [...s.children].find((x) => x.localName === "text-properties")]));
    const env = { style: st.style, pic: (id) => { const p = pics.get(id); if (!p) { c.lost = true; return null; } const href = `Pictures/notes-${id}.${p.ext}`; if (!added.has(id)) { added.add(id); zip.file(href, p.bytes); const e = man.createElementNS(O + "manifest:1.0", "manifest:file-entry"); e.setAttributeNS(O + "manifest:1.0", "manifest:full-path", href); e.setAttributeNS(O + "manifest:1.0", "manifest:media-type", p.type); man.documentElement.append(e); } return { href, p }; } };
    const styleOf = (el) => el?.getAttributeNS(T, "style-name") || null;
    const body = doc.getElementsByTagNameNS(O + "office:1.0", "text")[0];
    const kindOf = listKinds(doc);
    const inline = (runs, near) => runs.flatMap((r) => {
      const props = auto.get(styleOf(up(near?.node?.parentNode ?? null, ["span"])));
      if (r.pic || !props) return pieces(odtRun(r, env), doc, ODT_NS);
      // (the font, size and colour of the words beside it, with the new words' own boldness)
      const own = spanProps(r), mine = own ? [...pieces(own, doc, ODT_NS)[0].attributes] : [], look = props.cloneNode(false);
      for (const a of [...look.attributes]) if (/^(font-weight|font-style|text-underline|text-line-through|text-position)/.test(a.localName) || mine.some((x) => x.localName === a.localName)) look.removeAttributeNode(a);
      for (const a of mine) if (a.prefix !== "xmlns") look.setAttributeNS(a.namespaceURI, a.name, a.value);
      const t = `<text:span text:style-name="${st.style(new XMLSerializer().serializeToString(look), "text")}">${odtWords(r.text)}</text:span>`;
      return pieces(r.href ? odtRun({ text: "\u0001", href: r.href }, env).replace("\u0001", "") .replace("></text:a>", `>${t}</text:a>`) : t, doc, ODT_NS);
    });
    const para = (b, like) => pieces(odtPara(b, env, like ? styleOf(c.units[like.src].root) : null), doc, ODT_NS);
    const c = { lost: false, moves: (o, n) => (o.kind === "li" || n.kind === "li") && o.kind !== "table" && n.kind !== "table" && !(o.kind === n.kind && o.depth === n.depth && !o.cont === !n.cont && true), units: odtUnits(doc), items: odtItems, inline, home: body,
      make: (blocks, like = null) => (like && blocks.length === 1 ? para(blocks[0], like) : pieces(odtBlocks(blocks, env), doc, ODT_NS)),
      start: ({ root }, nodes) => root.prepend(...nodes),
      remove: ({ root }) => { const over = root.parentNode; root.remove(); if (over.localName === "table-cell" && !over.children.length) over.append(doc.createElementNS(T, "text:p")); else tidy(over, ["list-item", "list"]); },
      turn: (unit, o, b, all) => {
        const { root } = unit, sameBut = shape({ ...o, align: null }) === shape({ ...b, align: null });
        if (sameBut) { root.setAttributeNS(T, "text:style-name", st.style(`<style:paragraph-properties fo:text-align="${{ right: "end", left: "start" }[b.align] ?? b.align ?? "start"}"/>`, "paragraph", styleOf(root) ?? "Standard")); return; }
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
        if (added.size) zip.file("META-INF/manifest.xml", written(man));
        return zip.generateAsync({ type: "blob", mimeType: mime, compression: "DEFLATE" });
      } };
    const names = { item: "list-item", lists: ["list"], kind: (item) => kindOf(item.parentNode)?.list ?? "ul", words: (item) => item.firstElementChild, goOn: (l) => l.setAttributeNS(T, "text:continue-numbering", "true"),
      make: (like, b) => { const item = doc.createElementNS(T, "text:list-item"), p = [...like.children].find((x) => x.localName === "p"); item.append(...pieces(odtPara({ ...b, kind: "p" }, env, styleOf(p)), doc, ODT_NS)); return item; },
      bare: (b) => pieces(odtBlocks([{ ...b, depth: 0 }], env), doc, ODT_NS)[0] };
    c.insert = nested(c, names);
    return c;
  };
  const c = await patched(ctx, olds, news, all);
  return { blob: await c.file(), lost: c.lost, check: c.check };
}

// ---- web pages ----
const NO_WORDS = ["script", "style", "noscript", "template", "iframe", "object", "embed"];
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
export function htmlUnits(doc, pic) {
  const out = [];
  const hasBlock = (n) => n.nodeType === 1 && (isBlock(n) || [...n.children].some(hasBlock));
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
// text: the page as it was read. whole(): the note's own HTML, for when it can't be placed. data(picture) → its address in the file
export function patchHtml(text, olds, news, { pic, whole, data, all = false }) {
  const read = () => new DOMParser().parseFromString(text, "text/html");
  const out = (doc) => (/^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(text)?.[0].trim() ?? "") + "\n" + doc.documentElement.outerHTML;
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
    const names = { item: "li", lists: ["ul", "ol"], kind: (li) => (li.hasAttribute("data-checked") ? "todo" : li.parentNode.localName), words: (li) => li.querySelector("p") ?? li, goOn: (l, next) => { if (l.localName === "ol" && next) l.setAttribute("start", next.n); },
      make: (like, b) => { const li = like.cloneNode(false); li.removeAttribute("id"); li.removeAttribute("value"); const box = [...like.children].some((x) => x.localName === "p") ? doc.createElement("p") : li; box.append(...b.runs.map((r) => runHtml(r, doc, data))); if (box !== li) li.append(box); if (li.hasAttribute("data-checked")) li.setAttribute("data-checked", String(b.list === "done")); return li; },
      bare: (b) => { const l = doc.createElement(b.list === "ol" ? "ol" : "ul"), li = doc.createElement("li"); if (b.list === "ol" && b.n !== 1) l.setAttribute("start", b.n); if (b.list === "todo" || b.list === "done") { l.setAttribute("data-type", "taskList"); li.setAttribute("data-type", "taskItem"); li.setAttribute("data-checked", String(b.list === "done")); } li.append(...b.runs.map((r) => runHtml(r, doc, data))); l.append(li); return l; } };
    const c = { lost: false, moves: (o, n) => (o.kind === "li" || n.kind === "li") && o.kind !== "table" && n.kind !== "table" && !(o.kind === n.kind && o.depth === n.depth && !o.cont === !n.cont && (o.list === n.list || (o.list !== "ul" && o.list !== "ol" && n.list !== "ul" && n.list !== "ol"))), units: htmlUnits(doc, pic), items: (u) => htmlItems(u, pic), make, home: doc.body, doc,
      inline: (runs, near, look) => runs.map((r) => { let n = runHtml(r, doc, data, look?.r); for (let e = near?.node?.parentNode; e && plainTags.includes(e.localName) && !r.pic; e = e.parentNode) { const o = e.cloneNode(false); o.removeAttribute("id"); o.append(n); n = o; } return n; }),
      start: (u, nodes) => { const first = u.nodes.find((x) => x.parentNode === u.root); if (first) first.before(...nodes); else u.root.prepend(...nodes); },
      remove: (u) => { for (const it of htmlItems(u, pic)) if (it.node) it.node.nodeValue = ""; else it.el.remove(); for (const n of u.nodes) if (n.nodeType === 1 && !n.textContent.trim() && !n.querySelector("img, script, style") && n.localName !== "img") n.remove(); tidy(u.root, ["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "li", "ul", "ol", "blockquote", "div"]); },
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
    c.insert = nested(c, names);
    return c;
  };
  let c = ctx();
  try { if (all) complex("as a whole"); patchBlocks(olds, news, c); } catch (e) {
    if (!(e instanceof Complex)) console.warn("linked page:", e);
    c = ctx(); c.lost = true; c.check = false; c.doc.body.innerHTML = whole();
  }
  // (a page written out again has its tags and quotes put in order, which nobody asked for: only the change goes in)
  const now = out(c.doc);
  return { text: into(text, out(read()), now) ?? now, lost: c.lost, check: c.check };
}

// ---- RTF ----
// rec: where each letter stands in the file ([{ ch, from, to }], docFiles.js readRtf). null: more than words changed
export function patchRtf(rtf, rec, olds, news) {
  const flat = (list, out = []) => { for (const b of list) if (b.kind === "table") { out.push({ shape: "table " + b.rows.map((r) => r.length).join() }); b.rows.flat().forEach((c) => flat(c.blocks, out)); } else out.push({ shape: shape(b), ls: letters(b.runs) }); return out; };
  const a = flat(olds), b = flat(news), edits = [];
  if (a.length !== b.length || a.some((x, i) => x.shape !== b[i].shape)) return null;
  const map = placed(a.flatMap((x) => x.ls ?? []), rec);
  if (!map) return null;
  let at = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i].ls, y = b[i].ls;
    if (!x) continue;
    const mine = map.slice(at, at += x.length);
    let [p, s] = ends(x, y, sameLetter);
    if (p === x.length && p === y.length) continue;
    if (p && /[\ud800-\udbff]/.test(x[p - 1].ch)) p--;
    if (s && /[\udc00-\udfff]/.test(x[x.length - s].ch)) s--;
    const mid = y.slice(p, y.length - s), gone = mine.slice(p, x.length - s), k = mid[0]?.k;
    if (mid.some((l) => l.pic || l.ch === "\n" || l.k !== k) || gone.some((g) => g.pic || g.ch === "\n")) return null;
    const here = !mid.length ? 0 : gone.length && x[p].k === k ? mine[p].from : p && x[p - 1].k === k ? mine[p - 1].to : x[p]?.k === k ? mine[p].from : null;
    if (here === null) return null;
    for (const g of gone) edits.push([g.from, g.to, ""]);
    if (mid.length) edits.push([here, here, rtfText(mid.map((l) => l.ch).join(""))]);
  }
  // (a code word ends at the first space or sign: one is put where a letter comes to stand right after it)
  edits.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let out = "", from = 0;
  const join = (t) => { if (t && /\\[a-z]+-?\d*$/i.test(out) && /^[a-z0-9 -]/i.test(t) ) out += " "; out += t; };
  for (const [x, y, t] of edits) { join(rtf.slice(from, x)); join(t); from = Math.max(from, y); }
  join(rtf.slice(from));
  return out;
}

// ---- marks ----
export const mark = (i, info = null) => `\uE000nb${i}${info ? `,${info.list},${info.n ?? ""}` : ""}\uE001`;
const MARKS = new RegExp(`(<code[^>]*>)?${MARK.source}( *)`, "g");
export const unmarked = (html) => html.replace(MARKS, (m, code, _i, _l, _n, gap) => (code ? code + gap : ""));
