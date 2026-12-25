// The Notes app's text: which formatting a rich note has, and its way to Markdown and back. Notes are kept as
// Markdown; the editor (components/notebook/NoteEditor.vue) and the tests use this same list, so what is saved is what is
// shown. Only what is listed here ever reaches the page: raw HTML in a note is read into these pieces or dropped.
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import Paragraph from "@tiptap/extension-paragraph";
import Heading from "@tiptap/extension-heading";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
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

export const formatting = ({ picture = Picture } = {}) => [
  StarterKit.configure({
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

// A text read as rich and written back, to see what would be lost on the way (lib/notebook.js losesWords).
export function throughRich(md) {
  const m = new MarkdownManager({ extensions: formatting(), markedOptions: { gfm: true } });
  return m.serialize(m.parse(md));
}
