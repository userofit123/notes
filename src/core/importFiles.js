import { addNote, addPicture, addBook, bookKind, placeOf, noteById, notebook } from "../stores/notebook.js";
import { isBookName, KINDS } from "../lib/books.js";
import { toast } from "../stores/notes.js";

// What Notes opens, said when it can't open a file
export const OPENS = "Notes opens notes (Markdown, text, HTML, Word, OpenDocument, RTF) and books (EPUB, PDF, Kindle, FictionBook, comic books, Xteink).";
// The name Notes can work with a file by. Another app can hand one over with no ending in its name, or what looks like
// one and isn't (Mr.Robot, get.php, .bin): then its first bytes say what it is, and that ending is added. An ending of
// another kind of file is believed (photos.zip is no comic). null: nothing Notes opens. open: gives the file, read only
// if needed.
const OTHERS = new RegExp(`^(${["zip 7z rar tar gz tgz bz2 xz zst iso dmg jar apk aab apks xapk exe msi deb rpm appimage", "pptx? pptm ppsx? potx xlsx? xlsm xlsb ods odp odg vsdx? psd sketch kra xcf accdb sqlite db",
  "jpe?g png gif webp avif hei[cf] bmp tiff? svg jxl ico mp3 m4[abv] ogg opus flac wav aac mp4 mkv webm avi mov 3gp ttf otf woff2?"].join(" ").replaceAll(" ", "|")})$`, "i");
// (words, but not a note's: a program's or a page's own text isn't taken as plain text)
const CODE = /^(php|aspx?|jsp|cgi|js|mjs|ts|css|py|sh|bat|ps1|java|kt|c|h|cpp|rs|go|rb|sql|toml|conf|cfg|bin|dat|tmp)$/i;
export async function nameFor(name, open) {
  const { canOpen } = await import("../lib/docFiles.js");
  if (isBookName(name) || canOpen(name)) return name;
  const end = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1];
  if (end && OTHERS.test(end)) return null;
  const file = await open();
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer()), text = new TextDecoder().decode(head);
  let ext = text.includes("mimetypeapplication/vnd.oasis.opendocument.text") ? "odt" : text.startsWith("{\\rtf") ? "rtf" : /^\s*<(!doctype html|html)/i.test(text) ? "html" : null;
  if (!ext) {
    const got = await bookKind(file).catch(() => null);
    if (got?.cant || got?.drm) return null;
    ext = got?.doc ?? (got?.kind ? KINDS[got.kind].ext[0] ?? "pdb" : null);
  }
  // (plain text has no mark of its own: a name with a program's ending isn't taken as text)
  if (!ext && head.length && !head.includes(0) && !CODE.test(end ?? "")) ext = "txt";
  return ext ? `${name}.${ext}` : null;
}

// Files as new notes (a copy: the files themselves stay as they are). Markdown and text become Markdown notes; HTML,
// Word, OpenDocument, RTF and PDF become rich notes, with their pictures. Gives the new notes' ids.
// folder: an id, or what core/arrive.js gives.
export async function importFiles(files, { folder = null } = {}) {
  const { read, canOpen } = await import("../lib/docFiles.js");
  const ids = [], skipped = [];
  for (let f of [...files]) {
    const name = await nameFor(f.name, () => f).catch(() => null);
    if (name && name !== f.name) f = new File([f], name, { type: f.type, lastModified: f.lastModified });
    // (R) a book (EPUB, PDF, MOBI, comics…): kept as it is and read in the app's reader
    if (isBookName(f.name)) { const got = await addBook(f, { folder }); if (got.id) ids.push(got.id); else skipped.push(`${f.name} (${got.error})`); continue; }
    if (!canOpen(f.name)) { skipped.push(f.name); continue; }
    try {
      const got = await read(f, { picture: async (blob, name) => addPicture(new File([blob], name || "Picture", { type: blob.type || "image/png" })) });
      ids.push(addNote({ title: got.title, body: got.body, type: got.type, folder: placeOf(folder) }));
    } catch (e) { skipped.push(`${f.name} (${e?.message ?? "couldn't be read"})`); }
  }
  // (a file Notes doesn't know gets the list of what it opens; a book it can't open says why, in its own words)
  const unknown = skipped.some((x) => !x.endsWith(")"));
  if (skipped.length) toast(skipped.length === 1 ? "A file wasn't added" : `${skipped.length} files weren't added`, { message: skipped.join(", ") + (unknown ? `. ${OPENS}` : ""), level: "warn", life: 12000 });
  else if (ids.length) {
    const at = notebook.folders.find((f) => f.id === noteById(ids[0])?.folder);
    toast(ids.length === 1 ? `Imported “${files[0].name}”` : `${ids.length} notes added`, { message: at ? `In “${at.name}”.` : "" });
  }
  return ids;
}
// The file picker, for files to add as notes: in the desktop app, the same system dialog as Link files and the folder
// pickers (desktop/main.js, files-pick); elsewhere the browser's (in the Android app, Android's Files picker, as for
// Link files and the folders, in the one mode that also lists other apps: e2e/android-pickers.cjs)
export async function pickFiles(accept, multiple = true) {
  const desk = window.notesApp?.desktop ? window.notesApp.files : null;
  if (desk) return (await desk.pick({ copy: true, accept })).slice(0, multiple ? undefined : 1).map((f) => new File([f.bytes], f.name, { lastModified: f.mtime }));
  return new Promise((ok) => {
    const i = Object.assign(document.createElement("input"), { type: "file", accept, multiple });
    i.onchange = () => ok([...(i.files ?? [])]);
    i.oncancel = () => ok([]);
    i.click();
  });
}
