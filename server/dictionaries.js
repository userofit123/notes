// (coordinator) Spelling dictionaries, from your own Notes server: the first device that asks for one makes the server
// fetch it once from the public package site (the Hunspell "dictionary-*" packages on jsDelivr) and keep it in the data
// folder; every device then gets it from here, and keeps it for offline use. Only those packages' two files can be
// asked for, so this can't be used to fetch anything else.
import fs from "node:fs";
import path from "node:path";
import { safeFetch } from "./net.js";

const PKG = /^dictionary-[a-z]{2,3}(-[a-z]{2,8})?@\d{1,2}\.\d{1,2}\.\d{1,2}$/;
const FILES = new Set(["index.aff", "index.dic"]);
const CDN = "https://cdn.jsdelivr.net/npm/";

export function createDictionaries(dataDir, { fetcher = safeFetch } = {}) {
  const home = path.join(dataDir, "dictionaries");
  const busy = new Map();
  function get(pkg, file) {
    const f = path.join(home, pkg.replace("@", "_"), file);
    if (fs.existsSync(f)) return Promise.resolve(f);
    if (!busy.has(f)) busy.set(f, (async () => {
      const r = await fetcher(CDN + pkg + "/" + file, { max: 16_000_000, publicOnly: true });
      if (r.status !== 200) throw Object.assign(new Error(`the package site answered ${r.status}`), { status: 502 });
      fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
      const tmp = f + ".part";
      fs.writeFileSync(tmp, r.body);
      fs.renameSync(tmp, f);
      return f;
    })().finally(() => busy.delete(f)));
    return busy.get(f);
  }
  return {
    "GET /api/dictionary": async (req, res, url, send) => {
      const pkg = url.searchParams.get("pkg") ?? "", file = url.searchParams.get("file") ?? "";
      if (!PKG.test(pkg) || !FILES.has(file)) return send(res, 400, { error: "no-such-dictionary" });
      let f;
      try { f = await get(pkg, file); } catch (e) { console.warn(`Notes: the ${pkg} dictionary couldn't be fetched: ${e.message}`); return send(res, 502, { error: "dictionary-unavailable" }); }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" });
      fs.createReadStream(f).on("error", () => res.destroy()).pipe(res);
    },
  };
}
