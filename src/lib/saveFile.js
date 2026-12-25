// Saving a file the app made (a backup, a note) to the device: the browser's or desktop app's download,
// or on Android its own "save to" screen (NotesFilesPlugin). true when it was saved (or handed to the browser).
// text may be a Blob (a Word file, an OpenDocument file): it's saved as its bytes.
export async function saveFile(name, text, mime = "application/octet-stream") {
  const files = window.notesApp?.android ? window.Capacitor?.Plugins?.NotesFiles : null;
  if (files && text instanceof Blob) return !!(await files.save({ name, base64: await blobBase64(text), mime }))?.saved;
  if (files) return !!(await files.save({ name, text, mime }))?.saved;
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

// A file the person picked, as text (at most `max` bytes).
export function readFile(file, max = 5_000_000) {
  if (!file) return Promise.reject(new Error("none"));
  if (file.size > max) return Promise.reject(Object.assign(new Error("too big"), { big: true }));
  return file.text();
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
