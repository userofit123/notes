<script setup>
import { onBeforeUnmount, ref, watch } from "vue";
import { useEditor, EditorContent } from "@tiptap/vue-3";
import Placeholder from "@tiptap/extension-placeholder";
import Icon from "../Icon.vue";
import { off } from "../../lib/why.js";
import { formatting, documentFormatting, Picture, isHtml, FONTS, SIZES, COLORS, MARKS } from "../../lib/noteFormat.js";
import { pictureId, safeLink, safePicture, typedLink } from "../../lib/notebook.js";
import { addPicture, pictureUrl } from "../../stores/notebook.js";
import { askText } from "../../core/ask.js";
import { openMenu, groups } from "../../core/menu.js";
import { phone } from "../../core/device.js";

// A rich note: a full document, as it looks, with a toolbar of its own (fonts, sizes, colours, highlight, underline,
// alignment, lists, tables…). It's kept as HTML; one from before that is Markdown is read as Markdown. Typing Markdown
// ("# ", "- ", "**bold**") formats as you go. Loaded only when a note is opened, as the editor (Tiptap) is large. Also
// shows a Markdown note's preview (readonly, Markdown in): nothing in a note is ever put in the page as raw HTML, only
// what the editor's pieces make of it.
// pictures: false for a linked file's note (its file keeps no pictures of Notes')
const props = defineProps({ id: String, body: { type: String, default: "" }, readonly: Boolean, label: { type: String, default: "Note" }, pictures: { type: Boolean, default: true } });
const emit = defineEmits(["change", "ready"]);

// A picture's address in the note is only its id: the picture itself comes from this device or the server.
const Shown = Picture.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("span"), img = document.createElement("img");
      dom.className = "nb-pic";
      img.draggable = false; img.referrerPolicy = "no-referrer"; img.decoding = "async";
      dom.append(img);
      const fail = () => {
        dom.classList.remove("wait"); dom.classList.add("gone"); dom.dataset.say = "This picture can't be shown right now";
        dom.dataset.why = "The picture didn't load. It may be on another device that hasn't reached the server yet, or this device can't reach the server."; dom.dataset.whyOpen = "";
      };
      img.onload = () => { dom.classList.remove("wait", "gone"); delete dom.dataset.why; delete dom.dataset.whyOpen; };
      img.onerror = fail;
      let src;
      const show = async (n) => {
        img.alt = n.attrs.alt ?? "";
        if (n.attrs.src === src) return;
        src = n.attrs.src;
        dom.classList.add("wait");
        const id = pictureId(src), url = id ? await pictureUrl(id) : safePicture(src);
        if (url) img.src = url; else fail();
      };
      show(node);
      return { dom, update: (n) => n.type.name === "image" && (show(n), true) };
    };
  },
});

