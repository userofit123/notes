// (R) The spelling checker, off the page's thread so typing never waits on it. The common dictionaries are part of the
// app (the Hunspell "dictionary-*" packages, wooorm/dictionaries, packed at build time by scripts/dictionaries.mjs into
// dictionaries/<code>.aff.z and .dic.z beside the page); another one is fetched when its language is chosen (from where
// the page says) and kept on the device. Each is read only when chosen.
import nspell from "nspell";
import { WRITINGS } from "./writings.js";

const spellers = new Map(); // code → { sp, rtl }
let personal = [];
let wanted = [], missing = []; // the chosen languages, and those of them that couldn't be had
const coming = new Map(); // code → its load under way, so two askings fetch it once
function bring(l) {
  if (!coming.has(l.code)) coming.set(l.code, Promise.all([file(l.code, "aff", l.from), file(l.code, "dic", l.from)]).then(([aff, dic]) => {
    if (!wanted.includes(l.code)) return; // (taken off while it came)
    const sp = nspell(aff, dic);
    for (const w of personal) sp.add(w);
    spellers.set(l.code, { sp });
  }).finally(() => coming.delete(l.code)));
  return coming.get(l.code);
}

let base = null; // the app's dictionaries folder (a URL), from the page
// What was fetched stays on the device (IndexedDB: also for a page on plain http or opened from a file, where the
// browser's cache isn't to be had). get: the text or undefined; with a value, keeps it.
function kept(key, value) {
  return new Promise((yes) => {
    try {
      const open = indexedDB.open("notes-dictionaries", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("files");
      open.onerror = () => yes(undefined);
      open.onsuccess = () => {
        const db = open.result, t = db.transaction("files", value === undefined ? "readonly" : "readwrite"), s = t.objectStore("files");
        const r = value === undefined ? s.get(key) : s.put(value, key);
        t.oncomplete = () => { db.close(); yes(value === undefined ? r.result : value); };
        t.onerror = t.onabort = () => { db.close(); yes(undefined); };
      };
    } catch { yes(undefined); }
  });
}
// from: { aff, dic, headers } for a dictionary the app doesn't carry. The browser's cache is looked in first either way:
// a language used when it was still inside the app is there.
async function file(code, ext, from) {
  const url = `${base}${code}.${ext}.z`;
  let cache;
  try { cache = await caches.open("notes-dictionaries"); const hit = await cache.match(url); if (hit) return await unpack(hit); } catch { cache = null; }
  if (from) {
    const key = `${code}.${ext}`, have = await kept(key);
    if (have !== undefined) return have;
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 180_000);
    try {
      const r = await fetch(from[ext], { headers: from.headers, signal: stop.signal });
      if (!r.ok || /text\/html/.test(r.headers.get("content-type") ?? "")) throw new Error(`The ${code} dictionary couldn't be fetched (${r.status})`);
      const text = await r.text();
      await kept(key, text);
      return text;
    } finally { clearTimeout(t); }
  }
  const r = await fetch(url);
  // (a server answers a file it doesn't have with the page: not a dictionary)
  if (!r.ok || /text\/html/.test(r.headers.get("content-type") ?? "")) throw new Error(`The ${code} dictionary couldn't be read (${r.status})`);
  if (cache) try { await cache.put(url, r.clone()); } catch { /* full or not allowed: read again next time */ }
  return unpack(r);
}
// a packed file (gzip), or one a server or web view already unpacked on the way
async function unpack(r) {
  const b = new Uint8Array(await r.arrayBuffer());
  if (b[0] !== 0x1f || b[1] !== 0x8b) return new TextDecoder().decode(b);
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

// which dictionaries a word belongs to, by its alphabet: a word is only looked up in the dictionaries written in it
const SCRIPT = { he: "Hebrew", fa: "Arabic", ru: "Cyrillic", uk: "Cyrillic", bg: "Cyrillic", mk: "Cyrillic", sr: "Cyrillic", mn: "Cyrillic", el: "Greek", "el-polyton": "Greek", ka: "Georgian", hy: "Armenian", hyw: "Armenian", ko: "Hangul", ne: "Devanagari" };
// (Latin last: a word with a letter of another writing in it is that writing's)
const scriptOf = (w) => WRITINGS.find((s) => s !== "Latin" && new RegExp(`\\p{Script=${s}}`, "u").test(w)) ?? "Latin";
const fits = (code, w) => (SCRIPT[code] ?? "Latin") === scriptOf(w);

function correct(w) {
  const mine = spellers.size === 0 || personal.includes(w) || personal.includes(w.toLowerCase());
  if (mine) return true;
  let looked = false;
  for (const [code, { sp }] of spellers) {
    if (!fits(code, w)) continue;
    looked = true;
    if (sp.correct(w)) return true;
  }
  // a word no loaded dictionary covers (another alphabet) is left alone, and so is one a missing language might know
  return !looked || missing.some((code) => fits(code, w));
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.t === "load") {
      personal = m.words ?? [];
      base = m.base;
      wanted = m.langs.map((l) => l.code);
      for (const code of [...spellers.keys()]) if (!wanted.includes(code)) spellers.delete(code);
      // one that can't be had leaves the others at work
      await Promise.allSettled(m.langs.filter((l) => !spellers.has(l.code)).map(bring));
      missing = wanted.filter((code) => !spellers.has(code));
      self.postMessage({ t: "ready", id: m.id, langs: [...spellers.keys()], missing });
    } else if (m.t === "words") {
      personal = m.words ?? [];
      for (const { sp } of spellers.values()) for (const w of personal) sp.add(w);
      self.postMessage({ t: "ok", id: m.id });
    } else if (m.t === "check") {
      self.postMessage({ t: "checked", id: m.id, bad: m.words.filter((w) => !correct(w)) });
    } else if (m.t === "suggest") {
      const out = [];
      for (const [code, { sp }] of spellers) if (fits(code, m.word)) for (const s of sp.suggest(m.word)) if (!out.includes(s)) out.push(s);
      self.postMessage({ t: "suggested", id: m.id, list: out.slice(0, 6) });
    }
  } catch (err) {
    self.postMessage({ t: "error", id: m.id, message: String(err?.message ?? err) });
  }
};
