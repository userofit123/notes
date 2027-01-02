// (R) Misspelt words in a rich note get a red wavy line (core/spell.js does the checking, off the page's thread).
// Code blocks, inline code and links are left alone, and so is the word being typed until the cursor leaves it.
// The marks are decorations: they're drawn over the text and never saved into the note.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { mistakes, ownChecker, WORD } from "../core/spell.js";

export const spellKey = new PluginKey("spellMarks");

// every word in the note that the checker should look at, with where it is
export function wordsIn(doc) {
  const out = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") return false;
    if (!node.isTextblock) return true;
    node.forEach((child, off) => {
      if (!child.isText || child.marks.some((m) => m.type.name === "code" || m.type.name === "link")) return;
      for (const m of child.text.matchAll(WORD)) {
        if (m[0].length < 2) continue;
        const from = pos + 1 + off + m.index;
        out.push({ from, to: from + m[0].length, word: m[0] });
      }
    });
    return false;
  });
  return out;
}

export const SpellMarks = Extension.create({
  name: "spellMarks",
  addOptions() { return { ver: () => /** @type {number} */ (0) }; },
  addProseMirrorPlugins() {
    const opts = this.options;
    return [new Plugin({
      key: spellKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, set) { const next = tr.getMeta(spellKey); return next ?? set.map(tr.mapping, tr.doc); },
      },
      props: { decorations: (state) => spellKey.getState(state) },
      view(view) {
        let timer = /** @type {any} */ (0), typed = false, run = 0, lastVer = -1, gone = false;
        const check = async () => {
          if (gone) return;
          const mine = ++run;
          if (!ownChecker() || !view.editable) { if (spellKey.getState(view.state) !== DecorationSet.empty) view.dispatch(view.state.tr.setMeta(spellKey, DecorationSet.empty).setMeta("addToHistory", false)); return; }
          const words = wordsIn(view.state.doc);
          const bad = await mistakes(words.map((w) => w.word));
          if (gone || mine !== run) return; // the note changed meanwhile: a newer check is on its way
          const head = view.state.selection.head;
          const marks = words.filter((w) => bad.has(w.word) && !(typed && head >= w.from && head <= w.to))
            .map((w) => Decoration.inline(w.from, w.to, { class: "nb-miss", "data-word": w.word }, { word: w.word }));
          view.dispatch(view.state.tr.setMeta(spellKey, DecorationSet.create(view.state.doc, marks)).setMeta("addToHistory", false));
        };
        const soon = (ms = 450) => { clearTimeout(timer); timer = setTimeout(check, ms); };
        soon(250);
        // a tap or click in the note ends "still typing this word", even when it leaves the caret where it was (a tap
        // on a red word opens its corrections and keeps the caret): the word keeps its red line after the sheet closes
        const tapped = () => { if (typed) { typed = false; soon(120); } };
        view.dom.addEventListener("pointerdown", tapped, true);
        return {
          update(v, prev) {
            const ver = opts.ver();
            if (ver !== lastVer) { lastVer = ver; soon(50); return; }
            if (!v.state.doc.eq(prev.doc)) { typed = true; soon(); }
            else if (typed && !v.state.selection.eq(prev.selection)) { typed = false; soon(120); }
          },
          destroy() { gone = true; clearTimeout(timer); view.dom.removeEventListener("pointerdown", tapped, true); },
        };
      },
    })];
  },
});