// Empty lines at the end aren't part of the text: the editor adds one under a picture or a table, to write on.
const tidy = (md) => md.replace(/(?:\s|&nbsp;)+$/, "");
const tidyHtml = (h) => h.replace(/(?:<p><\/p>)+$/, "");
let known = "", timer = null; // the text as last read in or sent out
const doc = !props.readonly; // a rich note (a document, kept as HTML); otherwise a Markdown note's preview
const now = (ed) => (doc ? (ed.isEmpty ? "" : tidyHtml(ed.getHTML())) : tidy(ed.getMarkdown()));
const kindOf = (body) => (doc && isHtml(body) ? "html" : "markdown");
function send() {
  clearTimeout(timer); timer = null;
  const md = now(editor.value);
  if (md === known) return;
  known = md;
  emit("change", md, props.id); // with its id: the last words of a note being left arrive when another is already open
}
const pictures = (list) => [...(list ?? [])].filter((f) => f.type.startsWith("image/"));
async function insert(files, at = null) {
  for (const f of files) {
    const src = await addPicture(f);
    const ed = editor.value;
    if (!src || !ed || ed.isDestroyed) continue;
    // a line of its own, so it never sits right against the words
    const node = { type: "paragraph", content: [{ type: "image", attrs: { src, alt: f.name?.replace(/\.[^.]+$/, "").replace(/[[\]()\\]/g, " ").trim() || "Picture" } }] };
    const chain = ed.chain().focus();
    (at == null ? chain.insertContent(node) : chain.insertContentAt(Math.min(at, ed.state.doc.content.size), node)).run();
    at = null; // the next one goes after it
  }
}
const MARKDOWN = /^(#{1,6} |[-*+] |\d+\. |> |```|\|.+\|\s*$)|\*\*\S[^*]*\*\*|\[[^\]]+\]\(\S+\)/m;

// Above useEditor, which takes the editor down when leaving: what is still waiting is read out of it first.
onBeforeUnmount(() => { if (timer) send(); });
// The phone's formatting bar sits just above the keyboard, and only while you write (the keyboard's height comes from
// the visible part of the page: the space it takes at the bottom).
const editing = ref(false);
function kbInset() {
  const v = window.visualViewport;
  document.documentElement.style.setProperty("--kb", `${v ? Math.max(0, Math.round(innerHeight - v.height - v.offsetTop)) : 0}px`);
}
window.visualViewport?.addEventListener("resize", kbInset);
window.visualViewport?.addEventListener("scroll", kbInset);
onBeforeUnmount(() => { window.visualViewport?.removeEventListener("resize", kbInset); window.visualViewport?.removeEventListener("scroll", kbInset); });
let blurT = 0;
const editor = useEditor({
  onFocus: () => { clearTimeout(blurT); editing.value = true; kbInset(); },
  // (a tap on the bar or its sheet takes the focus a moment: only a real leave hides the bar)
  onBlur: () => { clearTimeout(blurT); blurT = setTimeout(() => { if (!document.querySelector(".menu-catch") && !document.activeElement?.closest?.(".nb-tools")) editing.value = false; }, 250); },
  extensions: [...(doc ? documentFormatting({ picture: Shown }) : formatting({ picture: Shown })), Placeholder.configure({ placeholder: "Write something…" })],
  content: props.body, contentType: kindOf(props.body),
  editable: !props.readonly,
  editorProps: {
    attributes: { class: "n-body nb-body", "aria-label": props.label, ...(props.readonly ? {} : { role: "textbox", "aria-multiline": "true" }), dir: "auto" },
    // pictures inside pasted pages: only ones with a web address (a "data:" one would put the whole picture in the text)
    transformPastedHTML(html) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("img").forEach((i) => { if (!/^https?:/i.test(i.getAttribute("src") ?? "")) i.remove(); });
      return doc.body.innerHTML;
    },
    handlePaste(view, e) {
      const files = pictures(e.clipboardData?.files), text = e.clipboardData?.getData("text/plain") ?? "";
      if (files.length && !text) { insert(files); return true; }
      if (text && !e.clipboardData.getData("text/html") && MARKDOWN.test(text) && !editor.value.isActive("codeBlock")) return editor.value.commands.insertContent(text, { contentType: "markdown" });
      return false;
    },
    handleDrop(view, e, slice, moved) {
      const files = pictures(e.dataTransfer?.files);
      if (moved || !files.length) return false;
      e.preventDefault();
      insert(files, view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? null);
      return true;
    },
    handleClick(view, pos, e) {
      const a = e.target.closest?.("a[href]");
      if (!a) return false;
      const href = safeLink(a.getAttribute("href"));
      if (!href) return false;
      if (props.readonly || e.ctrlKey || e.metaKey) { e.preventDefault(); openLink(href); return true; }
      linkMenu(e, href, a.getBoundingClientRect());
      return false;
    },
  },
  onCreate: ({ editor: ed }) => { known = now(ed); emit("ready"); },
  // a long text takes a moment to write out: not on every key then
  onUpdate: ({ editor: ed }) => { if (ed.state.doc.content.size < 40_000) send(); else timer ??= setTimeout(send, 300); },
});
const flush = () => { if (timer) send(); };
addEventListener("pagehide", flush, true);
onBeforeUnmount(() => removeEventListener("pagehide", flush, true));

// Changed from outside (another device): shown, with the cursor about where it was.
watch(() => props.body, (md) => {
  const ed = editor.value;
  if (!ed || (doc ? tidyHtml(md) : tidy(md)) === known) return;
  const { from } = ed.state.selection;
  ed.commands.setContent(md, { contentType: kindOf(md), emitUpdate: false });
  ed.commands.setTextSelection(Math.min(from, ed.state.doc.content.size));
  known = now(ed);
});
watch(() => props.readonly, (r) => editor.value?.setEditable(!r));

