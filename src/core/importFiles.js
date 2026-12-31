import { addNote, addPicture, addBook } from "../stores/notebook.js";
import { isBookName } from "../lib/books.js";
import { toast } from "../stores/notes.js";

// Files as new notes (a copy: the files themselves stay as they are). Markdown and text become Markdown notes; HTML,
// Word, OpenDocument, RTF and PDF become rich notes, with their pictures. Gives the new notes' ids.
export async function importFiles(files, { folder = null } = {}) {
  const { read, canOpen } = await import("../lib/docFiles.js");
  const ids = [], skipped = [];
  for (const f of [...files]) {
    // (R) a book (EPUB, PDF, MOBI, comics…): kept as it is and read in the app's reader
    if (isBookName(f.name)) { const got = await addBook(f, { folder }); if (got.id) ids.push(got.id); else skipped.push(`${f.name} (${got.error})`); continue; }
    if (!canOpen(f.name)) { skipped.push(f.name); continue; }
    try {
      const got = await read(f, { picture: async (blob, name) => addPicture(new File([blob], name || "Picture", { type: blob.type || "image/png" })) });
      ids.push(addNote({ title: got.title, body: got.body, type: got.type, folder }));
    } catch (e) { skipped.push(`${f.name} (${e?.message ?? "couldn't be read"})`); }
  }
  // (a file Notes doesn't know gets the list of what it opens; a book it can't open says why, in its own words)
  const unknown = skipped.some((x) => !x.endsWith(")"));
  if (skipped.length) toast(skipped.length === 1 ? "A file wasn't added" : `${skipped.length} files weren't added`, { message: skipped.join(", ") + (unknown ? ". Notes opens notes (Markdown, text, HTML, Word, OpenDocument, RTF) and books (EPUB, PDF, Kindle, FictionBook, comic books, Xteink)." : ""), level: "warn", life: 12000 });
  else if (ids.length > 1) toast(`${ids.length} notes added`);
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
