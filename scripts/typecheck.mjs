// npm run typecheck: reads the code's types, and fails on a mistake: a name that doesn't exist, a wrong argument, a function
// that isn't there any more. First the server (jsconfig.json), then the app (src/jsconfig.json), its screens too: tsc can't
// read a .vue file, so each one's script is put in a file of its own for it, on the same lines, in a folder that goes again
// when it's done. (What a template names is checked by the linter: eslint.config.js, vue/no-undef-properties.)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parse } from "vue/compiler-sfc";

const root = path.resolve(import.meta.dirname, ".."), tsc = path.join(root, "node_modules", "typescript", "bin", "tsc");
const run = (config) => spawnSync(process.execPath, [tsc, "-p", config, "--pretty", "false"], { cwd: root, encoding: "utf8" });

const server = run("jsconfig.json");
process.stdout.write(server.stdout + server.stderr);

const at = fs.mkdtempSync(path.join(root, ".types-"));
let app;
try {
  for (const f of fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((x) => x.endsWith(".vue"))) {
    const { descriptor: d } = parse(fs.readFileSync(path.join(root, "src", f), "utf8"), { sourceMap: false }), lines = [];
    for (const s of [d.script, d.scriptSetup]) if (s) s.content.split("\n").forEach((l, i) => { const n = s.loc.start.line - 1 + i; lines[n] = (lines[n] ?? "") + l; });
    fs.mkdirSync(path.dirname(path.join(at, f)), { recursive: true });
    fs.writeFileSync(path.join(at, f + ".js"), `${Array.from(lines, (l) => l ?? "").join("\n")}\nexport default /** @type {import("vue").Component} */ ({});\n`);
  }
  // (rootDirs: a script finds what it imports in src, and src finds the scripts here)
  fs.writeFileSync(path.join(at, "tsconfig.json"), JSON.stringify({ extends: "../src/jsconfig.json", compilerOptions: { rootDirs: ["../src", "."] }, include: ["../src/**/*.js", "../src/**/*.d.ts", "./**/*.js"] }));
  app = run(path.join(at, "tsconfig.json"));
  process.stdout.write((app.stdout + app.stderr).replaceAll(path.basename(at) + "/", "src/").replaceAll(".vue.js", ".vue"));
} finally { fs.rmSync(at, { recursive: true, force: true }); }
process.exitCode = server.status || app.status ? 1 : 0;
