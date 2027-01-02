import { shallowReactive } from "vue";
// (R, Round B) What reaches Notes from outside it: something shared to it from another app (text, a link, pictures,
// a file of text), or a tap on the home screen widget or the icon's shortcuts (New note, Today's note). In the Android
// app it comes from NotesSharePlugin; in an installed web app, from the address it was opened at (vite.config.js:
// share_target, shortcuts). NotesApp.vue gets each: { kind: "new" | "today" } through its handler (onIncoming),
// { kind: "share", text, subject, pictures: [{ type, name, data }] } and { kind: "open", files } from arrivals.
const cap = typeof window !== "undefined" ? window.Capacitor : null;
const plugin = () => (cap?.getPlatform?.() === "android" ? cap?.Plugins?.NotesShare : null);
let handler = null, waiting = [], count = 0;
// What is shared, and files opened with Notes, wait here for their turn: NotesApp shows one after the other, and none
// while Notes is locked or signed out. Each stays until it's closed, saved or open.
export const arrivals = shallowReactive([]);
export const arrived = (item) => { const i = arrivals.indexOf(item); if (i >= 0) arrivals.splice(i, 1); };
const give = (item) => {
  if (!item?.kind) return;
  if (item.kind === "share") arrivals.push({ ...item, key: ++count });
  // (several files opened at once: each is a book of its own, with its own turn)
  else if (item.kind === "open") for (const f of item.files ?? []) arrivals.push({ ...item, files: [f], key: ++count });
  else if (handler) handler(item); else waiting.push(item);
};

// Which of those waiting opens now (useArrivals.js), if any. A computer's books don't wait for each other (each has its
// tab); else one thing at a time. shared, outside: what is open; reading: a book is being read
export const nextTurn = (list, { desk, shared, outside, reading }) => list.find((x) => (x.kind === "share" ? !shared && (desk || !(outside || reading)) : !reading && (desk || !(outside || shared))));

// A phone: a new note or today's note was asked for and has opened (or not: a locked folder, the password cancelled).
// What waited goes on waiting while that note is open; with none open, no longer
export const heldFor = (hold, note, level) => (note && level === 2 ? { ...hold, note } : null);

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
  window.notesApp.onOpenFile(({ name, bytes, problem }) => {
    if (problem) notOpened(name, problem === "large" ? "It's larger than 500 MB." : "The file couldn't be read.");
    else give({ kind: "open", files: [new File([bytes], name)] });
  });
}
// The Android app: a file opened with Notes is in the app's own cache; the plugin gives its name and where to read it
export async function fileFromApp(item) {
  if (item instanceof Blob) return item;
  try {
    const r = await fetch(cap?.convertFileSrc ? cap.convertFileSrc(item.path) : item.path);
    if (!r.ok) throw new Error("couldn't be read");
    return new File([await r.blob()], item.name || "Book", { type: item.type || "" });
  } finally { plugin()?.taken?.({ id: item.id })?.catch?.(() => {}); } // (the app's copy can go)
}
async function notOpened(name, why) { (await import("../stores/notes.js")).toast(`Couldn't open ${name ? `“${name}”` : "the file"}`, { message: why, level: "warn" }); }
// The plugin says that a file is coming, then what came (the same id) or why it didn't. One that takes a while (a large
// book, or a file another app still has to fetch) is said on the page until it's there.
const coming = new Map(); // id: ends the wait
export async function fromApp(item, { after = 1000 } = {}) {
  if (item?.kind === "coming") {
    const key = "coming:" + item.id, title = item.name ? `Opening “${item.name}”…` : "Getting what you shared…";
    let over = false, shown = null;
    const t = setTimeout(async () => { const { toast } = await import("../stores/notes.js"); if (!over) shown = toast(title, { key, level: "busy" }); }, after);
    coming.set(item.id, async () => { over = true; clearTimeout(t); if (shown) (await import("../stores/notes.js")).dismissToast(shown); });
    return;
  }
  coming.get(item?.id)?.(); coming.delete(item?.id);
  if (item?.kind === "failed") return notOpened(item.name, item.why);
  give(item?.texts?.length ? await withTexts(item) : item);
}
// What a log or a DOS text carries besides its words: a terminal's codes (colours, titles), the bell, the backspace
// and the end-of-file sign after the last line. Left out of the note.
// eslint-disable-next-line no-control-regex
const NOT_WORDS = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b\n]*(?:\x07|\x1b\\)|[()][0-~]|[=>78])|[\x07\x08]|(?<!\x1a)\x1a+$/g;
// eslint-disable-next-line no-control-regex -- (what no text has in it)
const NOT_TEXT = /[\x00-\x08\x0e-\x1f\x7f\ufffe\uffff]/;
// Shared files of text, as the shared words: read in the letters they're written in, like a linked one (lib/docKeep.js).
// What isn't text after all is left out and counted (notText): it has signs no text has, or can't be read whole. One file alone gives the note its name.
export async function withTexts({ texts, ...item }) {
  const { decoded } = await import("../lib/docKeep.js");
  const read = texts.map((t) => { const got = decoded(Uint8Array.from(atob(t.data), (c) => c.charCodeAt(0))); return { ...got, name: t.name, text: got.text.replace(NOT_WORDS, "") }; }), good = read.filter((t) => !t.odd && !NOT_TEXT.test(t.text) && (t.enc === "utf-8" || !t.text.includes("\ufffd")));
  return { ...item, text: [item.text, ...good.map((t) => t.text)].filter(Boolean).join("\n\n"), subject: item.subject || (good.length === 1 ? good[0].name.replace(/\.[^.]+$/, "") : ""), notText: read.length - good.length };
}
plugin()?.addListener?.("incoming", fromApp);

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
