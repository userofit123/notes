<script setup>
// (R, decision 11) A Markdown note's text, typed in CodeMirror: the note reads in the normal font (as in Obsidian or
// Bear), its marks (#, **, _, `, >, - and the rest) dimmed, headings and bold strong, code tinted, and the lines of a
// code block (between ``` marks) in a code font. One editor holds the text and draws it, so the cursor and the
// selection always sit on the letters, whatever the font. The marks come from the same reading of the text as before
// (src/lib/mdPaint.js), so a note looks the same as it did outside its code blocks.
// To the note around it, it answers as the text box it replaces did: value, selectionStart and selectionEnd,
// setSelectionRange, focus, select; and a few more (replace, undo, redo, the place of a letter on the page).
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Annotation, Compartment, EditorSelection, EditorState, RangeSetBuilder, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, keymap, placeholder as placeholderExt } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, redo as redoCmd, undo as undoCmd } from "@codemirror/commands";
import { lineMarks } from "../../lib/mdPaint.js";

const props = defineProps({ value: { type: String, default: "" }, readonly: Boolean, placeholder: { type: String, default: "" }, label: { type: String, default: "" }, spellcheck: Boolean });
const emit = defineEmits(["input", "click", "keydown", "blur", "focus", "paste", "drop", "dragover"]);
const host = ref(null);
let view = null;
const outside = Annotation.define(); // a change that came from the note (another device, a restore), not from typing
const ro = new Compartment(), attrs = new Compartment();