// ---- links ----
const openLink = (href) => (window.notesApp?.openLink ? window.notesApp.openLink(href) : window.open(href, "_blank", "noopener"));
function linkMenu(e, href, at) {
  openMenu(e, [
    { label: "Open link", icon: "external", run: () => openLink(href) },
    { label: "Change link…", icon: "edit", run: changeLink },
    { label: "Remove link", icon: "unlink", run: () => editor.value.chain().focus().extendMarkRange("link").unsetLink().run() },
  ], { at });
}
async function changeLink() {
  const ed = editor.value, had = ed.getAttributes("link").href;
  const { from, to, empty } = ed.state.selection;
  const typed = await askText(had ? "Change link" : "Add a link", "", had ? "Change" : "Add", { value: had ?? "", placeholder: "example.com" });
  if (!typed) return ed.commands.focus();
  const href = typedLink(typed);
  if (!href) return ed.commands.focus();
  const chain = ed.chain().focus().setTextSelection({ from, to });
  if (had) chain.extendMarkRange("link").setLink({ href }).run();
  else if (empty) chain.insertContent([{ type: "text", text: typed, marks: [{ type: "link", attrs: { href } }] }, { type: "text", text: " " }]).run();
  else chain.setLink({ href }).run();
}

// ---- the toolbar ----
const picker = ref(null);
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const key = (k) => (mac ? k.replace("Ctrl+", "⌘").replace("Shift+", "⇧").replace("Alt+", "⌥") : k);
const go = (fn) => () => fn(editor.value.chain().focus()).run();
// A choice from a list (a menu under its button): the text styles, fonts, sizes, colours, alignment, the table's actions.
const ed = () => editor.value;
const pick = (e, items) => openMenu(e, items, { at: e.currentTarget.getBoundingClientRect() });
const styleNow = () => { for (const l of [1, 2, 3]) if (ed()?.isActive("heading", { level: l })) return `Heading ${l}`; return ed()?.isActive("codeBlock") ? "Code" : "Text"; };
const styleMenu = (e) => pick(e, [
  { label: "Text", icon: "edit", checked: styleNow() === "Text", run: go((c) => c.setParagraph()) },
  ...[1, 2, 3].map((l) => ({ label: `Heading ${l}`, icon: "h" + l, hint: key("Ctrl+Alt+" + l), checked: styleNow() === `Heading ${l}`, run: go((c) => c.toggleHeading({ level: l })) })),
  { label: "Code", icon: "codeblock", checked: styleNow() === "Code", run: go((c) => c.toggleCodeBlock()) },
]);
const fontNow = () => Object.entries(FONTS).find(([, v]) => v && ed()?.getAttributes("textStyle").fontFamily === v)?.[0] ?? "Default";
const fontMenu = (e) => pick(e, Object.entries(FONTS).map(([n, v]) => ({ label: n, icon: "font", checked: fontNow() === n, run: go((c) => (v ? c.setFontFamily(v) : c.unsetFontFamily())) })));
const sizeNow = () => (ed()?.getAttributes("textStyle").fontSize ?? "").replace("px", "") || "Size";
const sizeMenu = (e) => pick(e, [{ label: "Default size", icon: "font", checked: sizeNow() === "Size", run: go((c) => c.unsetFontSize()) }, ...SIZES.map((z) => ({ label: z.replace("px", ""), icon: null, checked: ed()?.getAttributes("textStyle").fontSize === z, run: go((c) => c.setFontSize(z)) }))]);
const colorNow = () => ed()?.getAttributes("textStyle").color ?? null;
const colorMenu = (e) => pick(e, [{ label: "Default colour", icon: "close", run: go((c) => c.unsetColor()) }, ...Object.entries(COLORS).map(([n, v]) => ({ label: n, swatch: v, checked: colorNow() === v, run: go((c) => c.setColor(v)) }))]);
const markMenu = (e) => pick(e, [{ label: "No highlight", icon: "close", run: go((c) => c.unsetHighlight()) }, ...Object.entries(MARKS).map(([n, v]) => ({ label: n, swatch: v, checked: ed()?.isActive("highlight", { color: v }), run: go((c) => c.setHighlight({ color: v })) }))]);
const ALIGNS = [["left", "Align left", "alignleft", "Ctrl+Shift+L"], ["center", "Centre", "aligncenter", "Ctrl+Shift+E"], ["right", "Align right", "alignright", "Ctrl+Shift+R"], ["justify", "Justify", "alignjust", "Ctrl+Shift+J"]];
const alignNow = () => ALIGNS.find(([a]) => ed()?.isActive({ textAlign: a }))?.[2] ?? "alignleft";
const alignMenu = (e) => pick(e, ALIGNS.map(([a, l, i, k]) => ({ label: l, icon: i, hint: key(k), checked: ed()?.isActive({ textAlign: a }), run: go((c) => c.setTextAlign(a)) })));
const inTable = () => !!ed()?.isActive("table");
const tableMenu = (e) => pick(e, inTable() ? [
  { label: "Row above", icon: "arrowup", run: go((c) => c.addRowBefore()) }, { label: "Row below", icon: "arrowdown", run: go((c) => c.addRowAfter()) },
  { label: "Column before", icon: "chevronl", run: go((c) => c.addColumnBefore()) }, { label: "Column after", icon: "chevron", run: go((c) => c.addColumnAfter()) },
  "-", { label: "Header row on or off", icon: "table", run: go((c) => c.toggleHeaderRow()) }, { label: "Merge or split cells", icon: "split", run: go((c) => c.mergeOrSplit()) },
  "-", { label: "Delete row", icon: "minus", danger: true, run: go((c) => c.deleteRow()) }, { label: "Delete column", icon: "minus", danger: true, run: go((c) => c.deleteColumn()) },
  { label: "Delete table", icon: "trash", danger: true, run: go((c) => c.deleteTable()) },
] : [2, 3, 4].map((n) => ({ label: `Table, ${n} columns`, icon: "table", run: go((c) => c.insertTable({ rows: 3, cols: n, withHeaderRow: true })) })));
const inList = () => ed()?.isActive("listItem") || ed()?.isActive("taskItem");
const indent = (more) => { const t = ed()?.isActive("taskItem") ? "taskItem" : "listItem"; go((c) => (more ? c.sinkListItem(t) : c.liftListItem(t)))(); };
// [icon, name, keys, run, mark, attrs] for a button; { menu } for a list (label: its text shown, when it has one)
const TOOLS = doc ? [
  [{ menu: styleMenu, name: "Text style", text: styleNow, wide: true }, { menu: fontMenu, name: "Font", text: fontNow }, { menu: sizeMenu, name: "Size", text: sizeNow }],
  [["bold", "Bold", "Ctrl+B", go((c) => c.toggleBold()), "bold"],
    ["italic", "Italic", "Ctrl+I", go((c) => c.toggleItalic()), "italic"],
    ["underline", "Underline", "Ctrl+U", go((c) => c.toggleUnderline()), "underline"],
    ["strike", "Strikethrough", "Ctrl+Shift+S", go((c) => c.toggleStrike()), "strike"],
    ["sub", "Subscript", "Ctrl+,", go((c) => c.toggleSubscript()), "subscript"],
    ["sup", "Superscript", "Ctrl+.", go((c) => c.toggleSuperscript()), "superscript"]],
  [{ menu: colorMenu, name: "Text colour", icon: "textcolor", bar: colorNow }, { menu: markMenu, name: "Highlight", icon: "highlight", bar: () => ed()?.getAttributes("highlight").color ?? null }, { menu: alignMenu, name: "Alignment", icon: alignNow }],
  [["list", "Bulleted list", "Ctrl+Shift+8", go((c) => c.toggleBulletList()), "bulletList"],
    ["listnum", "Numbered list", "Ctrl+Shift+7", go((c) => c.toggleOrderedList()), "orderedList"],
    ["checklist", "Checklist", "Ctrl+Shift+9", go((c) => c.toggleTaskList()), "taskList"],
    ["outdent", "Less indent", "Shift+Tab", () => indent(false), null, null, () => !inList()],
    ["indent", "More indent", "Tab", () => indent(true), null, null, () => !inList()]],
  [["quote", "Quote", "Ctrl+Shift+B", go((c) => c.toggleBlockquote()), "blockquote"],
    ["code", "Code", "Ctrl+E", go((c) => c.toggleCode()), "code"],
    { menu: tableMenu, name: "Table", icon: "table", on: inTable },
    ["hr", "Line across", "", go((c) => c.setHorizontalRule())]],
  [["link", "Link", "", changeLink, "link"], ...(props.pictures ? [["image", "Add a picture", "", () => picker.value.click()]] : [])],
  [["unformat", "Clear formatting", "", go((c) => c.unsetAllMarks().clearNodes())], ["undo", "Undo", "Ctrl+Z", go((c) => c.undo())], ["redo", "Redo", "Ctrl+Shift+Z", go((c) => c.redo())]],
] : [];
// The phone's bar: the eight things used most, in reach of the thumb. Aa holds the text's look (style, alignment, font,
// size, colour, highlight and the rest); + holds what goes into the note (lists, table, quote, code, line, link, picture).
const lookMenu = (e) => pick(e, groups(
  [null, [
    { label: "Style", seg: [["Text", (c) => c.setParagraph(), () => styleNow() === "Text"], ...[1, 2, 3].map((l) => [`H${l}`, (c) => c.toggleHeading({ level: l }), () => styleNow() === `Heading ${l}`])].map(([label, fn, on]) => ({ label, on: on(), run: go(fn) })) },
    { label: "Align", seg: ALIGNS.map(([a, l]) => ({ label: { left: "Left", center: "Centre", right: "Right", justify: "Full" }[a], on: !!ed()?.isActive({ textAlign: a }), run: go((c) => c.setTextAlign(a)) })) },
  ]],
  ["Text", [
    { label: `Font: ${fontNow()}`, icon: "font", items: Object.entries(FONTS).map(([n, v]) => ({ label: n, icon: fontNow() === n ? "check" : "blank", run: go((c) => (v ? c.setFontFamily(v) : c.unsetFontFamily())) })) },
    { label: `Size: ${sizeNow() === "Size" ? "Default" : sizeNow()}`, icon: "font", items: [{ label: "Default size", icon: sizeNow() === "Size" ? "check" : "blank", run: go((c) => c.unsetFontSize()) }, ...SIZES.map((z) => ({ label: z.replace("px", ""), icon: ed()?.getAttributes("textStyle").fontSize === z ? "check" : "blank", run: go((c) => c.setFontSize(z)) }))] },
    { label: "Colour", icon: "textcolor", items: [{ label: "Default colour", icon: "close", run: go((c) => c.unsetColor()) }, ...Object.entries(COLORS).map(([n, v]) => ({ label: n, swatch: v, run: go((c) => c.setColor(v)) }))] },
    { label: "Highlight", icon: "highlight", items: [{ label: "No highlight", icon: "close", run: go((c) => c.unsetHighlight()) }, ...Object.entries(MARKS).map(([n, v]) => ({ label: n, swatch: v, run: go((c) => c.setHighlight({ color: v })) }))] },
  ]],
  ["More", [
    { label: "Strikethrough", icon: "strike", checked: !!ed()?.isActive("strike"), run: go((c) => c.toggleStrike()) },
    { label: "Subscript", icon: "sub", checked: !!ed()?.isActive("subscript"), run: go((c) => c.toggleSubscript()) },
    { label: "Superscript", icon: "sup", checked: !!ed()?.isActive("superscript"), run: go((c) => c.toggleSuperscript()) },
    { label: "Inline code", icon: "code", checked: !!ed()?.isActive("code"), run: go((c) => c.toggleCode()) },
    { label: "Clear formatting", icon: "unformat", run: go((c) => c.unsetAllMarks().clearNodes()) },
  ]],
));
const insertMenu = (e) => pick(e, groups(
  ["Lists", [
    { label: "Numbered list", icon: "listnum", checked: !!ed()?.isActive("orderedList"), run: go((c) => c.toggleOrderedList()) },
    inList() && { label: "More indent", icon: "indent", run: () => indent(true) },
    inList() && { label: "Less indent", icon: "outdent", run: () => indent(false) },
  ]],
  ["Add", [
    { label: "Quote", icon: "quote", checked: !!ed()?.isActive("blockquote"), run: go((c) => c.toggleBlockquote()) },
    { label: "Code block", icon: "codeblock", checked: !!ed()?.isActive("codeBlock"), run: go((c) => c.toggleCodeBlock()) },
    { label: inTable() ? "Table" : "Table…", icon: "table", items: inTable() ? null : [2, 3, 4].map((n) => ({ label: `${n} columns`, icon: "table", run: go((c) => c.insertTable({ rows: 3, cols: n, withHeaderRow: true })) })), run: inTable() ? (() => tableMenu({ currentTarget: e.currentTarget, preventDefault() {}, stopPropagation() {}, clientX: 0, clientY: 0 })) : undefined },
    { label: "Line across", icon: "hr", run: go((c) => c.setHorizontalRule()) },
    { label: "Link…", icon: "link", run: changeLink },
    props.pictures && { label: "Picture…", icon: "image", run: () => picker.value.click() },
  ]],
));
const PHONE_TOOLS = doc ? [[
  { menu: lookMenu, name: "Text look: style, font, size, colour", icon: "font" },
  ["bold", "Bold", "", go((c) => c.toggleBold()), "bold"],
  ["italic", "Italic", "", go((c) => c.toggleItalic()), "italic"],
  ["underline", "Underline", "", go((c) => c.toggleUnderline()), "underline"],
  ["list", "Bulleted list", "", go((c) => c.toggleBulletList()), "bulletList"],
  ["checklist", "Checklist", "", go((c) => c.toggleTaskList()), "taskList"],
  { menu: insertMenu, name: "Add: list, table, quote, link, picture", icon: "plus" },
  ["undo", "Undo", "", go((c) => c.undo())],
]] : [];
const NOOP_WHY = { outdent: "Put the cursor in a list to change its indent.", indent: "Put the cursor in a list to change its indent." };
const NOTHING = { undo: "Nothing to undo yet.", redo: "Nothing to redo: you have not undone anything." };
const why = (icon, offIf) => ((icon === "undo" || icon === "redo") && !editor.value?.can()[icon]() ? NOTHING[icon] : offIf?.() ? NOOP_WHY[icon] ?? "" : "");
function picked(e) { insert(pictures(e.target.files)); e.target.value = ""; }
// At once: Tiptap's own focus() waits a frame, and what is typed in that moment would still go to the title.
function focus() { const ed = editor.value; ed?.commands.setTextSelection(0); ed?.view.focus(); }
defineExpose({ focus });
</script>

