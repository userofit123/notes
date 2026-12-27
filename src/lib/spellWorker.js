// (R) The spelling checker, off the page's thread so typing never waits on it. Dictionaries are fetched when first
// needed, straight from the public npm dictionary packages (wooorm/dictionaries, Hunspell files), and kept in the
// browser's cache so they work offline after that; none is part of Notes itself.
import nspell from "nspell";

const CDN = "https://cdn.jsdelivr.net/npm/";
const spellers = new Map(); // code → { sp, rtl }
let personal = [];

let from = { url: null };
async function file(pkg, name) {
  const key = `${CDN}${pkg}/${name}`; // kept under one name wherever it came from
  let cache = null;
  try { cache = await caches.open("notes-dictionaries"); const hit = await cache.match(key); if (hit) return await hit.text(); } catch { cache = null; }
  // from your Notes server when there is one (it fetched the file once and keeps it), else from the package site
  const r = from.url ? await fetch(`${from.url}?pkg=${encodeURIComponent(pkg)}&file=${encodeURIComponent(name)}`, { headers: from.headers ?? {} }) : await fetch(key);
  if (!r.ok) throw new Error(`The ${pkg.split("@")[0]} dictionary couldn't be fetched (${r.status})`);
  if (cache) try { await cache.put(key, r.clone()); } catch { /* full or not allowed: fetched again next time */ }
  return r.text();
}

// which dictionaries a word belongs to, by its alphabet: a word is only looked up in the dictionaries written in it
const SCRIPT = { he: "Hebrew", fa: "Arabic", ru: "Cyrillic", uk: "Cyrillic", bg: "Cyrillic", mk: "Cyrillic", sr: "Cyrillic", mn: "Cyrillic", el: "Greek", "el-polyton": "Greek", ka: "Georgian", hy: "Armenian", hyw: "Armenian", ko: "Hangul", ne: "Devanagari" };
const scriptOf = (w) => { for (const s of ["Hebrew", "Arabic", "Cyrillic", "Greek", "Georgian", "Armenian", "Hangul", "Devanagari"]) if (new RegExp(`\\p{Script=${s}}`, "u").test(w)) return s; return "Latin"; };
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
      from = m.from ?? { url: null };
      for (const code of [...spellers.keys()]) if (!m.langs.some((l) => l.code === code)) spellers.delete(code);
      for (const l of m.langs) {
        if (spellers.has(l.code)) continue;
        const [aff, dic] = await Promise.all([file(l.pkg, "index.aff"), file(l.pkg, "index.dic")]);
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
