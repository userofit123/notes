<script setup>
import { onBeforeUnmount, ref, watch } from "vue";
import { useEditor, EditorContent } from "@tiptap/vue-3";
import Placeholder from "@tiptap/extension-placeholder";
import Icon from "../Icon.vue";
import { off } from "../../lib/why.js";
import { formatting, Picture } from "../../lib/noteFormat.js";
import { pictureId, safeLink, safePicture, typedLink } from "../../lib/notebook.js";
import { addPicture, pictureUrl } from "../../stores/notebook.js";
import { askText } from "../../core/ask.js";
import { openMenu } from "../../core/menu.js";

// A rich note: the text as it looks, with a toolbar of its own. Markdown goes in and comes out;
// typing Markdown ("# ", "- ", "**bold**") formats as you go. Loaded only when a note is opened, as the editor
// (Tiptap) is large. Also shows a Markdown note's preview (readonly), so nothing in a note is ever put in the page as HTML.
const props = defineProps({ id: String, body: { type: String, default: "" }, readonly: Boolean, label: { type: String, default: "Note" } });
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
let known = "", timer = null; // the text as last read in or sent out
const now = (ed) => tidy(ed.getMarkdown());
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
const editor = useEditor({
  extensions: [...formatting({ picture: Shown }), Placeholder.configure({ placeholder: "Write something…" })],
  content: props.body, contentType: "markdown",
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
  if (!ed || tidy(md) === known) return;
  const { from } = ed.state.selection;
  ed.commands.setContent(md, { contentType: "markdown", emitUpdate: false });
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
const TOOLS = [
  [["bold", "Bold", "Ctrl+B", go((c) => c.toggleBold()), "bold"],
    ["italic", "Italic", "Ctrl+I", go((c) => c.toggleItalic()), "italic"],
    ["strike", "Strikethrough", "Ctrl+Shift+S", go((c) => c.toggleStrike()), "strike"]],
  [1, 2, 3].map((level) => ["h" + level, "Heading " + level, "Ctrl+Alt+" + level, go((c) => c.toggleHeading({ level })), "heading", { level }]),
  [["list", "Bulleted list", "Ctrl+Shift+8", go((c) => c.toggleBulletList()), "bulletList"],
    ["listnum", "Numbered list", "Ctrl+Shift+7", go((c) => c.toggleOrderedList()), "orderedList"],
    ["checklist", "Checklist", "Ctrl+Shift+9", go((c) => c.toggleTaskList()), "taskList"],
    ["quote", "Quote", "Ctrl+Shift+B", go((c) => c.toggleBlockquote()), "blockquote"]],
  [["code", "Code", "Ctrl+E", go((c) => c.toggleCode()), "code"],
    ["codeblock", "Code block", "Ctrl+Alt+C", go((c) => c.toggleCodeBlock()), "codeBlock"],
    ["unformat", "Clear formatting", "", go((c) => c.unsetAllMarks().clearNodes())]],
  [["link", "Link", "", changeLink, "link"], ["image", "Add a picture", "", () => picker.value.click()]],
  [["undo", "Undo", "Ctrl+Z", go((c) => c.undo())], ["redo", "Redo", "Ctrl+Shift+Z", go((c) => c.redo())]],
];
const NOTHING = { undo: "Nothing to undo yet.", redo: "Nothing to redo: you have not undone anything." };
const why = (icon) => ((icon === "undo" || icon === "redo") && !editor.value?.can()[icon]() ? NOTHING[icon] : "");
function picked(e) { insert(pictures(e.target.files)); e.target.value = ""; }
// At once: Tiptap's own focus() waits a frame, and what is typed in that moment would still go to the title.
function focus() { const ed = editor.value; ed?.commands.setTextSelection(0); ed?.view.focus(); }
defineExpose({ focus });
</script>

<template>
  <div class="nb-edit">
    <div v-if="!readonly" class="nb-tools" role="toolbar" aria-label="Formatting">
      <div v-for="(group, i) in TOOLS" :key="i" class="nb-tgroup">
        <button v-for="[icon, name, keys, run, mark, attrs] in group" :key="icon" type="button" class="ib nb-tool" :class="{ on: mark && editor?.isActive(mark, attrs) }"
                :aria-pressed="mark ? !!editor?.isActive(mark, attrs) : null" v-bind="off(why(icon))" :aria-label="name" :data-tip="keys ? `${name} · ${key(keys)}` : name"
                @mousedown.prevent @click="run"><Icon :name="icon" :size="18" /></button>
      </div>
      <input ref="picker" type="file" accept="image/*" multiple hidden @change="picked" />
    </div>
    <EditorContent :editor="editor" class="nb-doc" />
  </div>
</template>