<template>
  <div class="nb-edit">
    <div v-if="!readonly" v-show="!phone || editing" class="nb-tools" :class="{ docked: phone }" role="toolbar" aria-label="Formatting">
      <div v-for="(group, i) in (phone ? PHONE_TOOLS : TOOLS)" :key="i" class="nb-tgroup">
        <template v-for="(t, j) in group" :key="j">
          <!-- a list: the text shown now (Heading 1, Serif, 16) or an icon, and a small arrow -->
          <button v-if="t.menu" type="button" class="nb-tool nb-tsel" :class="{ ib: !t.text, wide: t.wide, on: t.on?.() }" aria-haspopup="menu" :aria-label="t.text ? `${t.name}: ${t.text()}` : t.name" :data-tip="t.name"
                  @mousedown.prevent @click="t.menu">
            <span v-if="t.text" class="nb-tsel-t">{{ t.text() }}</span>
            <Icon v-else :name="typeof t.icon === 'function' ? t.icon() : t.icon" :size="18" />
            <i v-if="t.bar" class="nb-tbar" :style="{ background: t.bar() ?? 'currentColor', opacity: t.bar() ? 1 : .35 }" />
            <Icon v-if="t.text" name="chevron" :size="12" class="nb-tsel-c" />
          </button>
          <button v-else type="button" class="ib nb-tool" :class="{ on: t[4] && editor?.isActive(t[4], t[5]) }"
                  :aria-pressed="t[4] ? !!editor?.isActive(t[4], t[5]) : null" v-bind="off(why(t[0], t[6]))" :aria-label="t[1]" :data-tip="t[2] ? `${t[1]} · ${key(t[2])}` : t[1]"
                  @mousedown.prevent @click="t[3]"><Icon :name="t[0]" :size="18" /></button>
        </template>
      </div>
      <input ref="picker" type="file" accept="image/*" multiple hidden @change="picked" />
    </div>
    <EditorContent :editor="editor" class="nb-doc" />
  </div>
</template>
