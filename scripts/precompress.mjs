// After the build: each of the app's text files (scripts, styles, the page, icons as SVG) gets a packed copy beside it,
// file.br and file.gz, which the server sends as they are (server/index.js). Packed once here, at the best setting,
// instead of on the server while people wait. Run by `npm run build`.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const dir = path.resolve(process.argv[2] ?? "dist");
const PACKS = new Set([".html", ".js", ".mjs", ".css", ".svg", ".json", ".webmanifest", ".txt", ".map"]);
let n = 0, before = 0, after = 0;
for (const rel of fs.readdirSync(dir, { recursive: true })) {
  const f = path.join(dir, rel);
  if (!PACKS.has(path.extname(f)) || !fs.statSync(f).isFile()) continue;
  const raw = fs.readFileSync(f);
  if (raw.length <= 1024) continue;
  const br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
  fs.writeFileSync(f + ".br", br);
  fs.writeFileSync(f + ".gz", zlib.gzipSync(raw, { level: 9 }));
  n++; before += raw.length; after += br.length;
}
console.log(`precompress: ${n} files, ${(before / 1e6).toFixed(1)} MB → ${(after / 1e6).toFixed(1)} MB (brotli)`);
