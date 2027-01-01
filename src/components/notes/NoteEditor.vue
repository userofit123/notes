<script setup>
import { EASE, motionMs } from "../../core/motion.js";
import { popupRules } from "../../core/popups.js";
import { TextSelection } from "@tiptap/pm/state";
import { keyboard } from "../../core/keyboard.js";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useEditor, EditorContent, VueNodeViewRenderer } from "@tiptap/vue-3";
import CodeBlockView from "./CodeBlockView.vue";
import { NearCaret } from "../../lib/nearCaret.js";
import Placeholder from "@tiptap/extension-placeholder";
import Icon from "../Icon.vue";
import { off } from "../../lib/why.js";
import { formatting, documentFormatting, Picture, CodeBlock, isHtml, FONTS, SIZES, COLORS, MARKS } from "../../lib/noteFormat.js";
import { pictureId, safeLink, safePicture, typedLink, NOTE_LINK, nameOf } from "../../lib/notebook.js";
import { addPicture, pictureUrl } from "../../stores/notebook.js";
import { askText } from "../../core/ask.js";
import { openMenu, groups } from "../../core/menu.js";
import { phone } from "../../core/device.js";
import { FindReplace, findKey } from "../../lib/findReplace.js";
import { SlashMenu } from "../../lib/slashMenu.js";
import { DoneLast } from "../../lib/doneLast.js";
import { TextDirection, directionAt } from "../../lib/textDirection.js";
import { todayName, accountNow, notebook, noteById, newNote, editNote } from "../../stores/notebook.js";
import { NoteLinks, linkChoices } from "../../lib/noteLinks.js";
import { MathMarks } from "../../lib/mathMarks.js";
import { TagMarks } from "../../lib/tagMarks.js";
import { quietChange } from "../../lib/quietChange.js";
import { SpellMarks, spellKey } from "../../lib/spellMarks.js";
import { spelling, ownChecker, suggestions, addWord, ignoreWord } from "../../core/spell.js";
import { sheetSpelling, spellSheet } from "../../lib/spellSheet.js";

// A rich note: a full document, as it looks, with a toolbar of its own (fonts, sizes, colours, highlight, underline,
// alignment, lists, tables…). It's kept as HTML; one from before that is Markdown is read as Markdown. Typing Markdown
// ("# ", "- ", "**bold**") formats as you go. Loaded only when a note is opened, as the editor (Tiptap) is large. Also
// shows a Markdown note's preview (readonly, Markdown in): nothing in a note is ever put in the page as raw HTML, only
// what the editor's pieces make of it.
// pictures: false for a linked file's note (its file keeps no pictures of Notes')
const props = defineProps({ id: String, body: { type: String, default: "" }, readonly: Boolean, viewing: Boolean, tickable: Boolean, label: { type: String, default: "Note" }, pictures: { type: Boolean, default: true } });
const emit = defineEmits(["change", "ready", "tick"]);
// (audit E-6) a checklist can be ticked while reading (View, a Markdown note's preview), as in Obsidian's reading view:
// a rich note's box changes in the note; a Markdown note's "[ ]" changes in its text (NotesApp), nothing else in it.
// Not in a note that can't change (a read-only file, a locked one)
// (review 2) the box that was tapped is found by its place on the page, not by the item the editor's box was made for:
// the editor reuses a box for another item once the items move (ticked items go to the bottom), so that item was stale
// and a second tap did nothing or changed another line
let tickLi = null;
function readTick(_node, checked) {
  const ed = editor.value; if (!ed || !props.tickable || !tickLi) return false;
  let at = -1, k, i = 0, node = null;
  ed.state.doc.descendants((n, pos) => { if (at >= 0) return false; if (n.type.name === "taskItem" && ed.view.nodeDOM(pos) === tickLi) { at = pos; node = n; } return true; });
  if (at < 0) return false;
  // which box it is, counted among the boxes in the same state (ticked or not): a preview shows ticked items at the bottom
  // of their list, so its order isn't the text's, but within each state the order is the same
  const was = !!node.attrs.checked;
  ed.state.doc.descendants((n, pos) => { if (pos >= at) return false; if (n.type.name === "taskItem" && !!n.attrs.checked === was) i++; return true; });
  k = i;
  if (at < 0) return false;
  // a Markdown preview: only the text changes (NotesApp), and the preview is drawn again from it
  if (!doc) { emit("tick", k, checked, props.id); return false; }
  touched = true;
  ed.view.dispatch(ed.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, checked }));
  send();
  return true;
}

// (R) a code block with its language list and Copy (CodeBlockView.vue)
const CodedBlock = CodeBlock.extend({ addNodeView() { return VueNodeViewRenderer(CodeBlockView); } });
// A picture's address in the note is only its id: the picture itself comes from this device or the server.
// (R, decision 7) pictures from other sites show once they're asked for, for as long as the app is open
const shownOutside = new Set();
const outside = (url) => { try { const u = new URL(url, location.href); return /^https?:$/.test(u.protocol) && u.host !== location.host; } catch { return false; } };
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
        if (!url) return fail();
        // (R, decision 7) a picture from elsewhere on the web isn't fetched by itself (that tells the other site you read
        // the note): its place shows a clear picture-shaped box saying where it's from, and a tap shows it. Pictures kept
        // in Notes (on the server or this device) always show
        if (!id && outside(url) && !shownOutside.has(url)) return ask(url);
        dom.querySelector(".nb-pic-ask")?.remove(); dom.classList.remove("ask"); img.src = url;
      };
      const ask = (url) => {
        dom.classList.remove("wait", "gone"); dom.classList.add("ask");
        let b = dom.querySelector(".nb-pic-ask");
        if (!b) { b = document.createElement("button"); b.type = "button"; b.className = "nb-pic-ask"; b.contentEditable = "false"; dom.append(b); }
        let host = ""; try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* shown without its site */ }
        b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m4 18 5-5 3 3 3-3 5 5"/></svg><b>Picture from the web</b><small></small><span>Tap to show</span>`;
        b.querySelector("small").textContent = host || "another site";
        b.setAttribute("aria-label", `Show the picture from ${host || "another site"}`);
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); shownOutside.add(url); b.remove(); dom.classList.remove("ask"); dom.classList.add("wait"); img.src = url; };
      };
      show(node);
      return { dom, update: (n) => n.type.name === "image" && (show(n), true) };
    };
  },
});

