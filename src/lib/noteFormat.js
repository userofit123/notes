// The Notes app's text: which formatting a note has, and its way to Markdown and back. A Markdown note is kept as
// Markdown (shown with formatting() in its preview). A rich note is a full document, kept as HTML (documentFormatting():
// fonts, sizes, colours, highlight, underline, alignment, tables…); one written before that is Markdown, read as such
// and kept as HTML from its next change. The editor (components/notes/NoteEditor.vue) and the tests use these same
// lists, so what is saved is what is shown. Only what is listed here ever reaches the page: anything else in a note's
// HTML is read into these pieces or dropped.
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import Paragraph from "@tiptap/extension-paragraph";
import Heading from "@tiptap/extension-heading";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import Underline from "@tiptap/extension-underline";
import { TextStyle, Color, FontFamily, FontSize } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { generateHTML, generateJSON } from "@tiptap/core";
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

// (R) Code blocks with colours (lowlight, the languages most used): the language is kept with the block ("```js");
// without one, it's guessed from the code. The editor gives each block a language list and Copy (CodeBlockView.vue).
export const lowlight = createLowlight(common);
// (R, Round B) a diagram (Mermaid) and a formula (LaTeX) are drawn, not coloured: their words stay plain (lib/drawn.js)
lowlight.registerAlias({ plaintext: ["mermaid", "math", "latex"] });
export const CodeBlock = CodeBlockLowlight.configure({ lowlight, defaultLanguage: null, HTMLAttributes: { spellcheck: "false" } });
export const LANGUAGES = { "": "Auto", plaintext: "Plain text", bash: "Shell", javascript: "JavaScript", typescript: "TypeScript", json: "JSON", python: "Python", xml: "HTML / XML", css: "CSS", scss: "SCSS",
  sql: "SQL", yaml: "YAML", markdown: "Markdown", java: "Java", kotlin: "Kotlin", c: "C", cpp: "C++", csharp: "C#", go: "Go", rust: "Rust", php: "PHP", ruby: "Ruby", swift: "Swift", ini: "INI / TOML", diff: "Diff", makefile: "Makefile", lua: "Lua", perl: "Perl", r: "R", graphql: "GraphQL", shell: "Shell session", mermaid: "Diagram (Mermaid)", math: "Formula (LaTeX)" };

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
  TableKit.configure({ table: { resizable: false } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Markdown.configure({ markedOptions: { gfm: true } }),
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
  Underline,
  TextStyle, Color, FontFamily, FontSize,
  Highlight.configure({ multicolor: true }),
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
  const m = new MarkdownManager({ extensions: ext, markedOptions: { gfm: true } });
  let md = m.serialize(generateJSON(html, ext)).trimEnd();
  while (md.endsWith("&nbsp;")) md = md.slice(0, -6).trimEnd();
  return md;
}
// Markdown as a rich note's HTML (a Markdown note switched to rich, a Markdown file added as a rich note).
export function markdownToHtml(md) {
  if (isHtml(md)) return md;
  const ext = documentFormatting();
  const m = new MarkdownManager({ extensions: ext, markedOptions: { gfm: true } });
  return generateHTML(m.parse(String(md ?? "")), ext);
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
  const m = new MarkdownManager({ extensions: formatting(), markedOptions: { gfm: true } });
  return m.serialize(m.parse(md));
}
