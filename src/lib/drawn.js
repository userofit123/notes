// (R, Round B) Diagrams and formulas. A code block in the language "mermaid" is drawn as a diagram (Mermaid), and one
// in "math" (or "latex") as a formula (KaTeX); $…$ in a line and $$…$$ draw formulas in View mode and in a Markdown
// note's preview. Both libraries load only when a note first needs them. Mermaid runs strict: no scripts, no links that
// run code, no HTML of the note's own, nothing fetched from outside. It draws in a hidden frame of its own
// (drawnFrame.js), and only the cleaned drawing (drawnClean.js) comes into the page.
let katexP = null, katexIs = null, n = 0;
const drawnAs = new Map(); // look and code → a diagram already drawn, for printing at once (the last 60)
// Locked again: the drawings are forgotten (a locked note's words are in them); an open note's are drawn afresh
let locks = 0;
globalThis.addEventListener?.("notes:relock", () => { locks++; drawnAs.clear(); queue = queue.then(closeFrame); });
// any CSS colour as #rrggbb (through a 1×1 canvas), and two colours mixed
function hex(css) {
  if (!css) return null;
  const x = document.createElement("canvas").getContext("2d"); if (!x) return null;
  x.fillStyle = "#000"; x.fillStyle = css; x.fillRect(0, 0, 1, 1);
  const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}
