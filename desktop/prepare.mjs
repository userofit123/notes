// Gathers what the packaged app carries next to Electron (build/, see "extraResources" in package.json):
//  build/web      the Notes page (the root's `vite build`; NOTES_WEB=<folder> to take it from elsewhere)
//  build/server   the server, so the app can keep notes on this computer. It needs no packages beyond Node's own.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { addLicenses } from "../scripts/licenses.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const out = path.join(here, "build");
const web = path.resolve(process.env.NOTES_WEB ?? path.join(root, "dist"));
if (!fs.existsSync(path.join(web, "index.html"))) {
  console.error(`No build of the page in ${web}. Run \`npm run build\` at the repository's root first.`);
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
// (R) with the spelling dictionaries: the desktop app checks spelling with them too (src/core/spell.js), and fetches nothing
fs.cpSync(web, path.join(out, "web"), { recursive: true });
// the app's own packages, and the ones they bring
const own = new Set();
function bring(from) {
  for (const d of Object.keys(JSON.parse(fs.readFileSync(path.join(from, "package.json"), "utf8")).dependencies ?? {})) {
    const dir = createRequire(path.join(from, "x.js")).resolve.paths("x").map((p) => path.join(p, d)).find((p) => fs.existsSync(path.join(p, "package.json")));
    if (!dir) throw new Error(`${d} isn't installed: run \`npm install\` in desktop/ first.`);
    if (!own.has(dir)) { own.add(dir); bring(dir); }
  }
}
bring(here);
addLicenses(path.join(out, "web", "licenses.txt"), own);
fs.cpSync(path.join(root, "server"), path.join(out, "server", "server"), { recursive: true });
// The server's files are ES modules.
fs.writeFileSync(path.join(out, "server", "package.json"), JSON.stringify({ type: "module", private: true }, null, 2) + "\n");
console.log(`Ready in ${out}`);
