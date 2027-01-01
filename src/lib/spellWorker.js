// (R) The spelling checker, off the page's thread so typing never waits on it. The dictionaries are part of the app
// (the Hunspell "dictionary-*" packages, wooorm/dictionaries, packed at build time by scripts/dictionaries.mjs into
// dictionaries/<code>.aff.z and .dic.z beside the page): nothing is fetched from outside, and each is read only when
// its language is chosen, then kept in the browser's cache.
import nspell from "nspell";
import { WRITINGS } from "./writings.js";

const spellers = new Map(); // code → { sp, rtl }
let personal = [];

let base = null; // the app's dictionaries folder (a URL), from the page
async function file(code, ext) {
  const url = `${base}${code}.${ext}.z`;
  let cache;
  try { cache = await caches.open("notes-dictionaries"); const hit = await cache.match(url); if (hit) return await unpack(hit); } catch { cache = null; }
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
  return !looked; // a word no loaded dictionary covers (another alphabet) is left alone
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.t === "load") {
      personal = m.words ?? [];
      base = m.base;
      for (const code of [...spellers.keys()]) if (!m.langs.some((l) => l.code === code)) spellers.delete(code);
      for (const l of m.langs) {
        if (spellers.has(l.code)) continue;
        const [aff, dic] = await Promise.all([file(l.code, "aff"), file(l.code, "dic")]);
        const sp = nspell(aff, dic);
        for (const w of personal) sp.add(w);
        spellers.set(l.code, { sp });
      }
      self.postMessage({ t: "ready", id: m.id, langs: [...spellers.keys()] });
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
