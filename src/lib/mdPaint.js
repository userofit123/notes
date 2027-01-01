// (R, decision 11) A Markdown note reads in the normal font, as in Obsidian or Bear: its marks (#, **, _, `, >, - and
// the rest) are dimmed, headings and bold look strong, and code is tinted. The note is typed in a box whose own text
// can't be seen; under it, this paints the same text, so every letter sits exactly where the box puts it. That's why
// only colours change here, never a letter's width: strong text is drawn with a thin outline, not a bolder font.
// Misspelt words (from the spelling check) get their red line in the same paint.

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// marks inside a line: [start, end, kind], kind "m" (a mark, dimmed), "b" (strong), "c" (inline code), "u" (a link's address)
function inline(line, base) {
  const out = [];
  const add = (a, z, k) => { if (z > a) out.push([base + a, base + z, k]); };
  // inline code first: nothing inside it is a mark
  const taken = [];
  for (const m of line.matchAll(/(`+)([^`\n]*?)\1/g)) { const a = m.index, z = a + m[0].length, f = m[1].length; add(a, a + f, "m"); add(a + f, z - f, "c"); add(z - f, z, "m"); taken.push([a, z]); }
  const free = (a, z) => !taken.some(([x, y]) => a < y && z > x);
  // (each of the next three only where the mark's end is there to be found)
  if (line.lastIndexOf(")") > line.indexOf("](") && line.includes("](")) for (const m of line.matchAll(/!?\[([^\]\n]*)\]\(([^)\s]*)(\s+"[^"]*")?\)/g)) { const a = m.index, z = a + m[0].length; if (!free(a, z)) continue;
    const t = m[0].indexOf("]("); add(a, a + (m[0][0] === "!" ? 2 : 1), "m"); add(a + t, a + t + 2, "m"); add(a + t + 2, z - 1, "u"); add(z - 1, z, "m"); taken.push([a, z]); }
  if (line.includes("]]")) for (const m of line.matchAll(/\[\[[^\]\n]*\]\]/g)) { const a = m.index, z = a + m[0].length; if (!free(a, z)) continue; add(a, a + 2, "m"); add(z - 2, z, "m"); taken.push([a, z]); }
  for (const m of line.matchAll(/https?:\/\/[^\s)]+/g)) { const a = m.index, z = a + m[0].length; if (free(a, z)) { add(a, z, "u"); taken.push([a, z]); } }
  if (/\S(\*\*|__)/.test(line)) for (const m of line.matchAll(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g)) { const a = m.index, z = a + m[0].length; if (!free(a, a + 2) || !free(z - 2, z)) continue; add(a, a + 2, "m"); add(a + 2, z - 2, "b"); add(z - 2, z, "m"); }
  for (const m of line.matchAll(/~~(?=\S)([^\n]*?\S)~~/g)) { const a = m.index, z = a + m[0].length; if (!free(a, z)) continue; add(a, a + 2, "m"); add(z - 2, z, "m"); }
  for (const m of line.matchAll(/(^|[^*_\w])([*_])(?=\S)([^*_\n]*?\S)\2(?![*_\w])/g)) { const a = m.index + m[1].length, z = m.index + m[0].length; if (!free(a, z)) continue; add(a, a + 1, "m"); add(z - 1, z, "m"); }
  for (const m of line.matchAll(/(^|\s)(#[\p{L}\p{N}_/-]+)/gu)) { const a = m.index + m[1].length; if (free(a, a + 1)) add(a, a + 1, "m"); }
  return out;
}

// A very long line is looked at in stretches, cut at a space: looking for the end of every mark through all of it took
// seconds on each key. Only a mark that runs over a cut goes undimmed.
const LONG = 4000;
function spans(line, from) {
  const out = [];
  for (let a = from; a < line.length;) {
    let z = Math.min(line.length, a + LONG);
    if (z < line.length) { const gap = line.lastIndexOf(" ", z); if (gap > a + LONG / 2) z = gap + 1; }
    out.push([a, z]); a = z;
  }
  return out;
}

// one line's marks, from its own start; fence is the code fence it sits in (null outside one). Returns the fence after it
export function lineMarks(line, fence) {
  const out = [];
  const f = /^\s{0,3}(```+|~~~+)/.exec(line), end = line.length;
  if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length) { out.push([0, end, "f"]); fence = null; } else if (line) out.push([0, end, "k"]); return { out, fence }; }
  if (f) { out.push([0, end, "f"]); return { out, fence: f[1] }; }
  let rest = 0;
  const h = /^(\s{0,3}#{1,6})(\s+|$)/.exec(line);
  const q = /^(\s{0,3}(?:>\s?)+)/.exec(line);
  const li = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\[[ xX]\]\s+)?/.exec(line);
  if (h) { out.push([0, h[0].length, "m"]); rest = h[0].length; if (end > rest) out.push([rest, end, "h"]); }
  else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push([0, end, "m"]); rest = end; }
  else if (q) { out.push([0, q[0].length, "m"]); rest = q[0].length; }
  else if (li) { out.push([li[1].length, li[0].length, "m"]); rest = li[0].length; }
  for (const [a, z] of spans(line, rest)) out.push(...inline(line.slice(a, z), a));
  return { out, fence: null };
}

// the whole note: [start, end, kind] pieces in order (kind "h" a heading's text, "k" code in a block, "f" a fence line)
export function mdMarks(text) {
  const out = [];
  let at = 0, fence = null;
  for (const line of String(text ?? "").split("\n")) { const r = lineMarks(line, fence); fence = r.fence; for (const [a, z, k] of r.out) out.push([at + a, at + z, k]); at += line.length + 1; }
  return out;
}

const rank = { m: 5, u: 4, c: 3, k: 3, f: 5, b: 2, h: 1 };
// one line painted: its pieces, each with the marks that cover it (a heading or strong text can hold a mark: the mark
// wins), and the misspelt words in it (misses from the line's own start)
function paintLine(line, marks, misses, base) {
  marks.sort((a, z) => a[0] - z[0] || z[1] - a[1]);
  const cuts = new Set([0, line.length]);
  for (const [a, z] of marks) { cuts.add(a); cuts.add(z); }
  for (const m of misses) { cuts.add(m.at); cuts.add(m.at + m.len); }
  const pts = [...cuts].filter((x) => x >= 0 && x <= line.length).sort((a, z) => a - z);
  let html = "", on = [], next = 0, mi = 0; // (on: the marks that reach this piece)
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], z = pts[i + 1];
    let top = null, strong = false;
    while (next < marks.length && marks[next][0] <= a) on.push(marks[next++]);
    on = on.filter((m) => m[1] >= z);
    for (const m of on) { const k = m[2]; if (k === "h" || k === "b") strong = true; if (!top || rank[k] > rank[top]) top = k; }
    while (mi < misses.length && misses[mi].at + misses[mi].len <= a) mi++;
    const miss = misses[mi]?.at <= a && misses[mi].at + misses[mi].len >= z ? misses[mi] : null;
    let t = esc(line.slice(a, z));
    if (top) t = `<span class="md-${top}${strong && top !== "h" && top !== "b" ? " md-s" : ""}">${t}</span>`;
    if (miss) t = `<mark class="nb-miss" data-at="${base + miss.at}">${t}</mark>`;
    html += t;
  }
  return html;
}

// the painted text as HTML, one string per line: a line that hasn't changed (the same text, in or out of a code block,
// with the same red lines) comes from the last paint, so a key in a long note paints the one line it changed
const cache = new Map();
export function mdPaintLines(text, misses = []) {
  const s = String(text ?? ""), ms = [...misses].sort((a, z) => a.at - z.at);
  if (cache.size > 6000) cache.clear();
  let at = 0, fence = null, mi = 0;
  const parts = [];
  for (const line of s.split("\n")) {
    const end = at + line.length, mine = [];
    while (mi < ms.length && ms[mi].at < at) mi++;
    for (let j = mi; j < ms.length && ms[j].at < end; j++) mine.push({ at: ms[j].at - at, len: Math.min(ms[j].len, end - ms[j].at) });
    const key = (fence ?? "") + "\u0001" + line;
    let hit = !mine.length && cache.get(key);
    if (!hit) { const r = lineMarks(line, fence); hit = { html: paintLine(line, r.out, mine, at), fence: r.fence }; if (!mine.length) cache.set(key, hit); }
    parts.push(hit.html); fence = hit.fence; at = end + 1;
  }
  return parts;
}
export const mdPaint = (text, misses) => mdPaintLines(text, misses).join("\n") + "\n";

// the paint kept in a box, a block per line (each line wraps and reads its own way, as the typing box's lines do): only
// the lines that changed are written again
export function paintInto(box, lines) {
  const kids = box.children;
  for (let i = 0; i < lines.length; i++) {
    const html = lines[i] || "\u200b"; // (an empty line keeps its height)
    let el = kids[i];
    if (!el) { el = document.createElement("div"); box.append(el); }
    if (el.__h !== html) { el.innerHTML = html; el.__h = html; }
  }
  while (kids.length > lines.length) box.lastElementChild.remove();
}
