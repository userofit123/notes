// (R) Spelling dictionaries that aren't inside the app (only the common ones are: src/core/spell.js BUNDLED), and every
// one for Notes apps from before 0.1.27. Served from the app's own copy when it has it (<web>/dictionaries/, packed by
// scripts/dictionaries.mjs), else fetched from GitHub the first time someone picks the language, and kept in
// DATA_DIR/dictionaries/ for every device. Only those packages' two files can be asked for, so this can't be used to
// read or fetch anything else.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { safeFetch } from "./net.js";
import { dictionaryUrl } from "./dictionarySource.js";

const PKG = /^dictionary-([a-z]{2,3}(?:-[a-z]{2,8})?)@\d{1,2}\.\d{1,2}\.\d{1,2}$/;
const FILES = { "index.aff": "aff", "index.dic": "dic" };

// (the largest dictionary is 38 MB; it travels packed)
const MAX = 45_000_000, TIME = 120_000;

export function createDictionaries(webDir, dataDir, { fetcher = safeFetch } = {}) {
  const inApp = path.join(webDir, "dictionaries"), kept = path.join(dataDir, "dictionaries");
  const packedAt = (dir, name) => fs.promises.readFile(path.join(dir, name)).catch(() => null);
  const asking = new Map(); // name → the one fetch under way, which everyone asking for it waits on
  async function fetched(code, ext) {
    const r = await fetcher(dictionaryUrl(code, ext), { max: MAX, time: TIME });
    if (r.status !== 200) throw Object.assign(new Error("not there"), { status: r.status });
    const packed = zlib.gzipSync(r.body), file = path.join(kept, `${code}.${ext}.z`);
    // (kept whole or not at all; a disk that can't take it still answers this time)
    try { await fs.promises.mkdir(kept, { recursive: true }); await fs.promises.writeFile(file + ".part", packed); await fs.promises.rename(file + ".part", file); } catch (e) { console.warn(`Notes: couldn't keep the ${code} dictionary: ${e.message}`); }
    return packed;
  }
  return {
    "GET /api/dictionary": async (req, res, url, send) => {
      const m = PKG.exec(url.searchParams.get("pkg") ?? ""), ext = FILES[url.searchParams.get("file") ?? ""];
      if (!m || !ext) return send(res, 400, { error: "no-such-dictionary" });
      const name = `${m[1]}.${ext}.z`;
      let packed = (await packedAt(inApp, name)) ?? (await packedAt(kept, name));
      if (!packed) {
        if (!asking.has(name)) asking.set(name, fetched(m[1], ext).finally(() => asking.delete(name)));
        try { packed = await asking.get(name); } catch (e) {
          return e.status === 404 ? send(res, 404, { error: "no-such-dictionary" }) : send(res, 502, { error: "dictionary-unreachable" });
        }
      }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" });
      res.end(zlib.gunzipSync(packed));
    },
  };
}
