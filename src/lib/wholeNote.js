import { Editor } from "@tiptap/core";
import { formatting, tame } from "./noteFormat.js";
import { Shown } from "./shownPicture.js";
import { DoneLast } from "./doneLast.js";
import { TextDirection } from "./textDirection.js";
import { MathMarks } from "./mathMarks.js";
import { TagMarks } from "./tagMarks.js";

// A Markdown note drawn whole, as View shows it, for printing (its editor draws only the lines in sight).
// { el, ready: once its pictures are in (or 4 seconds have gone), done() }
export function wholeNote(text, { doneLast = false } = {}) {
  const el = document.createElement("div"); el.className = "nb-edit";
  const ed = new Editor({ element: el, editable: false, content: tame(text), contentType: "markdown", editorProps: { attributes: { class: "n-body nb-body" } },
    extensions: [...formatting({ picture: Shown }), DoneLast.configure({ on: () => doneLast }), TextDirection, MathMarks, TagMarks] });
  const until = Date.now() + 4000, waits = () => el.querySelector(".nb-pic.wait") && Date.now() < until;
  const ready = (async () => { while (waits()) await new Promise((r) => setTimeout(r, 50)); })();
  return { el, ready, done: () => ed.destroy() };
}
