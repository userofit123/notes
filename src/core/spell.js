// (R) "In mobile there is no spellcheck, there should be": Notes' own spelling checker, for a phone (the Android app and
// a phone's browser) and any browser that asks for it. The desktop app keeps the computer's own checker, with its
// suggestions in Notes' right-click menu (desktop/main.js). Every choice here is this device's own: on or off, the
// languages, and the words you added.
import { reactive, watch } from "vue";

// (review) every dictionary there is (the Hunspell "dictionary-*" packages, wooorm/dictionaries), not a short list:
// "code@major", where the code is the package's name after "dictionary-" (en is US English)
export const DICTS = "bg@2 br@2 ca@3 ca-valencia@3 cs@4 cy@2 da@6 de@3 de-at@3 de-ch@3 el@4 el-polyton@2 en@4 en-au@3 en-ca@3 en-gb@3 en-za@3 eo@2 es@4 es-ar@2 es-bo@2 es-cl@2 es-co@2 es-cr@2 es-cu@2 es-do@2 es-ec@2 es-gt@2 es-hn@2 es-mx@2 es-ni@2 es-pa@2 es-pe@2 es-ph@2 es-pr@2 es-py@2 es-sv@2 es-us@2 es-uy@2 es-ve@2 et@2 eu@4 fa@2 fo@3 fr@3 fur@2 fy@2 ga@3 gd@2 gl@3 he@2 hr@2 hu@3 hy@2 hyw@2 ia@2 ie@2 is@2 it@2 ka@2 ko@2 la@2 lb@4 lt@2 ltg@2 lv@2 mk@2 mn@3 nb@3 nds@2 ne@2 nl@2 nn@3 oc@2 pl@2 pt@4 pt-pt@2 ro@3 ru@3 rw@2 sk@2 sl@3 sr@4 sr-latn@4 sv@4 sv-fi@2 tk@3 tlh@2 tlh-latn@2 tr@2 uk@4 vi@3".split(" ").map((x) => { const [code, major] = x.split("@"); return { code, pkg: `dictionary-${code}@${major}.0.0` }; });
// a dictionary's name, in English and in its own language (for the search), from the browser's list of languages
const SPECIAL = { en: "English (United States)", "ca-valencia": "Catalan (Valencian)", "el-polyton": "Greek (polytonic)", "sr-latn": "Serbian (Latin)", tlh: "Klingon", "tlh-latn": "Klingon (Latin)", hyw: "Western Armenian", ltg: "Latgalian", ie: "Interlingue", ia: "Interlingua", nds: "Low German", fur: "Friulian" };
const tag = (code) => code.replace("-latn", "-Latn").replace(/-([a-z]{2})$/, (_, r) => "-" + r.toUpperCase());
function named(code, inLang = "en") {
  if (inLang === "en" && SPECIAL[code]) return SPECIAL[code];
  try { return new Intl.DisplayNames([inLang], { type: "language" }).of(tag(code)) || code; } catch { return SPECIAL[code] ?? code; }
}
export const LANGS = Object.fromEntries(DICTS.map((d) => { const label = named(d.code), own = named(d.code, tag(d.code)); return [d.code, { label, own: own !== label ? own : "", pkg: d.pkg }]; }));
const KEY = "notes:spelling";
const desktopApp = () => typeof window !== "undefined" && !!window.notesApp && !window.notesApp.android;
import { api, noServer, token } from "./server.js";
// (coordinator) where dictionaries come from: your own Notes server, which fetches each one once and keeps it; only a
// device with no server (the phone's own account) asks the public package site itself
function source() {
  if (noServer()) return { url: null };
  return { url: new URL(api("dictionary"), location.href).href, headers: token() ? { authorization: "Bearer " + token() } : {} };
}

// the device's own languages, as far as Notes has dictionaries for them (English when none fits)
function fromDevice() {
  const out = [];
  for (const l of (typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : []) ?? []) {
    const low = String(l).toLowerCase();
    const exact = low.replace("_", "-"), base = exact.split("-")[0] === "iw" ? "he" : exact.split("-")[0];
    const code = LANGS[exact] ? exact : base === "en" ? (exact === "en-us" ? "en" : LANGS[exact] ? exact : "en") : LANGS[base] ? base : null;
    if (code && !out.includes(code)) out.push(code);
  }
  return out.length ? out : ["en"];
}
function load() { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } }
const saved = load();
export const spelling = reactive({
  on: saved?.on ?? true,
  // (the first version named English "en-US" and "en-GB")
  langs: (saved?.langs ?? fromDevice()).map((c) => ({ "en-US": "en", "en-GB": "en-gb" })[c] ?? c).filter((c) => LANGS[c]),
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
    await post({ t: "load", langs: spelling.langs.map((code) => ({ code, pkg: LANGS[code].pkg })), words: [...spelling.words], from: source() });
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