const mix = (a, b, t) => "#" + [0, 2, 4].map((i) => Math.round(parseInt(a.slice(1 + i, 3 + i), 16) * (1 - t) + parseInt(b.slice(1 + i, 3 + i), 16) * t).toString(16).padStart(2, "0")).join("");
// (what core/theme.js shows right now, whether chosen, the device's or the hour's)
const dark = () => document.documentElement.dataset.mode === "dark";
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const light = (h) => { const [r, g, b] = rgb(h).map((v) => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
// a colour moved round the colour wheel, as strong and as light as it was
function turned(h, by) {
  const c = rgb(h), hi = Math.max(...c), lo = Math.min(...c), d = hi - lo; if (!d) return h;
  const [r, g, b] = c, at = (hi === r ? (g - b) / d + 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4) + by / 60;
  return "#" + [5, 3, 1].map((n) => { const k = (n + at) % 6; return Math.round(hi - d * Math.max(0, Math.min(k, 4 - k, 1))).toString(16).padStart(2, "0"); }).join("");
}
// The app's own colours for Mermaid (it takes plain #rrggbb): boxes in the surface colour, edged in the accent. For
// paper, fixed light ones: whatever Notes looks like, the page is white
function colours(print) {
  const night = !print && dark();
  const c = (v, fb) => (print ? fb : hex(getComputedStyle(document.documentElement).getPropertyValue(v).trim()) ?? fb);
  const bg = c("--bg", night ? "#15131f" : "#ffffff"), tx = c("--tx", night ? "#ece9f5" : "#1b1b22"), acc = c("--acc", "#7c5cf0"), tx2 = c("--tx2", print ? "#5a5865" : "#9a96a8");
  return palette({ night, bg, tx, acc, tx2 });
}
export function palette({ night, bg, tx, acc, tx2 }) {
  // Parts told apart by colour (a mindmap's branches, a timeline's times, slices): the accent, turned round the wheel.
  // `soft` lies under words, `line` is for lines and shapes: 3:1 or more on the ground
  const line = Array.from({ length: 12 }, (_, i) => { let x = turned(acc, i * 150); for (let n = 0; n < 9 && contrast(x, bg) < 3; n++) x = mix(x, tx, .15); return x; });
  // (a ground for words: as much of the colour as leaves them 4.5:1)
  const under = (x, t) => { while (t > 0 && contrast(mix(bg, x, t), tx) < 4.6) t -= .02; return mix(bg, x, t); };
  const soft = line.map((x) => under(x, night ? .3 : .22)), each = (name, from, n = 12, first = 0) => Object.fromEntries(Array.from({ length: n }, (_, i) => [name + (i + first), Array.isArray(from) ? from[i] : from]));
  const red = night ? "#ff6b6b" : "#c62828";
  return { startOnLoad: false, securityLevel: "strict", theme: "base", fontFamily: "inherit",
    // a note's own settings can't bring in CSS or change how labels are cleaned
    flowchart: { htmlLabels: false }, secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "suppressErrorRendering", "themeCSS", "fontFamily", "altFontFamily", "dompurifyConfig"],
    themeVariables: { darkMode: night, background: bg, primaryColor: mix(bg, acc, .16), primaryBorderColor: acc, primaryTextColor: tx, secondaryColor: mix(bg, acc, .08), tertiaryColor: mix(bg, tx, .06),
      secondaryTextColor: tx, tertiaryTextColor: tx, titleColor: tx,
      lineColor: tx2, textColor: tx, edgeLabelBackground: bg, clusterBkg: mix(bg, tx, .04), clusterBorder: tx2, noteBkgColor: mix(bg, acc, .1), noteTextColor: tx, noteBorderColor: acc,
      ...each("cScale", soft), ...each("cScalePeer", line), ...each("cScaleInv", line), ...each("cScaleLabel", tx),
      ...each("pie", soft, 12, 1), pieOpacity: "1", pieStrokeColor: bg, pieOuterStrokeColor: tx2,
      git0: under(acc, .36), ...Object.fromEntries(line.slice(1, 8).map((x, i) => ["git" + (i + 1), under(x, .45)])), ...each("gitBranchLabel", tx, 8),
      altSectionBkgColor: bg, sectionBkgColor: mix(bg, tx, .05), sectionBkgColor2: mix(bg, acc, .08), taskBkgColor: under(acc, .24), taskBorderColor: acc, activeTaskBkgColor: under(acc, .4), activeTaskBorderColor: acc,
      doneTaskBkgColor: mix(bg, tx, .12), doneTaskBorderColor: tx2, critBkgColor: under(red, .25), critBorderColor: red, todayLineColor: red, vertLineColor: tx2, taskTextClickableColor: tx,
      radar: { axisColor: tx2, axisStrokeWidth: 1, axisLabelFontSize: 12, curveOpacity: .2, curveStrokeWidth: 2, graticuleColor: tx2, graticuleStrokeWidth: 1, graticuleOpacity: .12, legendBoxSize: 12, legendFontSize: 12 },
      xyChart: { backgroundColor: bg, plotColorPalette: line.join(), ...Object.fromEntries(["title", "dataLabel", "legendText", ...["x", "y"].flatMap((a) => ["Title", "Label", "Tick", "Line"].map((k) => `${a}Axis${k}`))].map((k) => [k + "Color", tx])) } },
    // (where Mermaid uses one colour for a box and for the line to it, or blends with a white page)
    themeCSS: line.map((x, i) => `.section-edge-${i - 1}{stroke:${x}}.radarCurve-${i}{fill:${x};stroke:${x}}.radarLegendBox-${i}{fill:${x};stroke:${x}}`).join("")
      + `.links .link{mix-blend-mode:normal!important;stroke-opacity:.4}.node-labels text{paint-order:stroke;stroke:${bg};stroke-width:3px;stroke-linejoin:round}.grid .tick text{font-size:11px;fill:${tx}}.grid .tick line{stroke:${mix(bg, tx, .25)}}` };
}
// The frame, kept while diagrams are being drawn: shown to nobody, with the page's own looks and letters, so a word
// measures there as it does in the note. (Wider than any phone: Mermaid measures a chart's words as they are shown, so in a
// narrow frame they came out too small for their places.) What a diagram names outside Notes is stopped by
// the frame's own rule. (A page of its own, public/drawn.html: with the app installed or kept for offline, Firefox stops
// a frame written here from loading even Notes' own scripts.)
const came = (el, add) => new Promise((ok, no) => { el.onload = ok; el.onerror = () => no(new Error("not loaded")); add(el); });
let frameP = null, idle = /** @type {any} */ (0);
function closeFrame() { clearTimeout(idle); frameP?.then((f) => f.remove(), () => {}); frameP = null; }
async function openFrame() {
  const f = document.createElement("iframe");
  f.setAttribute("aria-hidden", "true"); f.tabIndex = -1;
  f.style.cssText = "position:fixed;top:0;left:0;width:1280px;height:800px;border:0;visibility:hidden;pointer-events:none";
  f.src = "drawn.html";
  try {
    const here = (await import("./drawnFrame.js?worker&url")).default; // (built by itself: nothing of the app comes along)
    await came(f, (x) => document.body.append(x));
    const d = f.contentDocument;
    if (!d?.querySelector("meta[name=notes-page][content=drawn]")) throw new Error("not loaded"); // (some other page came in its place)
    const put = (x) => d.head.append(x);
    await Promise.all([...document.querySelectorAll("link[rel=stylesheet], style")].map((s) => { const x = d.importNode(s, true); return x.localName === "link" ? came(x, put).catch(() => {}) : put(x); }));
    const s = d.createElement("script"); s.type = "module"; s.src = here;
    await came(s, put);
    return f;
  } catch (e) { f.remove(); throw e; }
}
export async function katex() {
  katexP ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([k]) => (katexIs = k.default));
  return katexP;
}
// A diagram's picture (an SVG's markup) or { error }. (review) Mermaid keeps state while it draws, so diagrams are
// drawn one after another, each with its own id: a broken diagram can never mark the one before it as broken.
let queue = Promise.resolve();
// the app's colours are part of a drawn diagram: another theme draws it again (the one for paper is the same in all)
const look = (code, print) => {
  if (print) return `print\n${String(code ?? "").trim()}`;
  const s = getComputedStyle(document.documentElement);
  return [dark(), ...["--bg", "--tx", "--tx2", "--acc"].map((v) => s.getPropertyValue(v)), String(code ?? "").trim()].join("\n");
};
export const diagramNow = (code, print = false) => drawnAs.get(look(code, print)) ?? null;
export function drawDiagram(code, print = false) {
  const was = locks, run = queue.then(async () => {
    const k = look(code, print), got = drawnAs.get(k) ?? await drawOne(code, print);
    if (got.svg && was === locks) { drawnAs.set(k, got); if (drawnAs.size > 60) drawnAs.delete(drawnAs.keys().next().value); }
    return got;
  });
  queue = run.catch(() => {});
  return run;
}
const LATE = { error: "it took too long" };
async function drawOne(code, print) {
  const text = String(code ?? "").trim();
  if (!text) return { error: "Write a diagram here, like: graph TD; A-->B" };
  clearTimeout(idle);
  // (a frame taken away while it draws may never answer: the diagrams after it don't wait for it)
  let late = /** @type {any} */ (0);
  const limit = new Promise((ok) => { late = setTimeout(ok, 60_000, LATE); });
  try {
    const got = await Promise.race([drawIn(text, print), limit]);
    if (got.missing) throw new Error("not loaded");
    if (got === LATE) closeFrame();
    return got;
  } catch {
    // a piece is gone, as after an update: the next try gets a new frame (this one remembers what failed), and the page
    // loads again, as for any piece of its own (core/stale.js hears this)
    closeFrame(); dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    return { error: "Notes couldn't load what draws it" };
  } finally { clearTimeout(late); idle = setTimeout(() => { queue = queue.then(closeFrame); }, 20_000); }
}
async function drawIn(text, print) {
  const f = await (frameP ??= openFrame()), d = f.contentDocument, root = document.documentElement;
  for (const { name, value } of root.attributes) if (d.documentElement.getAttribute(name) !== value) d.documentElement.setAttribute(name, value);
  const font = getComputedStyle(document.body).fontFamily;
  await Promise.all(["400", "700"].map((w) => d.fonts.load(`${w} 16px ${font}`, text))).catch(() => {});
  return f.contentWindow.notesDraw({ id: `nb-dg-${++n}`, text,
    // (a Gantt chart fills its page: as wide as a note's at most, so its letters keep their size)
    config: { ...colours(print), gantt: { useWidth: print ? 720 : Math.min(innerWidth, 720) } } });
}
// Why there's no drawing, in a sentence
export const whyNot = (kind, { error, never }) => `This ${kind === "diagram" ? "diagram" : "formula"} can't be drawn${never ? "" : " yet"}: ${error}`;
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
