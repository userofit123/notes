import { Editor } from "@tiptap/core";
import { CodeBlock, formatting, tame } from "./noteFormat.js";
import { pictureId } from "./notebook.js";
import { pictureUrl } from "../stores/notebook.js";
import { diagramNow, drawDiagram, drawMath, katex, mathIn, mathNow } from "./drawn.js";
import { Shown } from "./shownPicture.js";
import { DoneLast } from "./doneLast.js";
import { TextDirection } from "./textDirection.js";
import { MathMarks } from "./mathMarks.js";
import { TagMarks } from "./tagMarks.js";

const kindOf = (lang) => (lang === "mermaid" ? "diagram" : lang === "math" || lang === "latex" ? "math" : null);

// In the copy a diagram or formula is drawn as View shows it (CodeBlockView.vue's classes); its code stays until it is.
const Drawn = CodeBlock.extend({
  addNodeView() {
    return ({ node }) => {
      const lang = node.attrs.language, kind = kindOf(lang), pre = document.createElement("pre"), code = document.createElement("code");
      if (lang) code.className = `language-${lang}`;
      pre.append(code);
      if (!kind) return { dom: pre, contentDOM: code };
      const dom = document.createElement("div"), at = document.createElement("div");
      dom.className = "nb-code drawn"; at.className = `nb-drawn ${kind} nb-drawn-wait`;
      code.textContent = node.textContent; at.append(pre); dom.append(at);
      const put = (r) => {
        const x = document.createElement(r.error ? "p" : "div");
        x.className = r.error ? "nb-drawn-err" : r.svg ? "nb-drawn-svg" : "nb-drawn-math";
        if (r.error) x.textContent = `This ${kind === "diagram" ? "diagram" : "formula"} can't be drawn yet: ${r.error}`;
        else x.innerHTML = r.svg ?? r.html;
        at.replaceChildren(x); at.classList.remove("nb-drawn-wait");
      };
      const now = kind === "diagram" ? diagramNow(node.textContent) : mathNow(node.textContent, true);
      if (now) put(now); else (kind === "diagram" ? drawDiagram(node.textContent) : drawMath(node.textContent, true)).then(put);
      return { dom, ignoreMutation: () => true };
    };
  },
});

// What a print needs that can't be had at once (pictures' addresses, diagrams, the formula drawer and its letters),
// got ahead of time: when a Markdown note with any of them is being written, and before the menu's PDF.
const held = []; // the note's pictures, loaded: the browser's own Print shows them without waiting
addEventListener("notes:relock", () => { held.length = 0; });
export async function getReady(text) {
  const pics = [...new Set([...text.matchAll(/note-image:[\w-]+/g)].map((m) => pictureId(m[0])).filter(Boolean))];
  const blocks = [...text.matchAll(/^[ \t]*(`{3,}|~{3,})[ \t]*(mermaid|math|latex)\b[^\n]*\n([\s\S]*?)^[ \t]*\1/gm)];
  const math = blocks.some((m) => m[2] !== "mermaid") || (text.includes("$") && mathIn(text).length > 0);
  const loaded = [];
  const jobs = pics.map(async (id) => {
    const url = await pictureUrl(id).catch(() => null); if (!url) return;
    const img = new Image(); img.src = url; loaded.push(img); await img.decode().catch(() => {});
  });
  for (const m of blocks) if (m[2] === "mermaid") jobs.push(drawDiagram(m[3].replace(/\n$/, "")));
  if (math) jobs.push(katex().then(() => Promise.all([...document.fonts].filter((f) => f.family.includes("KaTeX")).map((f) => f.load()))));
  await Promise.allSettled(jobs);
  held.splice(0, held.length, ...loaded);
}

// A Markdown note drawn whole, as View shows it, for printing (its editor draws only the lines in sight).
// { el, ready: once its pictures and drawings are in (or 4 seconds have gone), done() }
export function wholeNote(text, { doneLast = false } = {}) {
  const el = document.createElement("div"); el.className = "nb-edit";
  const ed = new Editor({ element: el, editable: false, content: tame(text), contentType: "markdown", editorProps: { attributes: { class: "n-body nb-body" } },
    extensions: [...formatting({ picture: Shown, codeBlock: Drawn }), DoneLast.configure({ on: () => doneLast }), TextDirection, MathMarks, TagMarks] });
  const until = Date.now() + 4000, waits = () => el.querySelector(".nb-pic.wait, .nb-math.wait, .nb-drawn-wait") && Date.now() < until;
  const ready = (async () => { while (waits()) await new Promise((r) => setTimeout(r, 50)); })();
  return { el, ready, done: () => ed.destroy() };
}
