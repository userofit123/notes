// The Notes app's text: which formatting a note has, and its way to Markdown and back. A Markdown note is kept as
// Markdown (shown with formatting() in its preview). A rich note is a full document, kept as HTML (documentFormatting():
// fonts, sizes, colours, highlight, underline, alignment, tables…); one written before that is Markdown, read as such
// and kept as HTML from its next change. The editor (components/notes/NoteEditor.vue) and the tests use these same
// lists, so what is saved is what is shown. Only what is listed here ever reaches the page: anything else in a note's
// HTML is read into these pieces or dropped.
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import { Table, TableKit, TableCell, TableHeader } from "@tiptap/extension-table";
import Paragraph from "@tiptap/extension-paragraph";
import Heading from "@tiptap/extension-heading";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import Underline from "@tiptap/extension-underline";
import { TextStyle, Color, FontFamily, FontSize } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { generateHTML, generateJSON, getSchema, elementFromString } from "@tiptap/core";
import { DOMParser as Reader } from "@tiptap/pm/model";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { createLowlight, common } from "lowlight";
import { safeLink, safePicture } from "./notebook.js";

const Picture = Image.extend({
  // an address that could run something never becomes a picture's address, whatever way it came in
  addAttributes() {
    const own = this.parent?.() ?? {};
    return { ...own, src: { ...own.src, default: null, parseHTML: (el) => safePicture(el.getAttribute("src")), renderHTML: (a) => ({ src: safePicture(a.src) }) } };
  },
});

