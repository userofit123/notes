// A whole folder copied into Notes, with the folders in it (R: "copy entire folders, such as Obsidian, but also more
// folders in general"). Each folder becomes a folder in Notes (as deep as src/lib/folders.js allows; deeper ones go in
// the deepest), each document a note of its own (src/core/importFiles.js reads the kinds). The files stay as they are.
// Obsidian: the hidden .obsidian folder (and any other hidden one) is skipped; the properties block at the top of a note
// (--- ... ---) is left out of the note; ![[picture.png]] and Markdown pictures in the folder come in as the note's
// pictures; [[Note]], [[Note|words]] and [[Note#part]] become links to those notes (#note=<id>, they open in Notes).
//
// copyTree(entries, { name, parent }): entries are [{ rel: "Folder/Sub/Note.md", file: () => Promise<File> }] (the
// path inside the copied folder). Gives { folder, notes, skipped, deeper }
// (deeper: how many notes came from folders deeper than Notes goes, so they are in the deepest one).
import { addNote, addPicture, addBook, saveFolder, editNote, notebook } from "../stores/notebook.js";
import { isBookName } from "../lib/books.js";
import { MAX_DEPTH, levelOf, roomInside } from "../lib/folders.js";
import { list, readFile, bookFrom, dropUnlinked } from "./linked.js";

const PICTURES = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
const hidden = (rel) => rel.split("/").some((p) => p.startsWith(".") || p === "__MACOSX");
const base = (rel) => rel.split("/").pop();
const stem = (name) => name.replace(/\.[^.]+$/, "");
const key = (s) => s.trim().toLowerCase().replace(/\\/g, "/");

