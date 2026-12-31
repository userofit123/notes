// (R) Spelling dictionaries for Notes apps from before 0.1.27, which ask the server for them: served from the app's
// own copy (scripts/dictionaries.mjs packs them into <web>/dictionaries/<code>.aff.z and .dic.z), never fetched from
// outside. Newer apps read that copy beside the page themselves (src/lib/spellWorker.js). Only those packages' two
// files can be asked for, so this can't be used to read anything else.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const PKG = /^dictionary-([a-z]{2,3}(?:-[a-z]{2,8})?)@\d{1,2}\.\d{1,2}\.\d{1,2}$/;
const FILES = { "index.aff": "aff", "index.dic": "dic" };

export function createDictionaries(webDir) {
  const home = path.join(webDir, "dictionaries");
  return {
    "GET /api/dictionary": async (req, res, url, send) => {
      const m = PKG.exec(url.searchParams.get("pkg") ?? ""), ext = FILES[url.searchParams.get("file") ?? ""];
      if (!m || !ext) return send(res, 400, { error: "no-such-dictionary" });
      let packed;
      try { packed = await fs.promises.readFile(path.join(home, `${m[1]}.${ext}.z`)); } catch { return send(res, 404, { error: "no-such-dictionary" }); }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" });
      res.end(zlib.gunzipSync(packed));
    },
  };
}
