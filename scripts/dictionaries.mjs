// (R) The spelling dictionaries, part of the app itself: nothing is fetched from outside, and spelling works with no
// connection, on the phone's own account too. After the build, each dictionary of src/core/spell.js DICTS (the
// Hunspell "dictionary-*" packages, wooorm/dictionaries, installed as the app's build packages) is packed into
// <dist>/dictionaries/<code>.aff.z and <code>.dic.z (gzip, read in src/lib/spellWorker.js), with its licence beside
// it as <code>.license.txt. Packed here, so the app's download grows by the packed size only; nothing is read until
// a language is chosen, and the offline copy (vite.config.js) leaves them out.
//   node scripts/dictionaries.mjs [dist]
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.resolve(process.argv[2] ?? path.join(root, "dist"));
const spell = fs.readFileSync(path.join(root, "src/core/spell.js"), "utf8");
const list = spell.match(/export const DICTS = "([^"]+)"/)?.[1]?.split(" ") ?? [];
if (!list.length) throw new Error("No dictionaries named in src/core/spell.js (DICTS)");
const out = path.join(dist, "dictionaries");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
let raw = 0, packed = 0;
for (const x of list) {
  const [code, major] = x.split("@");
  const dir = path.join(root, "node_modules", `dictionary-${code}`);
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  if (version.split(".")[0] !== major) throw new Error(`dictionary-${code} is ${version}, src/core/spell.js wants ${major}.x`);
  for (const ext of ["aff", "dic"]) {
    const b = fs.readFileSync(path.join(dir, `index.${ext}`));
    const z = zlib.gzipSync(b, { level: 9 });
    fs.writeFileSync(path.join(out, `${code}.${ext}.z`), z);
    raw += b.length; packed += z.length;
  }
  const lic = fs.readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  if (lic) fs.copyFileSync(path.join(dir, lic), path.join(out, `${code}.license.txt`));
}
console.log(`dictionaries: ${list.length}, ${(raw / 1e6).toFixed(0)} MB → ${(packed / 1e6).toFixed(0)} MB packed`);
