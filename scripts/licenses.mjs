// The licenses of what Notes is made with. Most ask for their text to come with every copy, so each build carries them in
// one file, licenses.txt beside the page (Settings > About shows it). The web build writes it from the packages it really
// takes in (vite.config.js: licenses()); the desktop and Android apps add the packages of their own (desktop/prepare.mjs,
// android/prepare-web.mjs: addLicenses). The text is in the package's folder, or at the end of its readme. A package without one stops the build: its text then goes by hand into
// licenses/<package>.txt. The spelling dictionaries have theirs beside them (scripts/dictionaries.mjs).
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
export const byHand = (name) => path.join(root, "licenses", `${name.replace("/", "-")}.txt`);
// what some packages carry inside them without saying so in a file of their own
const INSIDE = { "foliate-js": ["fflate", "zip.js"], "libarchive.js": ["libarchive"] };
const LICENSE = /^(licen[cs]e|copying|notice)([._-][^/]*)?$/i, CODE = /\.(m?js|cjs|ts|json|map)$/i;
const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n?/g, "\n").trim();

// A package's license texts: every one in its folder, as some keep a part's own beside that part
export function textOf(dir) {
  const { name } = JSON.parse(read(path.join(dir, "package.json")));
  const files = fs.readdirSync(dir, { recursive: true }).map(String)
    .filter((f) => !f.split(path.sep).includes("node_modules") && LICENSE.test(path.basename(f)) && !CODE.test(f) && fs.statSync(path.join(dir, f)).isFile()).sort();
  // (its own first; a part's alone isn't the package's)
  const own = [];
  if (!files.some((f) => !f.includes(path.sep))) {
    const readme = fs.readdirSync(dir).find((f) => /^readme(\.\w+)?$/i.test(f));
    const said = readme && /\n#+ *licen[cs]e *\n([\s\S]*)$/i.exec(read(path.join(dir, readme)))?.[1];
    if (fs.existsSync(byHand(name))) own.push(read(byHand(name)));
    else if (said && /Permission is hereby granted/.test(said)) own.push(said.trim());
    else throw new Error(`${name} has no license text: put it in licenses/${path.basename(byHand(name))}`);
  }
  return [...own, ...files.map((f) => read(path.join(dir, f)))].join("\n\n");
}
const LINE = "=".repeat(36); // (fits a phone's width)
// one part for each text, under the names of all that share it
function parts(dirs, extra = []) {
  const same = new Map();
  const add = (name, text) => same.set(text, [...(same.get(text) ?? []), name]);
  for (const dir of dirs) {
    const { name, version, license } = JSON.parse(read(path.join(dir, "package.json")));
    add(`${name} ${version}${typeof license === "string" ? ` (${license})` : ""}`, textOf(dir));
    for (const x of INSIDE[name] ?? []) add(`${x} (in ${name})`, read(byHand(x)));
  }
  for (const x of extra) add(x, read(byHand(x)));
  return [...same].map(([text, names]) => [[...new Set(names)].sort().join("\n"), text]).sort((a, b) => a[0].localeCompare(b[0], "en"))
    .map(([names, text]) => `${LINE}\n${names}\n${LINE}\n\n${text}\n`).join("\n");
}
export const addLicenses = (file, dirs, extra) => fs.appendFileSync(file, "\n" + parts(dirs, extra));

// The folder of the package a module is from (the innermost node_modules), or null for Notes' own
function packageOf(id) {
  const m = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id.replace(/^\0/, "").split("?")[0]);
  return m && fs.existsSync(path.join(m[1], "package.json")) ? m[1] : null;
}
// For Vite: `page` and `worker` note the packages of the page and of its workers (built on their own); `page` writes the
// file. also: files a build takes in some other way.
export function licenses(also = []) {
  const dirs = new Set(also.map(packageOf));
  // (a font comes in through a style sheet: it isn't a module, only a file of the build)
  const see = (ctx, bundle) => {
    const ids = [...ctx.getModuleIds(), ...Object.values(bundle).flatMap((f) => (f.originalFileNames ?? []).map((o) => path.resolve(root, o)))];
    for (const id of ids) { const d = packageOf(id); if (d) dirs.add(d); }
  };
  return {
    worker: { name: "notes-licenses-worker", generateBundle(_, bundle) { see(this, bundle); } },
    page: {
      name: "notes-licenses", apply: "build",
      generateBundle: { order: "post", handler(_, bundle) {
        see(this, bundle);
        const intro = "Notes is made with the font and the libraries below, each under its own license. " +
          "The spelling dictionaries have theirs beside them, in dictionaries/<language>.license.txt.\n\n";
        this.emitFile({ type: "asset", fileName: "licenses.txt", source: `${intro}${LINE}\nNotes\n${LINE}\n\n${read(path.join(root, "LICENSE"))}\n\n${parts(dirs)}` });
      } },
    },
  };
}