// A web address typed as plain text stays one: the escapes put before _ and ~ would become part of it when read back.
const keepAddresses = (md) => md.replace(/https?:\/\/[^\s<>()[\]]+/g, (u) => u.replace(/\\([_~*])/g, "$1"));
// Words that happen to look like Markdown at the start of a line ("# 5", "- 3", "1. May") stay words.
const keepStarts = (md) => md.replace(/^( {0,3})([-+#=])(?=[\s\-+#=]|$)/gm, "$1\\$2").replace(/^( {0,3}\d{1,9})([.)])(?=\s|$)/gm, "$1\\$2");
const Lines = Paragraph.extend({
  // a picture alone on its line comes without its paragraph, where the editor couldn't put it
  parseMarkdown(...a) {
    const got = this.parent(...a);
    return Array.isArray(got) && got.some((n) => n.type === "image") ? { type: "paragraph", content: got } : got;
  },
  renderMarkdown(...a) { return keepStarts(keepAddresses(this.parent(...a))); },
});
const Titles = Heading.extend({ renderMarkdown(...a) { return keepAddresses(this.parent(...a)); } });

// Tables and checklists are looked for at every paragraph, each time through all the text that follows: a long note of
// short lines took minutes. Only the lines that can belong to one are handed over; what is found stays the same.
const cheap = (own, near) => ({ ...own, start: (src) => { const s = near(src); return s ? own.start(s) : -1; }, tokenize: (src, ...a) => { const s = near(src); return s ? own.tokenize(s, ...a) : undefined; } });
const Tables = Table.extend({ markdownTokenizer: cheap(Table.config.markdownTokenizer, (src) => {
  const a = src.indexOf("\n"), b = src.indexOf("\n", a + 1), under = a < 0 ? "" : src.slice(a + 1, b < 0 ? src.length : b);
  if (!under.includes("|") || !/^[ \t|:]*-[ \t|:-]*$/.test(under)) return null;
  const end = src.indexOf("\n\n"); return end < 0 ? src : src.slice(0, end + 2);
}) });
const Tasks = TaskList.extend({ markdownTokenizer: cheap(TaskList.config.markdownTokenizer, (src) => {
  const first = /^\s*[-+*]\s+\[[ xX]\]\s/.exec(src)?.[0].length; if (!first) return null;
  const end = /\n[ \t]*\n(?=\S)/g; end.lastIndex = first - 1; // (a blank line, then one that isn't indented: the list is over)
  return end.test(src) ? src.slice(0, end.lastIndex) : src;
}) });

// A cell's width was looked up by going through its whole table, again for each cell: a table says once whether it has any
const wide = new WeakMap(), hasWidths = (table) => { if (!wide.has(table)) wide.set(table, !!table.querySelector("colgroup > col[width]")); return wide.get(table); };
const quickWidth = (cell) => cell.extend({ addAttributes() { const own = this.parent(), { parseHTML } = own.colwidth; return { ...own, colwidth: { ...own.colwidth, parseHTML: (el) => { const t = el.closest("table"); return el.hasAttribute("colwidth") || (t && hasWidths(t)) ? parseHTML(el) : null; } } }; } });
// Where a mark of ours begins (<u>, ==) was looked for through all the text that follows, at every few words: what counts
// is only whether it's in the words read next, which end at the next sign that may begin something. Longer words are read
// in parts of at most a thousand letters, parted at a space
const WORDS_END = /[\\<![`*~_]/, WORDS = 1000, MOST = 20_000;
const nearby = (mark) => { const own = mark.config.markdownTokenizer; return mark.extend({ markdownTokenizer: { ...own, start: (src) => {
  const on = /^[`~]{0,1000}/.exec(src)[0].length, near = src.slice(on, on + WORDS), end = near.search(WORDS_END), at = own.start(src.slice(0, on + (end < 0 ? WORDS : end) + 9));
  return at >= 0 || end >= 0 || src.length <= on + WORDS ? at : on + Math.max(near.search(/\s\S*$/), 0) || on + WORDS;
}, tokenize: (src, ...a) => own.tokenize(src.slice(0, MOST), ...a) } }); };
// HTML in a Markdown text comes tag by tag, and each was read with all the editor's rules made anew for it: made once
const schemas = new WeakMap(), readTag = /** @type {any} */ (MarkdownManager.prototype).parseHTMLToken;
/** @type {any} */ (MarkdownManager.prototype).parseHTMLToken = /** @this {any} */ function (token) {
  const html = token.text || token.raw || "";
  if (!html.trim() || html.startsWith("<!--") || typeof window === "undefined" || this.isUnrecognizedHtml(html)) return readTag.call(this, token);
  if (!schemas.has(this)) schemas.set(this, Reader.fromSchema(getSchema(this.baseExtensions)));
  const { content = [] } = schemas.get(this).parse(elementFromString(html)).toJSON(), inline = token.block ? content : this.toInlineContent(content);
  return token.block || inline.length ? inline : null;
};

// (R) Code blocks with colours (lowlight, the languages most used): the language is kept with the block ("```js");
// without one, it's guessed from the code. The editor gives each block a language list and Copy (CodeBlockView.vue).
export const lowlight = createLowlight(common);
// (R, Round B) a diagram (Mermaid) and a formula (LaTeX) are drawn, not coloured: their words stay plain (lib/drawn.js)
lowlight.registerAlias({ plaintext: ["mermaid", "math", "latex"] });
export const CodeBlock = CodeBlockLowlight.configure({ lowlight, defaultLanguage: null, HTMLAttributes: { spellcheck: "false" } });
export const LANGUAGES = { "": "Auto", plaintext: "Plain text", bash: "Shell", javascript: "JavaScript", typescript: "TypeScript", json: "JSON", python: "Python", xml: "HTML / XML", css: "CSS", scss: "SCSS",
  sql: "SQL", yaml: "YAML", markdown: "Markdown", java: "Java", kotlin: "Kotlin", c: "C", cpp: "C++", csharp: "C#", go: "Go", rust: "Rust", php: "PHP", ruby: "Ruby", swift: "Swift", ini: "INI / TOML", diff: "Diff", makefile: "Makefile", lua: "Lua", perl: "Perl", r: "R", graphql: "GraphQL", shell: "Shell session", mermaid: "Diagram (Mermaid)", math: "Formula (LaTeX)" };

