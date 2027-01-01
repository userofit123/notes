// (R, Round B) Diagrams and formulas. A code block in the language "mermaid" is drawn as a diagram (Mermaid), and one
// in "math" (or "latex") as a formula (KaTeX); $…$ in a line and $$…$$ draw formulas in View mode and in a Markdown
// note's preview. Both libraries load only when a note first needs them. Mermaid runs strict: no scripts, no links that
// run code, no HTML of the note's own.
let mermaidP = null, katexP = null, katexIs = null, n = 0;
const drawnAs = new Map(); // look and code → a diagram already drawn, for printing at once (the last 60)
// any CSS colour as #rrggbb (through a 1×1 canvas), and two colours mixed
function hex(css) {
  if (!css) return null;
  const x = document.createElement("canvas").getContext("2d"); if (!x) return null;
  x.fillStyle = "#000"; x.fillStyle = css; x.fillRect(0, 0, 1, 1);
  const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}
const mix = (a, b, t) => "#" + [0, 2, 4].map((i) => Math.round(parseInt(a.slice(1 + i, 3 + i), 16) * (1 - t) + parseInt(b.slice(1 + i, 3 + i), 16) * t).toString(16).padStart(2, "0")).join("");
const dark = () => document.documentElement.classList.contains("dark") || matchMedia("(prefers-color-scheme: dark)").matches && !document.documentElement.classList.contains("light");
async function mermaid() {
  mermaidP ??= import("mermaid").then((m) => m.default);
  const m = await mermaidP;
  // the app's own colours (Mermaid takes plain #rrggbb): boxes in the surface colour, edged in the accent
  const c = (v, fb) => hex(getComputedStyle(document.documentElement).getPropertyValue(v).trim()) ?? fb;
  const bg = c("--bg", dark() ? "#15131f" : "#ffffff"), tx = c("--tx", dark() ? "#ece9f5" : "#1b1b22"), acc = c("--acc", "#7c5cf0"), tx2 = c("--tx2", "#9a96a8");
  m.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", fontFamily: "inherit", flowchart: { htmlLabels: false },
    themeVariables: { darkMode: dark(), background: bg, primaryColor: mix(bg, acc, .16), primaryBorderColor: acc, primaryTextColor: tx, secondaryColor: mix(bg, acc, .08), tertiaryColor: mix(bg, tx, .06),
      lineColor: tx2, textColor: tx, edgeLabelBackground: bg, clusterBkg: mix(bg, tx, .04), clusterBorder: tx2, noteBkgColor: mix(bg, acc, .1), noteTextColor: tx, noteBorderColor: acc } });
  return m;
}
export async function katex() {
  katexP ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([k]) => (katexIs = k.default));
  return katexP;
}
// A diagram's picture (an SVG's markup) or { error }. (review) Mermaid keeps state while it draws, so diagrams are
// drawn one after another, each with its own id: a broken diagram can never mark the one before it as broken.
let queue = Promise.resolve();
// the app's colours are part of a drawn diagram: another theme draws it again
const look = (code) => {
  const s = getComputedStyle(document.documentElement);
  return [dark(), ...["--bg", "--tx", "--tx2", "--acc"].map((v) => s.getPropertyValue(v)), String(code ?? "").trim()].join("\n");
};
export const diagramNow = (code) => drawnAs.get(look(code)) ?? null;
export function drawDiagram(code) {
  const run = queue.then(async () => {
    const k = look(code), got = drawnAs.get(k) ?? await drawOne(code);
    if (got.svg) { drawnAs.set(k, got); if (drawnAs.size > 60) drawnAs.delete(drawnAs.keys().next().value); }
    return got;
  });
  queue = run.catch(() => {});
  return run;
}
async function drawOne(code) {
  const text = String(code ?? "").trim();
  if (!text) return { error: "Write a diagram here, like: graph TD; A-->B" };
  const id = `nb-dg-${++n}`;
  try {
    const m = await mermaid();
    await m.parse(text);
    const { svg } = await m.render(id, text);
    return { svg };
  } catch (e) {
    document.getElementById(`d${id}`)?.remove(); document.getElementById(id)?.remove(); // what Mermaid leaves behind on a mistake
    // (review) in plain words: which line has the mistake, not the parser's own message
    const msg = String(e?.message ?? e), line = /line (\d+)/i.exec(msg)?.[1];
    return { error: line ? `there's a mistake on line ${line}` : /no diagram type/i.test(msg) ? "the first line should name the kind of diagram, like graph TD" : "check how it's written" };
  }
}
// A formula's markup, or { error }
export async function drawMath(tex, block = false) {
  try { await katex(); } catch (e) { return { error: String(e?.message ?? e).slice(0, 200) }; }
  return mathNow(tex, block);
}
// …at once, when KaTeX is already here (null: not yet)
export function mathNow(tex, block = false) {
  if (!katexIs) return null;
  try { return { html: katexIs.renderToString(String(tex ?? ""), { displayMode: block, throwOnError: true, strict: "ignore", trust: false, maxSize: 20, maxExpand: 500 }) }; }
  catch (e) { return { error: String(e?.message ?? e).replace(/^KaTeX parse error: /, "").slice(0, 200) }; }
}
// $…$ and $$…$$ in a text: [{ from, to, tex, block }]. A $ must be followed and preceded inside by a non-space, so
// "$5 and $10" stays money; \$ is a plain $.
export function mathIn(text) {
  const out = [];
  const re = /(?<!\\)\$\$([^$]+?)\$\$|(?<![\\$\w])\$(?![\s$])((?:\\\$|[^$\n])+?)(?<![\s\\])\$(?![\w$])/g;
  for (const m of String(text).matchAll(re)) out.push({ from: m.index, to: m.index + m[0].length, tex: (m[1] ?? m[2]).trim(), block: m[1] != null });
  return out;
}
