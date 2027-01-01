// (R, Round B) What reaches Notes from outside it: something shared to it from another app (text, a link, pictures), or
// a tap on the home screen widget or the icon's shortcuts (New note, Today's note). In the Android app it comes from
// NotesSharePlugin; in an installed web app, from the address it was opened at (vite.config.js: share_target, shortcuts).
// One handler (NotesApp.vue) gets each: { kind: "new" | "today" | "share", text, subject, pictures: [{ type, name, data }] }.
const cap = typeof window !== "undefined" ? window.Capacitor : null;
const plugin = () => (cap?.getPlatform?.() === "android" ? cap?.Plugins?.NotesShare : null);
let handler = null, waiting = [];
const give = (item) => { if (!item?.kind) return; if (handler) handler(item); else waiting.push(item); };

// from the address (an installed web app): ?share&title=…&text=…&url=…, ?new, ?today; the address is set back after
function fromAddress() {
  if (typeof location === "undefined") return;
  const q = new URLSearchParams(location.search);
  let item = null;
  if (q.has("share")) {
    const text = [q.get("text"), q.get("url")].filter((x) => x && x.trim()).join("\n").slice(0, 1_000_000);
    if (text || q.get("title")) item = { kind: "share", text, subject: (q.get("title") ?? "").slice(0, 200), pictures: [] };
  } else if (q.has("new")) item = { kind: "new" };
  else if (q.has("today")) item = { kind: "today" };
  if (!item) return;
  for (const k of ["share", "title", "text", "url", "new", "today"]) q.delete(k);
  history.replaceState(history.state, "", location.pathname + (q.size ? `?${q}` : "") + location.hash);
  give(item);
}
fromAddress();
// (R) "Open with" Notes in an installed web app on a computer: the files come through the launch queue
// (vite.config.js: file_handlers) and open in the reader, not added until "Save to Notes"
if (typeof window !== "undefined" && "launchQueue" in window) {
  window.launchQueue.setConsumer(async (params) => {
    const files = [];
    for (const h of params?.files ?? []) { try { files.push(await h.getFile()); } catch { /* gone */ } }
    if (files.length) give({ kind: "open", files });
    if (new URLSearchParams(location.search).has("open")) history.replaceState(history.state, "", location.pathname + location.hash);
  });
}
// the desktop app: a file opened with Notes (at start, or while it runs) comes over from its main process
if (typeof window !== "undefined" && window.notesApp?.onOpenFile) {
  window.notesApp.onOpenFile(async ({ name, bytes, problem }) => {
    if (problem) (await import("../stores/notes.js")).toast(`Couldn't open ${name}`, { message: problem === "large" ? "It's larger than 500 MB." : "The file couldn't be read.", level: "warn" });
    else give({ kind: "open", files: [new File([bytes], name)] });
  });
}
// The Android app: a file opened with Notes is in the app's own cache; the plugin gives its name and where to read it
export async function fileFromApp(item) {
  if (item instanceof Blob) return item;
  const r = await fetch(cap?.convertFileSrc ? cap.convertFileSrc(item.path) : item.path);
  if (!r.ok) throw new Error("couldn't be read");
  return new File([await r.blob()], item.name || "Book", { type: item.type || "" });
}
const p = plugin();
if (p) {
  p.pending?.().then((r) => give(r?.item)).catch(() => {});
  p.addListener?.("incoming", give);
}

// The handler: what waited before it came is handed over now
export function onIncoming(fn) {
  handler = fn;
  const was = waiting; waiting = [];
  for (const item of was) fn(item);
  return () => { if (handler === fn) handler = null; };
}
// What's shared, as a note's words: a rich note's HTML or a Markdown note's text; links stay links
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const URLISH = /^(https?:\/\/[^\s<>"]+)$/i;
export function sharedBody(text, pictures, rich) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  if (rich) {
    const ps = lines.map((l) => { const t = l.trim(); return URLISH.test(t) ? `<p><a href="${esc(t)}">${esc(t)}</a></p>` : `<p>${esc(l)}</p>`; }).filter((x, i, a) => x !== "<p></p>" || (i > 0 && a[i - 1] !== "<p></p>"));
    return [...(text?.trim() ? ps : []), ...pictures.map((src) => `<img src="${esc(src)}" alt="Picture">`)].join("");
  }
  return [text?.trim() ? lines.join("\n") : "", ...pictures.map((src) => `![Picture](${src})`)].filter(Boolean).join("\n\n");
}
// A name for a new note from what's shared: the subject, or the first line (a link: its site)
export function sharedTitle(item) {
  const s = String(item.subject ?? "").trim();
  if (s) return s.slice(0, 120);
  const first = String(item.text ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  if (URLISH.test(first)) { try { return new URL(first).hostname.replace(/^www\./, ""); } catch { /* not a link */ } }
  return first ? first.slice(0, 80) : item.pictures?.length ? (item.pictures.length === 1 ? "Picture" : `${item.pictures.length} pictures`) : "Shared";
}