// Every mark that nothing closes ("*_a*_a…", "`a", "[a](") is looked for to the end of its paragraph, again for each one: a
// long text of them took minutes, whatever the mark. All those fruitless looks together get so many letters a text; once
// they're used up, a mark's end is looked for only nearby. No text anyone writes comes near it, so all others read the same.
const LOOKS = 3_000_000, NEAR = 300, MARKED = { emStrong: /^[*_]/, del: /^~/, codespan: /^`/, link: /^!?\[/, reflink: /^!?\[/, tag: /^</, autolink: /^</ };
const Tokenizer = new MarkdownManager({ extensions: [] }).instance.Tokenizer;
const reading = () => {
  const t = new Tokenizer(), used = new WeakMap(); // (by the reading it's for: an editor reads many texts)
  for (const [rule, opens] of Object.entries(MARKED)) {
    const own = t[rule];
    t[rule] = function (src, masked, ...more) {
      if (!opens.test(src)) return own.call(this, src, masked, ...more);
      const so = used.get(this.lexer) ?? 0;
      if (so > LOOKS && src.length > NEAR) { if (typeof masked === "string") masked = masked.slice(masked.length - src.length).slice(0, NEAR); src = src.slice(0, NEAR); }
      const got = own.call(this, src, masked, ...more);
      used.set(this.lexer, so + (got ? got.raw.length : src.length));
      return got;
    };
  }
  // (and plain words: each time it's looked whether they begin an e-mail address, which is never this long)
  const words = t.inlineText;
  t.inlineText = function (src) { return words.call(this, /^[\w.!#$%&'*+/=?`{|}~-]{300}/.test(src) && !src.slice(0, NEAR).includes("@") ? src.slice(0, NEAR) : src); };
  const { url, table } = t;
  t.url = function (src) { return /^(?!www\.)[\w.+-]{300}/i.test(src) ? undefined : url.call(this, src); };
  // (a table has "|" or ":" in its second line: looked at first, not after all its rows)
  t.table = function (src) { return /^[^\n]*\n[^\n]*[|:]/.test(src) ? table.call(this, src) : undefined; };
  return { gfm: true, tokenizer: t };
};

export const formatting = ({ picture = Picture, codeBlock = CodeBlock } = {}) => [
  codeBlock,
  StarterKit.configure({
    codeBlock: false, // the one above, with colours
    underline: false, // Markdown has no underline: it would be lost on saving
    paragraph: false, heading: false, // the two below
    link: { openOnClick: false, autolink: true, defaultProtocol: "https", isAllowedUri: (href) => !!safeLink(href), HTMLAttributes: { target: "_blank", rel: "noopener noreferrer nofollow" } },
  }),
  picture.configure({ inline: true, allowBase64: false }),
  Lines,
  Titles,
  Tables.configure({ resizable: false }),
  TableKit.configure({ table: false, tableCell: false, tableHeader: false }),
  quickWidth(TableCell), quickWidth(TableHeader),
  Tasks,
  TaskItem.configure({ nested: true }),
  Markdown.configure({ markedOptions: reading() }),
];
export { Picture };

// The fonts and sizes a rich note offers (the toolbar's lists). A font is a stack, so it shows on every device.
export const FONTS = { Default: null, Sans: "Inter Variable, system-ui, sans-serif", Serif: "Georgia, 'Times New Roman', serif", Mono: "ui-monospace, 'Cascadia Code', Menlo, monospace", Rounded: "ui-rounded, 'Nunito', system-ui, sans-serif", Handwriting: "'Segoe Print', 'Bradley Hand', cursive" };
export const SIZES = ["12px", "14px", "16px", "18px", "20px", "24px", "30px", "36px"];
// Colours for text and highlight, as names a person knows, readable on light and dark
export const COLORS = { Red: "#e5484d", Orange: "#f76b15", Yellow: "#d6a100", Green: "#30a46c", Teal: "#12a594", Blue: "#0090ff", Purple: "#8e4ec6", Pink: "#d6409f", Grey: "#8b8d98" };
export const MARKS = { Yellow: "#ffe36b", Green: "#a6eec3", Blue: "#a8d8ff", Pink: "#ffc2e0", Orange: "#ffcf9e", Purple: "#dcc6ff" };

