// A note, a book or a picture as a file: saving it on this device, and the name a book's file gets.
import { askText } from "../../core/ask.js";
import { nameOf } from "../../lib/notebook.js";
import { toast } from "../../stores/notes.js";
import { editNote, bookFile } from "../../stores/notebook.js";
import { bookOf, KINDS } from "../../lib/books.js";
import { saveFile, fileName } from "../../lib/saveFile.js";

export const hasFiles = (e) => e.dataTransfer?.types?.includes("Files");
// Save as: a copy of the note as a file of the kind chosen
export async function saveAs(n, format) {
  try {
    const { write, FORMATS } = await import("../../lib/docFiles.js");
    const blob = await write(n, format), f = FORMATS[format];
    await saveFile(fileName(nameOf(n), f.ext), blob, f.mime);
  } catch (e) { toast("The file wasn't saved", { message: e?.message ?? "", level: "error" }); }
}
// (R) a book: its file as it came (an EPUB stays an EPUB), and a new name for it
export async function saveBookFile(n) {
  const b = bookOf(n.body);
  try {
    const f = await bookFile(n);
    if (!f || !b) throw new Error("It isn't on this device, and the server can't be reached now.");
    if (window.notesApp?.android && f.size > 60_000_000) throw new Error("It's too big to save from the phone app. Save it from Notes on a computer or in a browser.");
    const blob = f instanceof Blob ? f : await f.blob();
    await saveFile(fileName(nameOf(n), KINDS[b.kind]?.ext[0] ?? "book"), blob, KINDS[b.kind]?.mime ?? "application/octet-stream");
  } catch (e) { toast("The book wasn't saved", { message: e?.message ?? "", level: "error" }); }
}
export async function renameBook(n) {
  const name = await askText("Rename the book", "", "Rename", { value: n.title ?? "" });
  if (name != null && name.trim()) editNote(n.id, { title: name.trim().slice(0, 200) }, { touch: false });
}
