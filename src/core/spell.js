// (R) "In mobile there is no spellcheck, there should be": Notes' own spelling checker, for a phone (the Android app and
// a phone's browser) and any browser that asks for it. The desktop app keeps the computer's own checker, with its
// suggestions in Notes' right-click menu (desktop/main.js). Every choice here is this device's own: on or off, the
// languages, and the words you added.
import { reactive, watch } from "vue";

// the dictionaries on offer (Hunspell files from the public "dictionary-*" npm packages, fetched when first chosen)
export const LANGS = {
  "en-US": { label: "English (US)", pkg: "dictionary-en@4.0.0" },
  "en-GB": { label: "English (UK)", pkg: "dictionary-en-gb@3.0.0" },
  he: { label: "Hebrew", pkg: "dictionary-he@2.0.0", rtl: true },
  es: { label: "Spanish", pkg: "dictionary-es@4.0.0" },
  fr: { label: "French", pkg: "dictionary-fr@3.0.0" },
  de: { label: "German", pkg: "dictionary-de@3.0.0" },
  ru: { label: "Russian", pkg: "dictionary-ru@3.0.0" },
};
const KEY = "notes:spelling";
const desktopApp = () => typeof window !== "undefined" && !!window.notesApp && !window.notesApp.android;

// the device's own languages, as far as Notes has dictionaries for them (English when none fits)
function fromDevice() {
  const out = [];
  for (const l of (typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : []) ?? []) {
    const low = String(l).toLowerCase();
    const code = low.startsWith("en-gb") ? "en-GB" : low.startsWith("en") ? "en-US" : low.startsWith("he") || low.startsWith("iw") ? "he" : ["es", "fr", "de", "ru"].find((c) => low.startsWith(c));
    if (code && !out.includes(code)) out.push(code);
  }
  return out.length ? out : ["en-US"];
}
function load() { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } }
const saved = load();
export const spelling = reactive({
  on: saved?.on ?? true,
  langs: (saved?.langs ?? fromDevice()).filter((c) => LANGS[c]),
  words: saved?.words ?? [],
  state: "idle", // idle | loading | ready | failed
  error: "",
  ver: 0, // goes up when what counts as a mistake changes (a dictionary came, a word was added): notes check again
});
watch(() => [spelling.on, spelling.langs.join(), spelling.words.join("\u0001")], () => {
  try { localStorage.setItem(KEY, JSON.stringify({ on: spelling.on, langs: spelling.langs, words: spelling.words })); } catch { /* private mode */ }
});
const ignored = new Set(); // "Ignore": for as long as Notes is open

// Is Notes' own checker the one at work here? (the desktop app uses the computer's)
export const ownChecker = () => spelling.on && !desktopApp() && spelling.langs.length > 0;

let worker = null, seq = 0;
const waiting = new Map();
const known = new Map(); // word → true when it's a mistake (answers kept, so a word is asked about once)
function post(msg) {
  if (!worker) {
    worker = new Worker(new URL("../lib/spellWorker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => { const w = waiting.get(e.data.id); if (w) { waiting.delete(e.data.id); e.data.t === "error" ? w.no(new Error(e.data.message)) : w.yes(e.data); } };
  }
  const id = ++seq;
  return new Promise((yes, no) => { waiting.set(id, { yes, no }); worker.postMessage({ ...msg, id }); });
}
let loaded = "";
async function ready() {
  const want = spelling.langs.join();
  if (loaded === want && spelling.state === "ready") return true;
  spelling.state = "loading"; spelling.error = "";
  try {
    await post({ t: "load", langs: spelling.langs.map((code) => ({ code, pkg: LANGS[code].pkg })), words: [...spelling.words] });
    loaded = want; known.clear(); spelling.state = "ready"; spelling.ver++;
    return true;
  } catch (e) { spelling.state = "failed"; spelling.error = e.message; return false; }
}
watch(() => spelling.langs.join(), () => { if (ownChecker()) ready(); });

// which of these words are mistakes (asks the checker only about words it hasn't seen)
export async function mistakes(words) {
  if (!ownChecker() || !(await ready())) return new Set();
  const ask = [...new Set(words)].filter((w) => !known.has(w));
  if (ask.length) { const { bad } = await post({ t: "check", words: ask }); const b = new Set(bad); for (const w of ask) known.set(w, b.has(w)); }
  return new Set(words.filter((w) => known.get(w) && !ignored.has(w)));
}
export async function suggestions(word) {
  if (!(await ready())) return [];
  return (await post({ t: "suggest", word })).list;
}
export async function addWord(word) {
  if (!spelling.words.includes(word)) spelling.words.push(word);
  known.delete(word);
  await post({ t: "words", words: [...spelling.words] }).catch(() => {});
  spelling.ver++;
}
export function ignoreWord(word) { ignored.add(word); spelling.ver++; }
export function forgetWords() { spelling.words.splice(0); known.clear(); loaded = ""; spelling.ver++; if (ownChecker()) ready(); }
// a word, as the checker sees words: letters and marks, with an apostrophe inside (don't, l'eau), not digits
export const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;
