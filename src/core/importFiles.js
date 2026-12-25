import { addNote, addPicture } from "../stores/notebook.js";
import { toast } from "../stores/notes.js";

// Files as new notes (a copy: the files themselves stay as they are). Markdown and text become Markdown notes; HTML,
// Word, OpenDocument, RTF and PDF become rich notes, with their pictures. Gives the new notes' ids.
export async function importFiles(files, { folder = null } = {}) {
  const { read, canOpen } = await import("../lib/docFiles.js");
  const ids = [], skipped = [];
  for (const f of [...files]) {
    if (!canOpen(f.name)) { skipped.push(f.name); continue; }
    try {
      const got = await read(f, { picture: async (blob, name) => addPicture(new File([blob], name || "Picture", { type: blob.type || "image/png" })) });
      ids.push(addNote({ title: got.title, body: got.body, type: got.type, folder }));
    } catch (e) { skipped.push(`${f.name} (${e?.message ?? "couldn't be read"})`); }
  }
  if (skipped.length) toast(skipped.length === 1 ? "A file wasn't added" : `${skipped.length} files weren't added`, { message: `${skipped.join(", ")}. Notes opens Markdown, text, HTML, Word, OpenDocument, RTF and PDF files.`, level: "warn", life: 12000 });
  else if (ids.length > 1) toast(`${ids.length} notes added`);
  return ids;
}
// The browser's file picker, for files to add as notes
export function pickFiles(accept, multiple = true) {
  return new Promise((ok) => {
    const i = Object.assign(document.createElement("input"), { type: "file", accept, multiple });
    i.onchange = () => ok([...(i.files ?? [])]);
    i.oncancel = () => ok([]);
    i.click();
  });
}