// Empty lines at the end aren't part of the text: the editor adds one under a picture or a table, to write on.
const tidy = (md) => md.replace(/(?:\s|&nbsp;)+$/, "");
// (reviewer) whatever the empty line carries (a direction, a break), it is not part of the text
const tidyHtml = (h) => h.replace(/(?:<p(?:\s[^>]*)?>(?:\s|<br[^>]*>)*<\/p>)+$/, "");
let known = "", timer = null; // the text as last read in or sent out
// (audit P-B1) Only a person's own edit saves. Opening a note lets the editor tidy what it read (a direction on each line,
// a checklist's order, a table's widths): that changed the text and counted as an edit, so each open saved the note again
// and every other device downloaded it. Until the person types, taps, pastes, drops or runs a command here, what the editor
// has is only taken as the note's text as read, never sent.
let touched = false;
const touch = () => { touched = true; };
const touching = (f) => (...a) => { touched = true; return f(...a); };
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
// (audit E-12) pasted plain text is read as Markdown only when it plainly is: a code fence, a table, a link or bold, two
// or more Markdown lines, or one line that is all Markdown. One line like "- Dana" in a letter, or "# 5 floor" in an
// address, no longer turns the whole paste into a list or a heading
const BLOCK = /^(#{1,6} |[-*+] |\d+\. |> )/;
function looksMarkdown(text) {
  if (!MARKDOWN.test(text)) return false;
  if (/^```/m.test(text) || /\*\*\S[^*]*\*\*|\[[^\]]+\]\(\S+\)/.test(text)) return true;
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.filter((l) => /^\|.+\|\s*$/.test(l)).length >= 2) return true;
  const marked = lines.filter((l) => BLOCK.test(l)).length;
  return marked >= 2 || (lines.length === 1 && marked === 1);
}

// Above useEditor, which takes the editor down when leaving: what is still waiting is read out of it first.
onBeforeUnmount(() => { if (timer) send(); });
// The phone's formatting bar sits on the keyboard, and only while the keyboard is open while you write: with the
// keyboard down it isn't there at all (R: it sat behind the navigation bar). core/keyboard.js knows the keyboard.
const editing = ref(false);
// ---- (R) the "/" menu (lib/slashMenu.js): the blocks it adds, and the list by the cursor ----
const SLASH = [
  { k: "h1", label: "Heading 1", icon: "h1", also: "title big", run: (c) => c.setNode("heading", { level: 1 }).run() },
  { k: "h2", label: "Heading 2", icon: "h2", also: "subtitle", run: (c) => c.setNode("heading", { level: 2 }).run() },
  { k: "h3", label: "Heading 3", icon: "h3", also: "small", run: (c) => c.setNode("heading", { level: 3 }).run() },
  { k: "p", label: "Text", icon: "typeface", also: "paragraph plain", run: (c) => c.setParagraph().run() },
  { k: "ul", label: "Bulleted list", icon: "list", also: "bullets", run: (c) => c.toggleBulletList().run() },
  { k: "ol", label: "Numbered list", icon: "listnum", also: "numbers ordered", run: (c) => c.toggleOrderedList().run() },
  { k: "task", label: "Checklist", icon: "checklist", also: "todo tasks checkbox", run: (c) => c.toggleTaskList().run() },
  { k: "quote", label: "Quote", icon: "quote", also: "blockquote", run: (c) => c.toggleBlockquote().run() },
  { k: "code", label: "Code block", icon: "codeblock", also: "snippet", run: (c) => c.toggleCodeBlock().run() },
  { k: "diagram", label: "Diagram", icon: "diagram", also: "mermaid flowchart chart graph", run: (c, ed) => sampleBlock(c, ed, "mermaid", "graph TD\n  A[Start] --> B[Next]") },
  { k: "math", label: "Formula", icon: "formula", also: "math latex equation katex", run: (c, ed) => sampleBlock(c, ed, "math", "E = mc^2") },
  { k: "table", label: "Table", icon: "table", also: "grid", run: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { k: "pic", label: "Picture", icon: "image", also: "image photo", off: () => !props.pictures, run: (c) => { c.run(); picker.value?.click(); } },
  { k: "rtl", label: "Right to left", icon: "dirrtl", also: "rtl direction right", run: (c) => c.setTextDirection("rtl").run() },
  { k: "ltr", label: "Left to right", icon: "dirltr", also: "ltr direction left", run: (c) => c.setTextDirection("ltr").run() },
  { k: "hr", label: "Line across", icon: "hr", also: "divider separator rule", run: (c) => c.setHorizontalRule().run() },
  { k: "date", label: "Today's date", icon: "calendar", also: "date today", run: (c) => c.insertContent(todayName() + " ").run() },
];
// (review RC-2) a diagram or formula block goes in with its sample selected, so what's typed next replaces it
function sampleBlock(c, ed, language, sample) {
  const at = ed.state.selection.from;
  c.insertContent({ type: "codeBlock", attrs: { language }, content: [{ type: "text", text: sample }] }).run();
  let found = null;
  ed.state.doc.nodesBetween(Math.max(0, at - 2), ed.state.doc.content.size, (node, pos) => { if (found !== null) return false; if (node.type.name === "codeBlock" && node.attrs.language === language && node.textContent === sample) { found = pos; return false; } });
  if (found !== null) ed.chain().focus().setTextSelection({ from: found + 1, to: found + 1 + sample.length }).run();
}
const slash = ref(null); // { items, at, top, left, pick }
function slashItems(query) {
  const q = String(query ?? "").toLowerCase();
  return SLASH.filter((x) => !x.off?.() && (!q || x.label.toLowerCase().includes(q) || x.also.includes(q) || x.k.startsWith(q)));
}
function slashRender() { return listRender(slash); }
// (R, Round B) [[ : the notes to link to (lib/noteLinks.js), then "New note …" for words that name none
const linkPick = ref(null);
const folderName = (id) => (id ? notebook.folders.find((f) => f.id === id)?.name ?? "" : "");
function linkItems(query) {
  const q = String(query ?? "").trim();
  const list = linkChoices(notebook.notes, q, props.id, nameOf).map((n) => ({ k: n.id, id: n.id, name: nameOf(n), label: nameOf(n), sub: folderName(n.folder), icon: "file" }));
  if (q && !list.some((x) => x.name.toLowerCase() === q.toLowerCase())) list.push({ k: "new", name: q, label: `New note “${q}”`, icon: "noteplus", make: () => { const id = newNote({ folder: noteById(props.id)?.folder ?? null }); editNote(id, { title: q }); return id; } });
  return list;
}
function linkRender() { return listRender(linkPick); }
function listRender(target) {
  // (review RA-3) the list opens on whichever side of the line has more room, never past the top bar or below what's
  // visible over the keyboard and the formatting bar, and scrolls inside when it's taller than that room
  const place = (p) => {
    const r = p.clientRect?.(); if (!r) return {};
    const vv = window.visualViewport, root = getComputedStyle(document.documentElement);
    const topEdge = (parseFloat(root.getPropertyValue("--st")) || 0) + 56 + 6;
    const dock = document.querySelector(".nb-tools.docked")?.getBoundingClientRect();
    const visBottom = Math.min(vv ? vv.height + vv.offsetTop : innerHeight, dock && dock.height ? dock.top : Infinity) - 6;
    const roomBelow = visBottom - (r.bottom + 6), roomAbove = r.top - 6 - topEdge;
    // (audit P-L9) under the line being typed whenever three choices fit there; above it, kept short, only when they don't
    const up = roomBelow < 150 && roomAbove > roomBelow;
    const max = Math.max(96, Math.min(up ? 232 : 300, up ? roomAbove : roomBelow));
    const left = Math.max(8, Math.min(r.left, innerWidth - (target === linkPick ? 288 : 248)));
    return up ? { top: null, bottom: innerHeight - r.top + 6, left, max } : { top: r.bottom + 6, bottom: null, left, max };
  };
  // (R: every popup behaves the same) a scroll you make (the wheel, a finger, the scroll bar) closes the list, as it does
  // the spelling popup. A scroll that typing or the caret makes (the line kept in view) only moves it with its line
  let last = null, raf = 0;
  const yours = (e) => { if (target.value && !e.target?.closest?.(".nb-slash")) target.value = null; };
  const follow = (e) => {
    if (!target.value || !last || e.target?.closest?.(".nb-slash")) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!target.value || !last) return;
      const r = last.clientRect?.(), vv = window.visualViewport, bottom = vv ? vv.height + vv.offsetTop : innerHeight;
      const top = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--st")) || 0) + 56;
      if (!r || r.bottom < top || r.top > bottom) { target.value = null; return; }
      target.value = { ...target.value, ...place(last) };
    });
  };
  const USER = ["wheel", "touchmove"];
  const stop = () => { removeEventListener("scroll", follow, { capture: true }); for (const t of USER) removeEventListener(t, yours, { capture: true }); cancelAnimationFrame(raf); last = null; };
  return {
    onStart: (p) => { last = p; addEventListener("scroll", follow, { capture: true, passive: true }); for (const t of USER) addEventListener(t, yours, { capture: true, passive: true }); target.value = { items: p.items, at: 0, ...place(p), pick: (x) => p.command(x) }; },
    onUpdate: (p) => { last = p; if (!target.value) return; target.value = { ...target.value, items: p.items, at: Math.min(target.value.at, Math.max(0, p.items.length - 1)), ...place(p), pick: (x) => p.command(x) }; },
    onKeyDown: ({ event }) => {
      const s = target.value; if (!s) return false;
      if (event.key === "Escape") { target.value = null; return true; }
      if (!s.items.length) return false;
      if (event.key === "ArrowDown") { s.at = (s.at + 1) % s.items.length; return true; }
      if (event.key === "ArrowUp") { s.at = (s.at - 1 + s.items.length) % s.items.length; return true; }
      if (event.key === "Enter" || event.key === "Tab") { s.pick(s.items[s.at]); return true; }
      return false;
    },
    onExit: () => { stop(); target.value = null; },
  };
}
// (R) find and replace (lib/findReplace.js): what the bar shows, "3 of 12"
const findInfo = ref({ count: 0, current: 0 });
// (R) a ticked item gliding to the bottom (lib/doneLast.js): where each item was before the tick, then each slides from
// there to its new place (by its words; an item drawn anew is matched the same way)
let before = null;
function snapItems(e) {
  if (!accountNow.value.doneLast || !e.target?.matches?.('ul[data-type="taskList"] > li > label, ul[data-type="taskList"] > li > label input')) return;
  const list = e.target.closest('ul[data-type="taskList"]'); if (!list) return;
  before = { list, at: new Map([...list.children].map((li) => [li.textContent, li.getBoundingClientRect().top])) };
  requestAnimationFrame(() => requestAnimationFrame(glideItems));
}
function glideItems() {
  const b = before; before = null;
  if (!b || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const list = b.list.isConnected ? b.list : null; if (!list) return;
  for (const li of list.children) {
    const was = b.at.get(li.textContent); if (was == null) continue;
    const dy = was - li.getBoundingClientRect().top;
    if (Math.abs(dy) > 1) li.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: motionMs(260), easing: EASE.drawer });
  }
}
const toolsShown = computed(() => !phone.value || (editing.value && keyboard.open));
let blurT = 0;
const editor = useEditor({
  onFocus: () => { clearTimeout(blurT); editing.value = true; },
  // (a tap on the bar or its sheet takes the focus a moment: only a real leave hides the bar)
  onBlur: () => { flush(); clearTimeout(blurT); blurT = setTimeout(() => { if (!document.querySelector(".menu-catch") && !document.activeElement?.closest?.(".nb-tools")) editing.value = false; }, 250); },
  extensions: [...(doc ? documentFormatting({ picture: Shown, codeBlock: CodedBlock }) : formatting({ picture: Shown, codeBlock: CodedBlock })).map((x) => (x.name === "taskItem" ? x.configure({ nested: true, onReadOnlyChecked: readTick }) : x)), Placeholder.configure({ placeholder: doc ? "Write something, or type / to add a heading, list, table…" : "Write something…" }), FindReplace,
    DoneLast.configure({ on: () => !!accountNow.value.doneLast }), TextDirection, NearCaret, MathMarks, TagMarks, SpellMarks.configure({ ver: () => spelling.ver * 2 + (ownChecker() ? 1 : 0) }),
    ...(doc && !props.readonly ? [SlashMenu.configure({ items: slashItems, render: slashRender }), NoteLinks.configure({ items: linkItems, render: linkRender })] : [])],
  content: props.body, contentType: kindOf(props.body),
  editable: !props.readonly && !props.viewing,
  editorProps: {
    // (M-34) while typing, the line with the caret stays clear of the formatting bar that sits on the keyboard
    scrollThreshold: { top: 16, bottom: phone.value ? 72 : 16, left: 0, right: 0 },
    scrollMargin: { top: 72, bottom: phone.value ? 80 : 24, left: 0, right: 0 },
    // nb-long: a long note, whose blocks out of sight the browser may skip (notes.css, lib/nearCaret.js)
    // (R) Notes' own checker underlines the mistakes, so the browser's own (which a phone's web view hardly shows) is off then
    attributes: (state) => ({ class: state.doc.childCount >= 40 ? "n-body nb-body nb-long" : "n-body nb-body", "aria-label": props.label, spellcheck: ownChecker() ? "false" : "true", ...(props.readonly ? {} : { role: "textbox", "aria-multiline": "true" }) }),
    // pictures inside pasted pages: only ones with a web address (a "data:" one would put the whole picture in the text)
    transformPastedHTML(html) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("img").forEach((i) => { if (!/^https?:/i.test(i.getAttribute("src") ?? "")) i.remove(); });
      return doc.body.innerHTML;
    },
    handlePaste(view, e) {
      const files = pictures(e.clipboardData?.files), text = e.clipboardData?.getData("text/plain") ?? "";
      if (files.length && !text) { insert(files); return true; }
      if (text && !e.clipboardData.getData("text/html") && looksMarkdown(text) && !editor.value.isActive("codeBlock")) return editor.value.commands.insertContent(text, { contentType: "markdown" });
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
      // (R) "touching a misspelt word should open the corrections": a tap on a word with the red line
      const miss = !props.readonly && !props.viewing && spellKey.getState(view.state)?.find(pos, pos).find((d) => d.from <= pos && pos <= d.to);
      if (miss) { spellOpen(view, miss); return false; }
      // (review) a #tag: reading, or with Ctrl/⌘, a tap opens its notes; while writing, a small menu offers that
      const tg = e.target.closest?.(".nb-tagmark");
      if (tg) {
        const open = () => dispatchEvent(new CustomEvent("notes:open-tag", { detail: tg.dataset.tag }));
        if (props.readonly || props.viewing || e.ctrlKey || e.metaKey) { e.preventDefault(); open(); return true; }
        openMenu(e, [{ label: `Show #${tg.dataset.tag} notes`, icon: "tag", run: open }], { at: tg.getBoundingClientRect() });
        return false;
      }
      const a = e.target.closest?.("a[href]");
      if (!a) return false;
      const href = safeLink(a.getAttribute("href"));
      if (!href) return false;
      if (props.readonly || props.viewing || e.ctrlKey || e.metaKey) { e.preventDefault(); openLink(href); return true; }
      // (audit E-13) the caret goes into the tapped link first, so Change link and Remove link act on that link (on a phone
      // the tap hadn't moved it yet: Change added a new link where the caret was, Remove did nothing)
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
      linkMenu(e, href, a.getBoundingClientRect());
      return false;
    },
  },
  onCreate: ({ editor: ed }) => {
    known = now(ed); emit("ready");
    // (review 2) before the box's own handler: which item's box it is (see readTick)
    ed.view.dom.addEventListener("change", (e) => { tickLi = e.target?.closest?.("li[data-checked]") ?? null; }, true);
  },
  // a long text takes a moment to write out: not on every key then
  onTransaction: ({ editor: ed }) => { const f = findKey.getState(ed.state); if (f) findInfo.value = { count: f.matches.length, current: f.matches.length ? f.current + 1 : 0 }; },
  // (R: slow typing in a long note) a long note is written out (to HTML or Markdown) once typing pauses, not on each key
  onUpdate: ({ editor: ed }) => { if (!touched) { known = now(ed); return; } if (ed.state.doc.content.size < 8_000) send(); else timer ??= setTimeout(send, 250); },
});
const flush = () => { if (timer) send(); };
// (reviewer) a click in the empty space under the last line puts the cursor at the end of the note, as people expect
function belowEnd(e) {
  const ed = editor.value; if (!ed || props.readonly || props.viewing || e.button !== 0) return;
  // an empty line (like the one under a checklist): the browser places no cursor in it by itself, so put it there
  const empty = e.target.closest?.("p, h1, h2, h3");
  if (empty && !empty.textContent.trim() && !empty.querySelector("img") && ed.view.dom.contains(empty)) {
    e.preventDefault(); touched = true;
    const pos = ed.view.posAtDOM(empty, 0);
    ed.view.focus();
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, pos)).scrollIntoView());
    requestAnimationFrame(() => { if (!getSelection()?.rangeCount) { const r = document.createRange(); r.setStart(empty, 0); r.collapse(true); getSelection().addRange(r); } });
    return;
  }
  const last = ed.view.dom.lastElementChild; if (!last || e.clientY <= last.getBoundingClientRect().bottom) return;
  e.preventDefault(); touched = true; ed.commands.focus("end");
}
// ---- (R) spelling: the corrections for a word with the red line, in a small pop-up by the word ----
const spellPop = ref(null); // { word, from, to, list, top, left, up }
watch(() => spelling.ver * 2 + (ownChecker() ? 1 : 0), () => { const ed = editor.value; if (ed && !ed.isDestroyed) ed.view.dispatch(ed.state.tr.setMeta("spellPoke", true).setMeta("addToHistory", false)); });
// where the pop-up goes: under the word, or over it when there's no room above the keyboard and the formatting bar
function spellWhere(view, from, to) {
  const a = view.coordsAtPos(from), b = view.coordsAtPos(to);
  const vv = window.visualViewport, bottom = Math.min(vv ? vv.height + vv.offsetTop : innerHeight, document.querySelector(".nb-tools.docked")?.getBoundingClientRect().top ?? Infinity);
  const up = bottom - a.bottom < 150;
  const left = Math.max(8, Math.min((a.left + b.right) / 2 - 130, innerWidth - 268));
  return { left, top: up ? null : a.bottom + 8, bottom: up ? innerHeight - a.top + 8 : null };
}
// (R) one tap on a red word with the keyboard down: the keyboard comes up and the page moves, and the pop-up stays
// open and moves with the word (it used to be left where the word was, under the keyboard)
let spellRaf = 0;
function spellFollow() {
  cancelAnimationFrame(spellRaf);
  spellRaf = requestAnimationFrame(() => {
    const p = spellPop.value, ed = editor.value; if (!p || !ed || ed.isDestroyed || p.to > ed.state.doc.content.size) return;
    // the word went under the keyboard: bring it up into view first, as the phone does for the cursor
    const vv = window.visualViewport, a = ed.view.coordsAtPos(p.from), seen = vv ? vv.height + vv.offsetTop : innerHeight;
    if (a.bottom > seen - 60 || a.top < 0) { const at = ed.view.domAtPos(p.from).node; (at.nodeType === 1 ? at : at.parentElement)?.scrollIntoView({ block: "center" }); }
    Object.assign(p, spellWhere(ed.view, p.from, p.to)); spellPop.value = { ...p };
  });
}
window.visualViewport?.addEventListener("resize", spellFollow); window.visualViewport?.addEventListener("scroll", spellFollow);
addEventListener("scroll", spellFollow, true); addEventListener("resize", spellFollow);
onBeforeUnmount(() => { window.visualViewport?.removeEventListener("resize", spellFollow); window.visualViewport?.removeEventListener("scroll", spellFollow); removeEventListener("scroll", spellFollow, true); removeEventListener("resize", spellFollow); });
async function spellOpen(view, d) {
  const word = d.spec.word ?? view.state.doc.textBetween(d.from, d.to);
  if (sheetSpelling()) {
    const a = view.coordsAtPos(d.from), z = view.coordsAtPos(d.to);
    const put = (s) => { const ed = editor.value; if (ed && ed.state.doc.textBetween(d.from, d.to) === word) ed.chain().focus().insertContentAt({ from: d.from, to: d.to }, s).run(); };
    spellSheet(word, { left: a.left, right: z.right, top: a.top, bottom: a.bottom, width: z.right - a.left, height: a.bottom - a.top }, { use: put, after: () => editor.value?.commands.focus() });
    return;
  }
  spellPop.value = { word, from: d.from, to: d.to, list: null, ...spellWhere(view, d.from, d.to) };
  for (const ms of [150, 350, 600]) setTimeout(spellFollow, ms); // the keyboard takes a moment to come up
  const list = await suggestions(word).catch(() => []);
  if (spellPop.value?.word === word && spellPop.value.from === d.from) spellPop.value = { ...spellPop.value, list };
}
function spellUse(s) {
  const p = spellPop.value, ed = editor.value; spellPop.value = null;
  if (!p || !ed || ed.state.doc.textBetween(p.from, p.to) !== p.word) return;
  ed.chain().focus().insertContentAt({ from: p.from, to: p.to }, s).run();
}
function spellAdd() { const p = spellPop.value; spellPop.value = null; if (p) addWord(p.word); editor.value?.commands.focus(); }
function spellIgnore() { const p = spellPop.value; spellPop.value = null; if (p) ignoreWord(p.word); editor.value?.commands.focus(); }
popupRules(() => !!spellPop.value, () => { spellPop.value = null; }, ".nb-spellpop");
// the "/" list and the link list: the same rules, but typing (what they follow) keeps them; a tap in the note itself
// moves the caret, which ends them on its own
popupRules(() => !!slash.value, () => { slash.value = null; }, ".nb-slash, .ProseMirror", { typing: false });
popupRules(() => !!linkPick.value, () => { linkPick.value = null; }, ".nb-slash, .ProseMirror", { typing: false });
// the right-click menu's spelling part, in a browser (the desktop app gives the computer's own): the word under the
// pointer, if it has the red line, with its corrections
async function spellItemsAt(x, y) {
  const ed = editor.value; if (!ed || !ownChecker()) return [];
  const at = ed.view.posAtCoords({ left: x, top: y })?.pos; if (at == null) return [];
  const d = spellKey.getState(ed.state)?.find(at, at).find((x) => x.from <= at && at <= x.to); if (!d) return [];
  const word = d.spec.word, list = await suggestions(word).catch(() => []);
  const put = (s) => () => { if (ed.state.doc.textBetween(d.from, d.to) === word) ed.chain().focus().insertContentAt({ from: d.from, to: d.to }, s).run(); };
  return [...(list.length ? list.slice(0, 4).map((s) => ({ label: s, icon: "spell", run: put(s) })) : [{ note: "No suggestions" }]),
    { label: `Add “${word}” to your words`, icon: "plus", run: () => addWord(word) }, { label: "Ignore", icon: "blank", run: () => ignoreWord(word) }];
}
// (the store asks for it before it takes in another device's change, locks, or the page goes away)
addEventListener("notes:hand-in", flush);
onBeforeUnmount(() => removeEventListener("notes:hand-in", flush));