// A rich note, as a full document.
export const documentFormatting = ({ picture = Picture, codeBlock = CodeBlock } = {}) => [
  ...formatting({ picture, codeBlock }),
  nearby(Underline),
  TextStyle, Color, FontFamily, FontSize,
  nearby(Highlight).configure({ multicolor: true }),
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  // (D-8) Ctrl+, is Settings and Ctrl+. is the app's: sub- and superscript take Ctrl+Shift+, and Ctrl+Shift+.
  Subscript.extend({ addKeyboardShortcuts() { return { "Mod-Shift-,": () => this.editor.commands.toggleSubscript() }; } }),
  Superscript.extend({ addKeyboardShortcuts() { return { "Mod-Shift-.": () => this.editor.commands.toggleSuperscript() }; } }),
];

// Is this text HTML (a rich note written as a document), or Markdown (a Markdown note, or a rich note from before)?
export const isHtml = (s) => /^\s*<(p|h[1-6]|ul|ol|blockquote|pre|table|hr|div|img)\b/i.test(String(s ?? ""));
// A rich note's HTML, as Markdown (Copy as Markdown, switching it to a Markdown note): what Markdown can't say
// (colours, fonts, underline, alignment) goes.
export function htmlToMarkdown(html) {
  if (!isHtml(html)) return String(html ?? "");
  const ext = documentFormatting();
  const m = new MarkdownManager({ extensions: ext, markedOptions: reading() });
  let md = m.serialize(generateJSON(html, ext)).trimEnd();
  while (md.endsWith("&nbsp;")) md = md.slice(0, -6).trimEnd();
  return md;
}
// Markdown that would take minutes to read, or more room than there is: quotes and lists more than 50 deep, and hundreds
// of marks in one paragraph that nothing closes ("**a **a **a…"), or of list items in a row with nothing in them. Those
// marks are words. Any other text stays the very same.
const DEEP = 50, MANY = 200, BARE = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]*$/;
export function tame(md) {
  const text = String(md ?? "");
  if (text.length < 400) return text;
  let fence = null, block = [], bare = 0; // (bare: how many empty items in a row)
  const out = [], done = () => { if (block.length) out.push(calm(block.join("\n"))); block = []; };
  for (const line of text.split("\n")) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) { out.push(line); if (f && f[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length).trim()) fence = null; continue; }
    if (f) { done(); out.push(line); fence = f; continue; }
    if (!line.trim()) { done(); out.push(line); continue; }
    bare = BARE.test(line) ? bare + 1 : 0;
    block.push(bare > MANY ? line.replace(/[-+*.)][ \t]*$/, "\\$&") : shallow(line));
  }
  done();
  return out.join("\n");
}
function shallow(line) {
  if (line.length < DEEP || /^[ \t]*([-*_])(?:[ \t]*\1)+[ \t]*$/.test(line)) return line;
  const mark = /[ \t]*(?:>|[-+*](?=[ \t])|\d{1,9}[.)](?=[ \t]))/y;
  for (let n = 0; mark.test(line); n++) if (n === DEEP) return line.slice(0, mark.lastIndex - 1) + "\\" + line.slice(mark.lastIndex - 1);
  return line;
}
function calm(text) {
  if (text.length < 400) return text;
  const open = new Map(), put = new Set(), inner = [], runs = [], shouts = [], at = (k) => open.get(k) ?? open.set(k, []).get(k);
  for (const m of text.matchAll(/\\[^]|<\/?[a-z][\w-]*(?:\s[^<>]*)?>|\]\(|\*+|_+|~+|[<>[\])!]/gi)) {
    const t = m[0], i = m.index;
    if (t[0] === "\\") continue;
    if (t.length > 2 && t[0] === "<") { const name = /[a-z][\w-]*/i.exec(t)[0].toLowerCase(); if (t[1] === "/") at(name).pop(); else if (!/^(br|hr|img|input|wbr)$/.test(name)) at(name).push([i, 1]); continue; }
    if (t[0] === "_" && /[\p{L}\p{N}]_*$/u.test(text.slice(Math.max(0, i - 1), i)) && /^[\p{L}\p{N}]/u.test(text.slice(i + t.length, i + t.length + 2))) { inner.push([i, t.length]); continue; } // (inside a word it's never a mark)
    if (t === "!") { shouts.push([i, 1]); continue; }
    if ("*_~".includes(t[0])) runs.push([i, t.length]);
    if (t === ">") at("<").pop(); else if (t === ")") at("](").pop(); else if (t[0] === "]") { at("[").pop(); if (t[1]) at(t).push([i, 1]); } else if (t === "<" || t === "[") at(t).push([i, 1]);
    else { const before = /\S/.test(text[i - 1] ?? " "), after = /\S/.test(text[i + t.length] ?? " "); if (before && text[i - 1] !== t[0] && at(t).length) at(t).pop(); else if (after) at(t).push([i, t.length]); }
  }
  // (too many of one mark left open: all of that mark in this paragraph are words; "!" reads the same either way)
  const over = new Set([...open].filter(([k, l]) => l.length > MANY && "*_~".includes(k[0])).map(([k]) => k[0]));
  for (const l of [...open.values(), inner, runs.filter(([i]) => over.has(text[i])), shouts.length > 10 * MANY ? shouts : []]) if (l.length > MANY || l[0] && over.has(text[l[0][0]])) for (const [i, n] of l) { for (let k = 0; k < n; k++) put.add(i + k); if (text[i] === "[" && text[i - 1] === "!") put.add(i - 1); }
  // (and thousands of pieces of code in one paragraph: each has the whole paragraph gone through again)
  const ticks = [...text.matchAll(/(?<!\\)`/g)]; if (ticks.length > 50 * MANY) for (const m of ticks) put.add(m.index);
  return put.size ? Array.from({ length: text.length }, (_, i) => (!put.has(i) ? text[i] : text[i] === "~" ? "\\~" : `&#${text.charCodeAt(i)};`)).join("") : text;
}
// Markdown as a rich note's HTML (a Markdown note switched to rich, a Markdown file added as a rich note).
export function markdownToHtml(md) {
  if (isHtml(md)) return md;
  const ext = documentFormatting();
  const m = new MarkdownManager({ extensions: ext, markedOptions: reading() });
  return generateHTML(m.parse(tame(md)), ext);
}
// Some HTML (a file, a page) as a rich note's: only what a rich note has stays.
export function cleanHtml(html) {
  const ext = documentFormatting();
  return generateHTML(generateJSON(noHandlers(String(html ?? "")), ext), ext);
}
// Event-handler attributes (onerror=, onclick=…) renamed before any HTML is parsed: none of it is ever looked at as
// code, not even in a page that's never shown (the browser checks each one against the app's security policy as it
// parses; functionality audit S-18). They never survived cleaning anyway.
// (tag by tag, each letter looked at once: a search across the whole text took minutes on some)
export const noHandlers = (html) => String(html).replace(/<[a-z][^>]*/gi, (tag) => tag.replace(/([\s/"'])on(?=[a-z]+\s*=)/gi, "$1data-was-on"));

// A text read as rich and written back, to see what would be lost on the way (lib/notebook.js losesWords).
export function throughRich(md) {
  const m = new MarkdownManager({ extensions: formatting(), markedOptions: reading() });
  return m.serialize(m.parse(tame(md)));
}
