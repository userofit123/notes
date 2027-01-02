// Build, release, CI and libraries (best-practice audit BP-6, BP-15, BP-19, BP-21, BP-22, BP-24; security audit L-9,
// L-10). Each of these failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const lock = JSON.parse(read("package-lock.json")), pkg = JSON.parse(read("package.json"));
const older = (v, than) => { const a = v.split(".").map(Number), b = than.split(".").map(Number); for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

test("BP-24 / L-10: every copy of KaTeX (the app's and the diagrams') is past the prototype-pollution advisory", () => {
  const copies = Object.entries(lock.packages).filter(([k]) => k.endsWith("node_modules/katex")).map(([k, v]) => [k, v.version]);
  assert.ok(copies.length >= 1);
  for (const [where, v] of copies) assert.ok(!older(v, "0.18.2"), `${where} is ${v} (GHSA-238p-pmpm-9mq7: fixed from 0.18.2)`);
});

test("BP-19 / L-9: the screen checks use the Playwright in the lockfile, not whatever 1.x is newest", () => {
  assert.match(pkg.devDependencies?.playwright ?? "", /^\d+\.\d+\.\d+$/, "an exact version in devDependencies");
  for (const f of fs.readdirSync(path.join(root, ".github/workflows"))) assert.doesNotMatch(read(`.github/workflows/${f}`), /npm i(nstall)? [^\n]*playwright@/, f);
});

test("BP-6: Checks runs on every push to main and on pull requests", () => {
  const on = read(".github/workflows/checks.yml").split(/\njobs:/)[0];
  assert.match(on, /\n {2}push:\s*\n\s+branches: \[main\]/);
  assert.match(on, /\n {2}pull_request:/);
  assert.ok(fs.existsSync(path.join(root, ".github/dependabot.yml")), "library updates are offered (Dependabot)");
});

test("BP-16: the code is linted and type-checked on every push, the server and the app with its screens", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.scripts?.lint, "eslint .");
  assert.equal(pkg.scripts?.typecheck, "node scripts/typecheck.mjs");
  for (const d of ["eslint", "@eslint/js", "eslint-plugin-vue", "typescript"]) assert.ok(pkg.devDependencies?.[d], d);
  assert.ok(fs.existsSync(path.join(root, "eslint.config.js")) && fs.existsSync(path.join(root, "jsconfig.json")));
  assert.match(JSON.parse(read("jsconfig.json").replace(/^\s*"\/\/".*$/m, "")).include.join(), /server/);
  assert.match(read("scripts/typecheck.mjs"), /run\("jsconfig\.json"\)/); assert.match(read("scripts/typecheck.mjs"), /extends: "\.\.\/src\/jsconfig\.json"/);
  assert.match(JSON.parse(read("src/jsconfig.json").replace(/^\s*"\/\/".*$/m, "")).include.join(), /\*\*\/\*\.js/);
  assert.doesNotMatch(read("eslint.config.js"), /"warn"/, "a mistake fails the check, in the screens too");
  assert.match(read(".github/workflows/checks.yml"), /run: npm run lint && npm run typecheck/);
});

test("BP-18: the touch gate fails a tap that didn't work, and waits for the page as well as for a time", () => {
  const t = read("e2e/touch.cjs");
  const quiet = t.match(/\.(tap|click|dblclick|hover|fill|press|check|focus|selectOption|waitForFunction|waitForSelector)\((?:[^()]|\([^()]*\))*\)\.catch\(\(\) => \{\}\)/g) ?? [];
  assert.deepEqual(quiet, [], "no step's failure passed over");
  assert.match(t, /\.catch\(missed\(\)\)/);
  const fixed = t.split("\n").filter((l) => /(?<![\w.])sleep\((2[5-9]\d|[3-9]\d\d|\d{4,})\)/.test(l) && !/on purpose/.test(l));
  assert.deepEqual(fixed, [], "a long fixed wait is either calm(), or says why it is timed on purpose");
  assert.match(t, /async function calm\(ms\)/);
  assert.match(t, /addInitScript\(QUIET\)/);
});

test("BP-21: a release never publishes a debug Android app unless that is asked for", () => {
  const r = read(".github/workflows/release.yml");
  const step = r.slice(r.indexOf("name: Build the APK"), r.indexOf("name: Upload the APK"));
  assert.match(step, /exit 1/, "no signing secrets: the release stops");
  assert.match(step, /DEBUG_APK" != "true"/);
  assert.match(r, /debug_apk:[\s\S]*?default: false/);
});

test("BP-22: Android version codes keep growing past patch 99, and stay above the ones already out", () => {
  const g = read("android/android/app/build.gradle");
  const f = /versionCode (parts\[0\] \* \d+ \+ parts\[1\] \* \d+ \+ parts\[2\])/.exec(g)?.[1];
  assert.ok(f, "the formula");
  const code = (v) => { const parts = v.split(".").map(Number); return Function("parts", `return ${f}`)(parts); };
  assert.ok(code("0.1.100") < code("0.2.0"), "0.1.100 comes before 0.2.0");
  assert.ok(code("0.9.999") < code("1.0.0"));
  assert.ok(code("0.1.25") > 124, "above 0.1.24's code (124 with the old formula), so it installs over it");
});

test("BP-15: libraries the app imports are declared, and dead files are gone", () => {
  for (const p of ["@tiptap/extension-paragraph", "@tiptap/extension-heading"]) assert.ok(pkg.dependencies?.[p] || pkg.devDependencies?.[p], p);
  for (const f of ["src/lib/keys.js", "src/lib/touchHold.js"]) assert.ok(!fs.existsSync(path.join(root, f)), f);
});

test("L-10: the desktop app's updater uses a semver without the range-parsing advisory", () => {
  const d = JSON.parse(read("desktop/package-lock.json")).packages;
  const v = (d["node_modules/electron-updater/node_modules/semver"] ?? d["node_modules/semver"]).version;
  assert.ok(!older(v, "7.8.6"), `semver ${v} (GHSA-rfgr-cjwv-66j6)`);
});

test("L-13: the server image is built from one exact base image, and newer ones are offered", () => {
  for (const line of read("Dockerfile").split("\n").filter((l) => l.startsWith("FROM "))) assert.match(line, /@sha256:[0-9a-f]{64}/, line);
  assert.match(read(".github/dependabot.yml"), /package-ecosystem: docker/);
});