// ---- the look: marks from the text, a line class for the lines of a code block ----
const FENCE = /^\s{0,3}(```+|~~~+)/;
const kinds = {}; for (const k of ["m", "u", "b", "h", "c", "k", "f"]) kinds[k] = Decoration.mark({ class: `md-${k}` });
const codeLine = Decoration.line({ class: "md-kl" }), openLine = Decoration.line({ class: "md-kl md-fl md-fo" }), closeLine = Decoration.line({ class: "md-kl md-fl md-fc" });
// (only the lines on screen get their marks: the code blocks are found from the top, which is quick; reading every
// line's marks on every key slowed a long note down on a slow phone)
function paint(view) {
  const doc = view.state.doc, lb = new RangeSetBuilder(), mb = new RangeSetBuilder();
  const ranges = view.visibleRanges, last = ranges.length ? ranges[ranges.length - 1].to : 0;
  const shown = (from, to) => ranges.some((r) => from <= r.to && to >= r.from);
  let fence = null, at = 0;
  for (const text of doc.iterLines()) {
    const from = at, to = at + text.length; at = to + 1;
    if (from > last) break;
    const was = fence, f = FENCE.exec(text);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null; }
    else if (f) fence = f[1];
    if (!shown(from, to)) continue;
    if (was || f) { lb.add(from, from, !was ? openLine : fence ? codeLine : closeLine); continue; }
    // the marks, in order of where they start (a code block's lines are dimmed and tinted by their line class)
    for (const [a, z, k] of lineMarks(text, null).out.filter(([a, z]) => z > a).sort((x, y) => x[0] - y[0] || y[1] - x[1])) mb.add(from + a, from + z, kinds[k]);
  }
  return { lines: lb.finish(), marks: mb.finish() };
}
const look = ViewPlugin.fromClass(class {
  /** @param {any} view */
  constructor(view) { this.v = /** @type {any} */ (paint(view)); }
  update(u) { if (u.docChanged || u.viewportChanged) this.v = paint(u.view); }
}, { provide: (p) => [EditorView.decorations.of((view) => view.plugin(p)?.v.lines ?? Decoration.none), EditorView.decorations.of((view) => view.plugin(p)?.v.marks ?? Decoration.none)] });
// ---- the red lines of the spelling check, and the find match being shown ----
const setMisses = /** @type {any} */ (StateEffect.define()), setFind = /** @type {any} */ (StateEffect.define());
const missMark = (at) => Decoration.mark({ tagName: "mark", class: "nb-miss", attributes: { "data-at": String(at) } });
const misses = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setMisses)) { const b = /** @type {any} */ (new RangeSetBuilder()); for (const m of [...e.value].sort((x, y) => x.at - y.at)) if (m.len > 0 && m.at + m.len <= tr.state.doc.length) b.add(m.at, m.at + m.len, missMark(m.at)); deco = b.finish(); }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const findOn = Decoration.mark({ class: "nb-find-on" });
const find = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setFind)) deco = e.value && e.value[1] > e.value[0] && e.value[1] <= tr.state.doc.length ? Decoration.set([findOn.range(e.value[0], e.value[1])]) : Decoration.none;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const contentAttrs = () => EditorView.contentAttributes.of({ "aria-label": props.label, spellcheck: props.spellcheck ? "true" : "false", autocapitalize: "sentences", autocorrect: "on", "aria-multiline": "true" });

onMounted(() => {
  view = new EditorView({
    parent: host.value,
    state: EditorState.create({
      doc: props.value ?? "",
      extensions: [
        history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorView.lineWrapping, EditorView.perLineTextDirection.of(true),
        placeholderExt(props.placeholder), ro.of(EditorState.readOnly.of(!!props.readonly)), attrs.of(contentAttrs()), look, misses, find,
        EditorView.updateListener.of((u) => { if (u.docChanged && !u.transactions.some((t) => t.annotation(outside))) emit("input", u.state.doc.toString()); }),
        EditorView.domEventHandlers({
          // (as the box did: the note's own keys first, and a key it takes isn't the editor's)
          keydown: (e) => { emit("keydown", e); return e.defaultPrevented; },
          paste: (e) => { emit("paste", e); return e.defaultPrevented; },
          drop: (e) => { emit("drop", e); return e.defaultPrevented; },
          dragover: (e) => { emit("dragover", e); return false; },
          // (the cursor is where the tap put it once the editor has read the page's selection)
          click: (e) => { requestAnimationFrame(() => emit("click", e)); return false; },
          blur: (e) => { emit("blur", e); return false; },
          focus: (e) => { emit("focus", e); return false; },
        }),
      ],
    }),
  });
});
onBeforeUnmount(() => { view?.destroy(); view = null; });
// the note changed outside the editor (sync, a restore, another pane): only the part that differs is put in, and not as
// a step of Undo, so the cursor and the selection stay on their words and Undo takes back only what was written here
watch(() => props.value, (v) => {
  if (!view) return; const now = view.state.doc.toString(), next = (v ?? "").replace(/\r\n?/g, "\n"); if (next === now) return;
  const most = Math.min(now.length, next.length);
  let a = 0, z = 0;
  while (a < most && now[a] === next[a]) a++;
  while (z < most - a && now[now.length - 1 - z] === next[next.length - 1 - z]) z++;
  view.dispatch({ changes: { from: a, to: now.length - z, insert: next.slice(a, next.length - z) }, annotations: [outside.of(true), Transaction.addToHistory.of(false)] });
});
watch(() => props.readonly, (r) => view?.dispatch({ effects: ro.reconfigure(EditorState.readOnly.of(!!r)) }));
watch(() => [props.spellcheck, props.label], () => view?.dispatch({ effects: attrs.reconfigure(contentAttrs()) }));

// ---- as the text box ----
const sel = () => view?.state.selection.main;
defineExpose({
  get value() { return view ? view.state.doc.toString() : props.value ?? ""; },
  get selectionStart() { return sel()?.from ?? 0; },
  get selectionEnd() { return sel()?.to ?? 0; },
  get el() { return view?.dom ?? null; },
  get isConnected() { return !!view?.dom.isConnected; },
  setSelectionRange(a, z = a) { if (!view) return; const n = view.state.doc.length; view.dispatch({ selection: EditorSelection.single(Math.min(a, n), Math.min(z, n)) }); },
  focus(o = {}) { if (!view) return; view.contentDOM.focus({ preventScroll: !!o.preventScroll }); },
  blur() { view?.contentDOM.blur(); },
  select() { if (view) view.dispatch({ selection: EditorSelection.single(0, view.state.doc.length) }); },
  hasFocus() { return !!view?.hasFocus; },
  // a change as typing makes it: one step that Undo takes back, the cursor after the new text
  replace(from, to, text) {
    if (!view) return; const n = view.state.doc.length; from = Math.min(from, n); to = Math.min(to, n);
    view.dispatch({ changes: { from, to, insert: text }, selection: EditorSelection.cursor(from + text.length), userEvent: "input" });
  },
  undo() { return view ? undoCmd(view) : false; },
  redo() { return view ? redoCmd(view) : false; },
  // where a letter is on the page: its box when it's drawn, else the top of its line (from the editor's own measure)
  rectAt(pos) {
    if (!view) return null; pos = Math.min(pos, view.state.doc.length);
    const r = view.coordsAtPos(pos); if (r) return r;
    const blk = view.lineBlockAt(pos), top = view.documentTop + blk.top; return { left: view.contentDOM.getBoundingClientRect().left, right: view.contentDOM.getBoundingClientRect().left, top, bottom: top + blk.height };
  },
  topAt(pos) { if (!view) return 0; pos = Math.min(pos, view.state.doc.length); const r = view.coordsAtPos(pos); return r ? r.top : view.documentTop + view.lineBlockAt(pos).top; },
  setMisses(list) { view?.dispatch({ effects: setMisses.of(list ?? []) }); },
  showFind(from, to) { view?.dispatch({ effects: setFind.of(from == null ? null : [from, to]) }); },
});
</script>

<template>
  <div ref="host" class="nb-mdhost" />
</template>
