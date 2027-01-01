// Saving a file the app made (a backup, a note) to the device: the browser's or desktop app's download,
// or on Android its own "save to" screen (NotesFilesPlugin). true when it was saved (or handed to the browser).
// text may be a Blob (a Word file, an OpenDocument file): it's saved as its bytes.
export async function saveFile(name, text, mime = "application/octet-stream") {
  const files = window.notesApp?.android ? window.Capacitor?.Plugins?.NotesFiles : null;
  if (files && text instanceof Blob) return savePieces(files, name, text, mime);
  if (files) return !!(await files.save({ name, text, mime }))?.saved;
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

// (a piece at a time: a backup with books can be many GB, and whole it would have to fit in the phone's memory)
const PIECE = 3 * 1024 * 1024;
async function savePieces(files, name, blob, mime) {
  const { id } = await files.saveStart({ name, mime });
  if (!id) return false;
  try { for (let at = 0; at < blob.size; at += PIECE) await files.savePiece({ id, base64: await blobBase64(blob.slice(at, at + PIECE)) }); }
  catch (e) { await files.saveEnd({ id, failed: true }).catch(() => {}); throw e; }
  await files.saveEnd({ id });
  return true;
}

// A file name from a note's name: letters, digits, spaces and dashes.
export const fileName = (name, ext) => `${String(name || "note").replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || "note"}.${ext}`;

// A file's bytes as base64 (to hand to the Android app), and back.
export async function blobBase64(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export const base64Bytes = (s) => Uint8Array.from(atob(String(s ?? "")), (c) => c.charCodeAt(0));
