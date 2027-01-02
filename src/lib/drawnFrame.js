// Where diagrams are drawn (drawn.js): this file runs inside a hidden frame whose own rule (CSP) lets in no picture but
// one carried in the drawing, and nothing from any other place. Mermaid builds and measures a diagram from the note's
// own words before it can be cleaned, so it never does that in the page itself. Built by itself, like a worker.
import { cleanCss, cleanSvg, guard, staysHere } from "./drawnClean.js";

const OUTSIDE = { error: "pictures from other places aren't shown in diagrams", never: true };
let loaded = null;
const load = () => (loaded ??= Promise.all([import("mermaid"), import("dompurify")]).then(([m, p]) => [m.default, guard(p.default)]));

// A style sheet with only the rules that stay in this drawing and fetch nothing. Read by the browser itself, so what's
// kept is what it understood: a rule for anything but the drawing (#id …), or one holding others, is left out.
const MOVES = ["dash", "edge-animation-frame"]; // (Mermaid's own, for its moving arrows)
function ownRules(css, id) {
  const el = document.createElement("style");
  el.textContent = css; document.head.append(el);
  const own = new RegExp(`^\\s*#${id}(?![\\w-])`), out = [];
  for (const r of el.sheet?.cssRules ?? []) {
    const text = r.selectorText !== undefined ? (r.selectorText.split(",").every((s) => own.test(s)) ? `${r.selectorText}{${r.style.cssText}}` : "")
      : r.type === 7 && MOVES.includes(r.name) ? r.cssText : "";
    if (text && cleanCss(text)) out.push(text);
  }
  el.remove();
  return out.join("\n");
}
// The dates under a Gantt chart: where they'd run into each other, only every second (third…) one stays
function thinDates(svg) {
  for (const axis of svg.querySelectorAll(".grid")) {
    const dates = [...axis.querySelectorAll(".tick text")], at = dates.map((d) => d.getBoundingClientRect());
    const fits = (n) => at.every((r, i) => i % n || i < n || r.left >= at[i - n].right + 8);
    let n = 1; while (n < dates.length && !fits(n)) n++;
    dates.forEach((d, i) => { if (i % n) d.remove(); });
  }
}
// A piece of Mermaid (each kind of diagram is one) that couldn't be fetched, in each browser's words: no mistake in the note
const notFetched = (e) => e?.name === "TypeError" && /import(ed|ing)\b.*\bmodule|module script/i.test(e.message);
// { svg } (clean), { error } in plain words, or { missing: true }
async function draw({ id, text, config }) {
  try {
    const [m, purify] = await load();
    m.initialize(config);
    await m.parse(text);
    // (a box sized by its picture can't be drawn without it)
    const { db } = await m.mermaidAPI.getDiagramFromText(text);
    if (db.getData?.().nodes?.some((x) => x.img && !staysHere(x.img))) return OUTSIDE;
    const { svg } = await m.render(id, text);
    const at = document.createElement("div");
    at.innerHTML = svg;
    // (Mermaid cleaned it by the same rules already: a picture from elsewhere has lost its address by now)
    if ([...at.querySelectorAll("image, img")].some((x) => !staysHere(x.getAttribute("href") ?? x.getAttribute("xlink:href") ?? x.getAttribute("src") ?? ""))) return OUTSIDE;
    for (const x of at.querySelectorAll(".node-labels")) x.parentNode.append(x); // (a Sankey's words, over its bands)
    const clean = (s) => cleanSvg(purify, s, (css) => ownRules(css, id));
    at.innerHTML = clean(at.innerHTML);
    if (!at.querySelector(".grid .tick")) return { svg: at.innerHTML };
    document.body.append(at);
    thinDates(at);
    at.remove();
    return { svg: clean(at.innerHTML) };
  } catch (e) {
    if (notFetched(e)) return { missing: true };
    // (review) in plain words: which line has the mistake, not the parser's own message
    const msg = String(e?.message ?? e), line = /line (\d+)/i.exec(msg)?.[1];
    return { error: line ? `there's a mistake on line ${line}` : /no diagram type/i.test(msg) ? "the first line should name the kind of diagram, like graph TD" : "check how it's written" };
  } finally { document.body.replaceChildren(); } // (what Mermaid leaves behind on a mistake)
}
globalThis.notesDraw = draw;