// The properties block Obsidian (and other Markdown tools) keep at the top: only names with a value, a list or more lines
// of it under them. A note that merely starts with a dividing line keeps all its words.
const PROPERTY = /^[^\s:#>*+[\]{}"'`|-][^\s:]*(?: [^\s:]+)?:(?:\s|$)/;
export const withoutProperties = (md) => md.replace(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, (all, block) => {
  const lines = block.split("\n").filter((l) => l.trim());
  return PROPERTY.test(lines[0] ?? "") && lines.every((l) => PROPERTY.test(l) || /^(\s+\S|- |-$|#)/.test(l)) ? "" : all;
});
// [[Target]], [[Target|Words]], [[Target#Part]], ![[Picture.png|300]]: what each names
const WIKI = /(!?)\[\[([^\]\n|#^]+)(#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]/g;

/** @param {any} entries @param {{ name?: string, parent?: string, onProgress?: (done: number, of: number) => void }} [o] */
export async function copyTree(entries, { name, parent = null, onProgress = null } = {}) {
  const { canOpen, read } = await import("../lib/docFiles.js");
  entries = entries.filter((e) => !hidden(e.rel));
  // (into a folder at the deepest level: no folder fits in it, so the notes go straight in it)
  const fits = roomInside(notebook.folders, parent);
  const top = fits ? saveFolder(String(name || "Copied folder").slice(0, 80), undefined, { parent }) : parent;
  const room = MAX_DEPTH - levelOf(notebook.folders, top); // how many levels may go under it
  const folders = new Map([["", top]]);
  const folderFor = (dir) => {
    const parts = dir ? dir.split("/").slice(0, room) : [];
    let at = "", id = top;
    for (const p of parts) { at = at ? `${at}/${p}` : p; if (!folders.has(at)) folders.set(at, saveFolder(p.slice(0, 80), undefined, { parent: id })); id = folders.get(at); }
    return id;
  };
  // the pictures in the folder, by name and by path, read only when a note shows them
  const pics = new Map();
  for (const e of entries) if (PICTURES.test(e.rel)) { pics.set(key(e.rel), e); if (!pics.has(key(base(e.rel)))) pics.set(key(base(e.rel)), e); }
  const added = new Map();
  const picture = async (ref, from) => {
    const r = key(decodeURIComponent(ref.split(/[?#]/)[0]).replace(/^\.\//, ""));
    const dir = from.split("/").slice(0, -1).join("/");
    const e = pics.get(key(dir ? `${dir}/${r}` : r)) ?? pics.get(r) ?? pics.get(key(base(r)));
    if (!e) return null;
    if (!added.has(e.rel)) added.set(e.rel, addPicture(await e.file()).catch(() => null));
    return added.get(e.rel);
  };
  // first the notes, each where its file was
  const made = [], byName = new Map(), skipped = [];
  const tooDeep = (rel) => !fits || rel.split("/").length - 1 > room;
  const docs = entries.filter((e) => !PICTURES.test(e.rel) && !isBookName(base(e.rel)) && canOpen(base(e.rel)));
  // (R) books in the folder come along too, each in its own place
  const books = entries.filter((e) => isBookName(base(e.rel)));
  for (const [i, e] of docs.entries()) {
    onProgress?.(i, docs.length);
    try {
      const got = await read(await e.file(), { picture: async (blob, n) => addPicture(new File([blob], n || "Picture", { type: blob.type || "image/png" })) });
      let body = got.body;
      if (got.type === "plain" && /\.(md|markdown|mdown|mkd)$/i.test(e.rel)) {
        body = withoutProperties(body);
        // a first heading that only repeats the file's name would show the title twice
        const first = body.match(/^\s*#\s+(.+?)\s*#*\s*(?:\n|$)/);
        if (first && first[1].trim().toLowerCase() === got.title.trim().toLowerCase()) body = body.slice(first[0].length).replace(/^\n+/, "");
        // pictures: ![[x.png]] and ![words](x.png) that are in the folder
        const jobs = [];
        body.replace(WIKI, (m, bang, target) => { if (bang && PICTURES.test(target.trim())) jobs.push(target.trim()); return m; });
        body.replace(/!\[[^\]]*\]\(([^)\s]+)\)/g, (m, src) => { if (!/^[a-z]+:/i.test(src) && PICTURES.test(src)) jobs.push(src); return m; });
        const urls = new Map();
        for (const j of jobs) if (!urls.has(j)) urls.set(j, await picture(j, e.rel));
        body = body.replace(WIKI, (m, bang, target) => (bang && PICTURES.test(target.trim()) ? (urls.get(target.trim()) ? `![${stem(base(target.trim()))}](${urls.get(target.trim())})` : "") : m))
          .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => (urls.get(src) ? `![${alt}](${urls.get(src)})` : m));
      }
      const id = addNote({ title: got.title, body, type: got.type, folder: folderFor(e.rel.split("/").slice(0, -1).join("/")) });
      made.push({ id, rel: e.rel, type: got.type });
      for (const k of [key(stem(base(e.rel))), key(stem(e.rel))]) if (!byName.has(k)) byName.set(k, id);
    } catch (err) { skipped.push(`${base(e.rel)} (${err?.message ?? "couldn't be read"})`); }
  }
  // then the links between them, now that each has its place
  for (const m of made) {
    if (m.type !== "plain") continue;
    const n = notebook.notes.find((x) => x.id === m.id);
    if (!n || !n.body.includes("[[")) continue;
    const body = n.body.replace(WIKI, (all, bang, target, part, words) => {
      const id = byName.get(key(target)) ?? byName.get(key(stem(target))) ?? byName.get(key(base(target)));
      const text = (words || target + (part && part !== "#" ? ` › ${part.slice(1)}` : "")).trim().replace(/[[\]]/g, "");
      return id ? `[${text}](#note=${id})` : text;
    });
    if (body !== n.body) editNote(m.id, { body }, { touch: false });
  }
  for (const e of books) {
    try {
      const got = await addBook(await e.file(), { folder: folderFor(e.rel.split("/").slice(0, -1).join("/")) });
      if (got?.error) skipped.push(`${base(e.rel)} (${got.error})`); else made.push({ id: got.id, rel: e.rel, type: "book" });
    } catch (err) { skipped.push(`${base(e.rel)} (${err?.message ?? "couldn't be read"})`); }
    e.done?.();
  }
  onProgress?.(docs.length, docs.length);
  return { folder: top, notes: made.length, skipped, deeper: made.filter((m) => tooDeep(m.rel)).length };
}

// The entries of a folder on the server or this device (the desktop and Android apps), walked through its folders.
export async function entriesOf(where, root, path = "", { limit = 5000 } = {}) {
  const out = [];
  const walk = async (p, rel) => {
    let items;
    try { items = await list(where, root, p); } catch { return; }
    for (const it of items) {
      if (out.length >= limit) return;
      if (it.name.startsWith(".")) continue;
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.dir) await walk(it.path, r);
      // (R) a book is read in pieces, so one over the documents' 30 MB comes in too
      else if (isBookName(it.name)) out.push({ rel: r, file: async () => (await bookFrom({ where, root, path: it.path, name: it.name })).file, done: () => dropUnlinked([it.path]) });
      else out.push({ rel: r, file: async () => new File([(await readFile({ where, root, path: it.path })).bytes], it.name) });
    }
  };
  await walk(path, "");
  return out;
}
// The browser's folder picker: { name, entries } (the folder the person picked, and the files in it), or null.
export function pickFolderInBrowser() {
  return new Promise((ok) => {
    const i = Object.assign(document.createElement("input"), { type: "file", multiple: true });
    i.webkitdirectory = true;
    i.onchange = () => {
      const files = [...(i.files ?? [])];
      if (!files.length) return ok(null);
      const name = files[0].webkitRelativePath.split("/")[0];
      ok({ name, entries: files.map((f) => ({ rel: f.webkitRelativePath.split("/").slice(1).join("/"), file: async () => f })) });
    };
    i.oncancel = () => ok(null);
    i.click();
  });
}