// Changed from outside (another device): shown, with the cursor about where it was.
watch(() => props.body, (md) => {
  const ed = editor.value;
  if (!ed || (doc ? tidyHtml(md) : tidy(md)) === known) return;
  // only the parts that differ are put in (lib/quietChange.js)
  let next = null;
  ed.chain().setMeta("preventDispatch", true).setContent(md, { contentType: kindOf(md), emitUpdate: false }).command(({ tr }) => { next = tr.doc; return true; }).run();
  const tr = quietChange(ed.state, next);
  if (tr) ed.view.dispatch(tr);
  known = now(ed); touched = false; // what came in from another device is not an edit here either
});
// (View mode) the same editor, not editable: nothing is drawn again, the page stays where it was scrolled
watch(() => [props.readonly, props.viewing], ([r, v]) => { editor.value?.setEditable(!r && !v); if (v) editing.value = false; });

// ---- links ----
// a link to another note opens it here; any other in the browser
const openLink = (href) => (NOTE_LINK.test(href) ? dispatchEvent(new CustomEvent("notes:open-note", { detail: href.slice(6) }))
  : window.notesApp?.openLink ? window.notesApp.openLink(href) : window.open(href, "_blank", "noopener"));
function linkMenu(e, href, at) {
  openMenu(e, [
    NOTE_LINK.test(href) ? { label: "Open note", icon: "file", run: () => openLink(href) } : { label: "Open link", icon: "external", run: () => openLink(href) },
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
const picker = ref(null), camera = ref(null);
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const key = (k) => (mac ? k.replace("Ctrl+", "⌘").replace("Shift+", "⇧").replace("Alt+", "⌥") : k);
const go = (fn) => () => fn(editor.value.chain().focus()).run();
// A choice from a list (a menu under its button): the text styles, fonts, sizes, colours, alignment, the table's actions.
const ed = () => editor.value;
const pick = (e, items) => openMenu(e, items, { at: e.currentTarget.getBoundingClientRect() });
const styleNow = () => { for (const l of [1, 2, 3]) if (ed()?.isActive("heading", { level: l })) return `Heading ${l}`; return ed()?.isActive("codeBlock") ? "Code" : "Text"; };
const styleItems = () => [
  { label: "Text", icon: "edit", checked: styleNow() === "Text", run: go((c) => c.setParagraph()) },
  ...[1, 2, 3].map((l) => ({ label: `Heading ${l}`, icon: "h" + l, hint: key("Ctrl+Alt+" + l), checked: styleNow() === `Heading ${l}`, run: go((c) => c.toggleHeading({ level: l })) })),
  { label: "Code", icon: "codeblock", checked: styleNow() === "Code", run: go((c) => c.toggleCodeBlock()) },
];
const styleMenu = (e) => pick(e, styleItems());
const fontNow = () => Object.entries(FONTS).find(([, v]) => v && ed()?.getAttributes("textStyle").fontFamily === v)?.[0] ?? "Default";
const fontItems = () => Object.entries(FONTS).map(([n, v]) => ({ label: n, icon: "typeface", checked: fontNow() === n, run: go((c) => (v ? c.setFontFamily(v) : c.unsetFontFamily())) }));
const fontMenu = (e) => pick(e, fontItems());
const sizeNow = () => (ed()?.getAttributes("textStyle").fontSize ?? "").replace("px", "") || "Size";
const sizeItems = () => [{ label: "Default size", icon: "textsize", checked: sizeNow() === "Size", run: go((c) => c.unsetFontSize()) }, ...SIZES.map((z) => ({ label: z.replace("px", ""), icon: null, checked: ed()?.getAttributes("textStyle").fontSize === z, run: go((c) => c.setFontSize(z)) }))];
const sizeMenu = (e) => pick(e, sizeItems());
const colorNow = () => ed()?.getAttributes("textStyle").color ?? null;
const colorItems = () => [{ label: "Default colour", icon: "close", run: go((c) => c.unsetColor()) }, ...Object.entries(COLORS).map(([n, v]) => ({ label: n, swatch: v, checked: colorNow() === v, run: go((c) => c.setColor(v)) }))];
const colorMenu = (e) => pick(e, colorItems());
const markItems = () => [{ label: "No highlight", icon: "close", run: go((c) => c.unsetHighlight()) }, ...Object.entries(MARKS).map(([n, v]) => ({ label: n, swatch: v, checked: ed()?.isActive("highlight", { color: v }), run: go((c) => c.setHighlight({ color: v })) }))];
const markMenu = (e) => pick(e, markItems());
const ALIGNS = [["left", "Align left", "alignleft", "Ctrl+Shift+L"], ["center", "Centre", "aligncenter", "Ctrl+Shift+E"], ["right", "Align right", "alignright", "Ctrl+Shift+R"], ["justify", "Justify", "alignjust", "Ctrl+Shift+J"]];
const alignNow = () => ALIGNS.find(([a]) => ed()?.isActive({ textAlign: a }))?.[2] ?? "alignleft";
// (M-23) text with no alignment of its own reads as left-aligned, so Left is marked for it
const alignSet = () => { const e = ed(); return ALIGNS.map(([a]) => a).find((a) => a !== "left" && e?.isActive({ textAlign: a })) ?? "left"; };
const alignItems = () => { const now = alignSet(); return ALIGNS.map(([a, l, i, k]) => ({ label: l, icon: i, hint: key(k), checked: a === now, run: go((c) => c.setTextAlign(a)) })); };
const alignMenu = (e) => pick(e, alignItems());
const inTable = () => !!ed()?.isActive("table");
const tableItems = () => (inTable() ? [
  { label: "Row above", icon: "arrowup", run: go((c) => c.addRowBefore()) }, { label: "Row below", icon: "arrowdown", run: go((c) => c.addRowAfter()) },
  { label: "Column before", icon: "chevronl", run: go((c) => c.addColumnBefore()) }, { label: "Column after", icon: "chevron", run: go((c) => c.addColumnAfter()) },
  "-", { label: "Header row on or off", icon: "table", run: go((c) => c.toggleHeaderRow()) }, { label: "Merge or split cells", icon: "split", run: go((c) => c.mergeOrSplit()) },
  "-", { label: "Delete row", icon: "minus", danger: true, run: go((c) => c.deleteRow()) }, { label: "Delete column", icon: "minus", danger: true, run: go((c) => c.deleteColumn()) },
  { label: "Delete table", icon: "trash", danger: true, run: go((c) => c.deleteTable()) },
] : [2, 3, 4].map((n) => ({ label: `Table, ${n} columns`, icon: "table", run: go((c) => c.insertTable({ rows: 3, cols: n, withHeaderRow: true })) })));
const tableMenu = (e) => pick(e, tableItems());
// (R) a paragraph's direction: Auto (from its own words), right-to-left or left-to-right, kept in the note
const DIRS = [[null, "Auto, from its words", "dirauto"], ["rtl", "Right to left", "dirrtl"], ["ltr", "Left to right", "dirltr"]];
const dirNow = () => ({ rtl: "dirrtl", ltr: "dirltr" })[directionAt(ed())] ?? "dirauto";
const dirItems = () => { const now = directionAt(ed()); return DIRS.map(([d, l, i]) => ({ label: l, icon: i, hint: d === "rtl" ? key("Ctrl+Shift+X") : "", checked: (d ?? "auto") === now, run: go((c) => c.setTextDirection(d)) })); };
const dirMenu = (e) => pick(e, dirItems());
const inList = () => ed()?.isActive("listItem") || ed()?.isActive("taskItem");
const indent = (more) => { const t = ed()?.isActive("taskItem") ? "taskItem" : "listItem"; go((c) => (more ? c.sinkListItem(t) : c.liftListItem(t)))(); };
// [icon, name, keys, run, mark, attrs] for a button; { menu } for a list (label: its text shown, when it has one)
// A computer's formatting bar: one row with every tool that fits, most used first. What doesn't fit goes under +
// (fitted, below, from the bar's width); Undo and Redo always stay at its end.
// A tool: [icon, name, shortcut, run, active mark, mark attrs, off when] — or a list: { menu, items, name, text | icon }.
const btn = (icon, name, k, run, mark, attrs, offIf) => [icon, name, k, run, mark, attrs, offIf];
const TOOL_LIST = doc ? [
  { g: 0, w: 104, t: { menu: styleMenu, items: styleItems, name: "Text style", text: styleNow, wide: true } },
  { g: 1, t: btn("bold", "Bold", "Ctrl+B", go((c) => c.toggleBold()), "bold") },
  { g: 1, t: btn("italic", "Italic", "Ctrl+I", go((c) => c.toggleItalic()), "italic") },
  { g: 1, t: btn("underline", "Underline", "Ctrl+U", go((c) => c.toggleUnderline()), "underline") },
  { g: 1, t: btn("strike", "Strikethrough", "Ctrl+Shift+S", go((c) => c.toggleStrike()), "strike") },
  { g: 2, t: { menu: colorMenu, items: colorItems, name: "Text colour", icon: "textcolor", bar: colorNow } },
  { g: 2, t: { menu: markMenu, items: markItems, name: "Highlight", icon: "highlight", bar: () => ed()?.getAttributes("highlight").color ?? null } },
  { g: 3, t: btn("list", "Bulleted list", "Ctrl+Shift+8", go((c) => c.toggleBulletList()), "bulletList") },
  { g: 3, t: btn("listnum", "Numbered list", "Ctrl+Shift+7", go((c) => c.toggleOrderedList()), "orderedList") },
  { g: 3, t: btn("checklist", "Checklist", "Ctrl+Shift+9", go((c) => c.toggleTaskList()), "taskList") },
  { g: 4, t: btn("link", "Link", "", changeLink, "link") },
  ...(props.pictures ? [{ g: 4, t: btn("image", "Add a picture", "", () => picker.value.click()) }] : []),
  { g: 4, t: { menu: tableMenu, items: tableItems, name: "Table", icon: "table", on: inTable } },
  { g: 5, t: { menu: alignMenu, items: alignItems, name: "Alignment", icon: alignNow } },
  { g: 5, t: { menu: dirMenu, items: dirItems, name: "Text direction", icon: dirNow } },
  { g: 5, t: btn("quote", "Quote", "Ctrl+Shift+B", go((c) => c.toggleBlockquote()), "blockquote") },
  { g: 5, t: btn("code", "Code", "Ctrl+E", go((c) => c.toggleCode()), "code") },
  { g: 5, t: btn("codeblock", "Code block", "", go((c) => c.toggleCodeBlock()), "codeBlock") },
  { g: 5, t: btn("hr", "Line across", "", go((c) => c.setHorizontalRule())) },
  { g: 6, w: 76, t: { menu: fontMenu, items: fontItems, name: "Font", text: fontNow } },
  { g: 6, w: 60, t: { menu: sizeMenu, items: sizeItems, name: "Size", text: sizeNow } },
  { g: 7, t: btn("sub", "Subscript", "Ctrl+Shift+,", go((c) => c.toggleSubscript()), "subscript") },
  { g: 7, t: btn("sup", "Superscript", "Ctrl+Shift+.", go((c) => c.toggleSuperscript()), "superscript") },
  { g: 7, t: btn("outdent", "Less indent", "Shift+Tab", () => indent(false), null, null, () => !inList()) },
  { g: 7, t: btn("indent", "More indent", "Tab", () => indent(true), null, null, () => !inList()) },
  { g: 7, t: btn("unformat", "Clear formatting", "", go((c) => c.unsetAllMarks().clearNodes())) },
] : [];
const ALWAYS = doc ? [btn("undo", "Undo", "Ctrl+Z", go((c) => c.undo())), btn("redo", "Redo", "Ctrl+Shift+Z", go((c) => c.redo()))] : [];
const toolsEl = ref(null), toolsW = ref(0);
let toolsRo = null;
watch(toolsEl, (el) => { toolsRo?.disconnect(); if (!el) return; toolsRo = new ResizeObserver(([x]) => (toolsW.value = x.contentRect.width)); toolsRo.observe(el); });
onBeforeUnmount(() => toolsRo?.disconnect());
// (R) How many fit, measured on the bar itself, not guessed: as many tools as fit in one row, most used first, then
// + for the rest and Undo, Redo at the end. A first guess from the widths, then the real row is checked: one tool
// fewer while it wraps or overflows, one more while the space before Undo has room for it. No gap is left.
const guess = (room) => {
  if (!room) return TOOL_LIST.length;
  const end = 32 * ALWAYS.length + 9;
  let used = 0;
  for (let i = 0; i < TOOL_LIST.length; i++) {
    const w = (TOOL_LIST[i].w ?? 32) + (i && TOOL_LIST[i].g !== TOOL_LIST[i - 1].g ? 9 : 0);
    const more = i < TOOL_LIST.length - 1 ? 32 + 9 : 0;
    if (used + w + more + end > room) return i;
    used += w;
  }
  return TOOL_LIST.length;
};
const fitted = ref(TOOL_LIST.length);
// (R8 P-2) a phone held sideways (or a tablet) has room for more than the phone's eight: its bar fills like a
// computer's, at the phone's 44px, with + for the rest and Undo at the end
const phoneWide = computed(() => phone.value && toolsW.value > 8 * 44 + 72);
const narrowPhone = computed(() => phone.value && !phoneWide.value);
// a wide list (Text style, Font) that doesn't fit is passed over for the next tools that do, so no space is left empty
const skipped = ref([]);
let fitting = 0;
async function refit() {
  const run = ++fitting;
  fitted.value = guess(toolsW.value); skipped.value = [];
  for (let k = 0; k < 60; k++) {
    await nextTick();
    const el = toolsEl.value;
    if (run !== fitting || !el || narrowPhone.value || !el.getClientRects().length) return;
    const groups = [...el.children].filter((c) => c.classList.contains("nb-tgroup"));
    if (groups.length < 2) return;
    const top = groups[0].offsetTop, endG = groups.at(-1), before = groups.at(-2);
    const rtl = getComputedStyle(el).direction === "rtl";
    const a = before.getBoundingClientRect(), b = endG.getBoundingClientRect();
    const over = groups.some((g) => g.offsetTop > top + 2) || el.scrollWidth > el.clientWidth + 1 || (rtl ? b.right > a.left + 0.5 : b.left < a.right - 0.5);
    if (over) { if (fitted.value > 0) { fitted.value--; if (skipped.value.at(-1) === fitted.value) skipped.value = skipped.value.slice(0, -1); continue; } return; }
    const next = TOOL_LIST[fitted.value];
    if (!next) return;
    const slot = el.querySelector(".nb-tool.ib")?.getBoundingClientRect().width || 32;
    const gap = rtl ? a.left - b.right : b.left - a.right;
    // the next tool, a divider if it starts a group, less the + when it is the last one (the + then goes)
    const last = fitted.value + 1 === TOOL_LIST.length && !skipped.value.length;
    const need = (next.w ?? slot) + (next.g !== TOOL_LIST[fitted.value - 1]?.g ? 9 : 0) - (last ? slot + 9 : 0);
    if (gap >= need + 1) { fitted.value++; continue; }
    if (next.w && gap >= slot + 10 && fitted.value + 1 < TOOL_LIST.length) { skipped.value = [...skipped.value, fitted.value]; fitted.value++; continue; }
    return;
  }
}
watch([toolsW, () => phone.value, () => props.viewing, () => toolsShown.value], () => refit());
const TOOLS = computed(() => {
  const shown = TOOL_LIST.slice(0, fitted.value).filter((_, i) => !skipped.value.includes(i)), out = [];
  for (const x of shown) (out.length && out[out.length - 1].g === x.g ? out[out.length - 1].items : out[out.push({ g: x.g, items: [] }) - 1].items).push(x.t);
  return out.map((x) => x.items);
});
const hidden = computed(() => [...skipped.value.map((i) => TOOL_LIST[i]), ...TOOL_LIST.slice(fitted.value)].map((x) => x.t));
// + : the tools there's no room for, as a menu (the lists as their own submenus)
const moreMenu = (e) => pick(e, hidden.value.map((t) => (t.menu ? { label: t.name, icon: typeof t.icon === "function" ? t.icon() : t.icon ?? "font", items: t.items() }
  : { label: t[1], icon: t[0], hint: t[2] ? key(t[2]) : undefined, checked: t[4] ? !!editor.value?.isActive(t[4], t[5]) : undefined, run: t[3] })));
// The phone's bar: the eight things used most, in reach of the thumb. Aa holds the text's look (style, alignment, font,
// size, colour, highlight and the rest); + holds what goes into the note (lists, table, quote, code, line, link, picture).
const lookMenu = (e) => pick(e, groups(
  [null, [
    { label: "Style", seg: [["Text", (c) => c.setParagraph(), () => styleNow() === "Text"], ...[1, 2, 3].map((l) => [`H${l}`, (c) => c.toggleHeading({ level: l }), () => styleNow() === `Heading ${l}`])].map(([label, fn, on]) => ({ label, on: on(), run: go(fn) })) },
    { label: "Align", seg: ALIGNS.map(([a, l]) => ({ label: { left: "Left", center: "Centre", right: "Right", justify: "Full" }[a], on: alignSet() === a, run: go((c) => c.setTextAlign(a)) })) },
  ]],
  ["Text", [
    { label: `Font: ${fontNow()}`, icon: "typeface", items: Object.entries(FONTS).map(([n, v]) => ({ label: n, icon: fontNow() === n ? "check" : "blank", run: go((c) => (v ? c.setFontFamily(v) : c.unsetFontFamily())) })) },
    { label: `Size: ${sizeNow() === "Size" ? "Default" : sizeNow()}`, icon: "textsize", items: [{ label: "Default size", icon: sizeNow() === "Size" ? "check" : "blank", run: go((c) => c.unsetFontSize()) }, ...SIZES.map((z) => ({ label: z.replace("px", ""), icon: ed()?.getAttributes("textStyle").fontSize === z ? "check" : "blank", run: go((c) => c.setFontSize(z)) }))] },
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
    { label: "Table", icon: "table", items: inTable() ? tableItems() : [2, 3, 4].map((n) => ({ label: `${n} columns`, icon: "table", run: go((c) => c.insertTable({ rows: 3, cols: n, withHeaderRow: true })) })) },
    { label: "Line across", icon: "hr", run: go((c) => c.setHorizontalRule()) },
    { label: "Link…", icon: "link", run: changeLink },
    props.pictures && { label: "Picture…", icon: "image", run: () => picker.value.click() },
    // (audit P-M6) a phone: a photo straight from the camera
    props.pictures && phone.value && { label: "Take a photo", icon: "camera", run: () => camera.value?.click() },
  ]],
));
const PHONE_TOOLS = doc ? [[
  { menu: lookMenu, name: "Text look: style, font, size, colour", icon: "typeface" },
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
// where: "start" (a new note's body), or "end" (a journal note: you open it to write at its end)
// (audit F-1) the editor's own focus waits a frame; the next key (typed right after Enter in the title) would still go to
// the title. The selection is set now and the note takes the keys now; the editor's own focus then only confirms it
function focus(where = "start") { const ed = editor.value; if (!ed) return false; ed.commands.focus(where === "end" ? "end" : "start", { scrollIntoView: where === "end" }); if (!ed.view.hasFocus()) ed.view.focus(); return ed.view.hasFocus(); }
// the find bar's handles (NotesApp's FindBar): find as you type, step, replace one or all (not while only viewing)
const find = (q, o) => editor.value?.commands.setFind(q, o);
const findStep = (d) => editor.value?.commands.findStep(d);
const replaceOne = (t) => { if (!props.readonly && !props.viewing) { editor.value?.commands.replaceCurrent(t); editor.value?.commands.findStep(0); } };
const replaceEvery = (t) => (!props.readonly && !props.viewing ? editor.value?.commands.replaceAll(t) : null);
// (R) right-click in the note: what the menu's text part offers here. Formatting only for a selection, while editing.
function textItems() {
  const ed = editor.value; if (!ed || props.readonly || props.viewing || ed.state.selection.empty) return [];
  const it = (icon, label, keys, run, mark) => ({ label, icon, hint: keys ? key(keys) : undefined, checked: mark ? ed.isActive(mark) : undefined, run });
  return [{ label: "Format", icon: "typeface", items: [
    it("bold", "Bold", "Ctrl+B", go((c) => c.toggleBold()), "bold"),
    it("italic", "Italic", "Ctrl+I", go((c) => c.toggleItalic()), "italic"),
    ...(doc ? [it("underline", "Underline", "Ctrl+U", go((c) => c.toggleUnderline()), "underline")] : []),
    it("strike", "Strikethrough", "Ctrl+Shift+S", go((c) => c.toggleStrike()), "strike"),
    ...(doc ? [it("highlight", "Highlight", "", go((c) => c.toggleHighlight({ color: "#ffe36b" })), "highlight")] : []),
    it("code", "Code", "", go((c) => c.toggleCode()), "code"),
    it("link", "Link…", "", changeLink, "link"),
    "-",
    it("unformat", "Clear formatting", "", go((c) => c.unsetAllMarks())),
  ] }];
}
// paste what the browser lets a page read: a rich note takes the formatting (the note's own rules keep only what it can hold)
async function pasteHere(plain = false) {
  const ed = editor.value; if (!ed || props.readonly || props.viewing) return false;
  try {
    if (!plain && navigator.clipboard.read) {
      for (const item of await navigator.clipboard.read()) if (item.types.includes("text/html")) { const html = await (await item.getType("text/html")).text(); ed.chain().focus().insertContent(html).run(); return true; }
    }
    // (audit E-5) plain text goes in as text (one paragraph per line), never through HTML: "Tom & Jerry <3" came out as
    // "Tom &amp; Jerry &lt;3"
    const t = await navigator.clipboard.readText();
    if (t) { const lines = t.replace(/\r\n?/g, "\n").split("\n"); ed.chain().focus().insertContent(lines.length === 1 ? { type: "text", text: t } : lines.map((l) => ({ type: "paragraph", content: l ? [{ type: "text", text: l }] : [] }))).run(); }
    return true;
  } catch { return false; }
}
const selectAll = () => editor.value?.chain().focus().selectAll().run();
const history = (redo) => (redo ? editor.value?.commands.redo() : editor.value?.commands.undo());
const focusKeep = () => editor.value?.commands.focus();
// text typed before the editor was there, put in at the cursor as typing would (NotesApp's toBody)
function write(text) { const c = editor.value?.chain(); text.split("\n").forEach((t, i) => { if (i) c?.splitBlock(); if (t) c?.insertContent({ type: "text", text: t }); }); c?.run(); }
defineExpose({ spellItemsAt, focus, write: touching(write), find, findStep, replaceOne: touching(replaceOne), replaceEvery: touching(replaceEvery), findInfo, textItems, pasteHere: touching(pasteHere), selectAll, focusKeep, history: touching(history), touch });
</script>

<template>
  <div class="nb-edit" @keydown.capture="touch" @beforeinput.capture="touch" @paste.capture="touch" @cut.capture="touch" @drop.capture="touch" @pointerdown.capture="touch">
    <div v-if="!readonly" v-show="toolsShown && (!viewing || !phone)" ref="toolsEl" class="nb-tools" :class="{ off: viewing && !phone, docked: phone, up: phone && toolsShown && !viewing, wide: phoneWide }" role="toolbar" aria-label="Formatting">
      <div v-for="(group, i) in (narrowPhone ? PHONE_TOOLS : [...TOOLS, ...(hidden.length ? [[{ menu: moreMenu, name: `More tools (${hidden.length})`, icon: 'plus' }]] : []), ALWAYS])" :key="i" class="nb-tgroup" :class="{ end: !narrowPhone && i === TOOLS.length + (hidden.length ? 1 : 0) }">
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
      <input ref="camera" type="file" accept="image/*" capture="environment" hidden @change="picked" />
      <Teleport to="body">
        <div v-if="slash && slash.items.length" class="nb-slash glass-pop" role="listbox" aria-label="Add" :style="{ top: slash.top != null ? slash.top + 'px' : null, bottom: slash.bottom != null ? slash.bottom + 'px' : null, left: slash.left + 'px', maxHeight: slash.max ? slash.max + 'px' : null }" @mousedown.prevent>
          <button v-for="(x, i) in slash.items" :key="x.k" type="button" role="option" class="nb-slash-i" :class="{ on: i === slash.at }" :aria-selected="i === slash.at" @pointermove="slash.at = i" @click="slash.pick(x)"><Icon :name="x.icon" :size="17" />{{ x.label }}</button>
        </div>
        <div v-if="linkPick && linkPick.items.length" class="nb-slash nb-linkpick glass-pop" role="listbox" aria-label="Link to a note" :style="{ top: linkPick.top != null ? linkPick.top + 'px' : null, bottom: linkPick.bottom != null ? linkPick.bottom + 'px' : null, left: linkPick.left + 'px', maxHeight: linkPick.max ? linkPick.max + 'px' : null }" @mousedown.prevent>
          <p class="nb-slash-h">Link to a note</p>
          <button v-for="(x, i) in linkPick.items" :key="x.k" type="button" role="option" class="nb-slash-i" :class="{ on: i === linkPick.at, new: x.make }" :aria-selected="i === linkPick.at" @pointermove="linkPick.at = i" @click="linkPick.pick(x)"><Icon :name="x.icon" :size="17" /><span class="nb-lp-t" dir="auto">{{ x.label }}</span><small v-if="x.sub" class="nb-lp-f" dir="auto">{{ x.sub }}</small></button>
        </div>
        <!-- (R) a word with the red line, tapped: its corrections, then Add to your words and Ignore -->
        <Transition name="nb-spellpop">
          <div v-if="spellPop" class="nb-spellpop glass-pop" role="menu" :aria-label="`Spelling of ${spellPop.word}`" :style="{ left: spellPop.left + 'px', top: spellPop.top != null ? spellPop.top + 'px' : null, bottom: spellPop.bottom != null ? spellPop.bottom + 'px' : null }" @mousedown.prevent>
            <div class="nb-spell-list">
              <span v-if="spellPop.list === null" class="nb-spell-note">Looking…</span>
              <span v-else-if="!spellPop.list.length" class="nb-spell-note">No suggestions</span>
              <button v-for="x in spellPop.list ?? []" :key="x" type="button" role="menuitem" class="nb-spell-s" dir="auto" @click="spellUse(x)">{{ x }}</button>
            </div>
            <div class="nb-spell-acts">
              <button type="button" role="menuitem" class="nb-spell-a" @click="spellAdd"><Icon name="plus" :size="15" />Add word</button>
              <button type="button" role="menuitem" class="nb-spell-a" @click="spellIgnore">Ignore</button>
            </div>
          </div>
        </Transition>
      </Teleport>
    </div>
    <EditorContent :editor="editor" class="nb-doc" @mousedown="belowEnd" @pointerdown.capture="snapItems" @keydown.capture.space="snapItems" />
  </div>
</template>
