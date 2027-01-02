// What people install: the release and its files, the server's image, the licenses that go with every copy, and the
// server's settings as the README lists them.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { textOf, licenses } from "../scripts/licenses.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "notes-pack-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

// the release workflow, as text: one job, and one step's script
const flow = read(".github/workflows/release.yml");
const job = (name) => new RegExp(`\\n {2}${name}:\\n([\\s\\S]*?)(?=\\n {2}\\w+:\\n|$)`).exec(flow)?.[1] ?? "";
const script = (name) => { const s = flow.split(`- name: ${name}\n`)[1]; return s.split(/run: \|\n/)[1].split("\n").reduce((o, l) => { if (!o.end && (/^ {10}/.test(l) || !l.trim())) o.lines.push(l.slice(10)); else o.end = true; return o; }, { lines: [], end: false }).lines.join("\n"); };

test("a release is a draft until every app is built and attached, and one last job publishes it", () => {
  assert.match(job("web"), /gh release create "\$TAG" [^\n]*--draft/);
  const last = job("publish");
  assert.match(last, /needs: \[web, touch, desktop, android\]/);
  // (the touch checks run beside the web job, in shares: nothing else is built or published when one fails)
  for (const name of ["desktop", "android"]) assert.match(job(name), /needs: \[web, touch\]/);
  assert.match(job("touch"), /share: \[1, 2, 3, 4\][\s\S]*TOUCH_RUN: "\$\{\{ matrix\.share \}\}\/4"/, "every share is run");
  assert.match(last, /gh release edit "\$TAG" --draft=false --latest="\$latest"/);
  assert.match(last, /concurrency:\n {6}group: release-publish\n/, "two versions don't pick the latest at once");
  assert.ok(last.indexOf("Every file is there") < last.indexOf("--draft=false"), "looked at first");
  assert.equal(flow.match(/gh release create/g).length, 1);
  assert.equal(flow.match(/--draft=false/g).length, 1);
  assert.match(flow, /\nconcurrency:\n {2}group: release-/, "two tries of one version never mix their files");
});

// The step scripts themselves, with a stand-in for GitHub's gh: it answers from files and writes down what it's told
function runStep(t, name, { assets = [], lists = {}, releases = [], refs = [], tagObjects = {} } = {}) {
  const d = tmp(t), log = path.join(d, "log");
  fs.writeFileSync(path.join(d, "assets"), assets.map((a) => a + "\n").join(""));
  fs.writeFileSync(path.join(d, "releases.json"), JSON.stringify(releases));
  fs.writeFileSync(path.join(d, "refs.json"), JSON.stringify(refs));
  fs.writeFileSync(path.join(d, "tags.json"), JSON.stringify(tagObjects));
  fs.mkdirSync(path.join(d, "src")); for (const [f, s] of Object.entries(lists)) fs.writeFileSync(path.join(d, "src", f), s);
  fs.writeFileSync(path.join(d, "gh"), `#!/bin/bash
echo "$*" >> "${log}"
case "$1 $2" in
  "release view") case "$*" in *assets*) cat "${d}/assets" ;; *) jq --arg t "$3" '.[] | select(.tag_name == $t) | {isDraft: .draft, targetCommitish: (.target // "abc")}' "${d}/releases.json" | jq -r "\${@: -1}" ;; esac ;;
  "release download") mkdir -p lists; cp "${d}"/src/* lists/ ;;
  api*) case "$*" in
    *DELETE*) ;;
    *matching-refs*) jq -r "\${@: -1}" "${d}/refs.json" ;;
    */git/tags/*) jq --arg s "\${2##*/}" '.[$s]' "${d}/tags.json" | jq -r "\${@: -1}" ;;
    *) jq -r "\${@: -1}" "${d}/releases.json" ;;
  esac ;;
esac
`, { mode: 0o755 });
  // (the stand-in under gh's own name inside the script, whatever PATH a shell's start-up files set: never the real one)
  const r = spawnSync("bash", ["--norc", "--noprofile", "-eo", "pipefail", "-c", `gh() { "${d}/gh" "$@"; }\n${script(name)}`], { cwd: d, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: `${d}:${process.env.PATH}`, TAG: "v1.2.3", GITHUB_SHA: "abc", GITHUB_REPOSITORY: "o/r" } });
  return { code: r.status, out: r.stdout + r.stderr, asked: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "" };
}
const noTools = ["bash", "jq"].some((c) => spawnSync(c, ["--version"]).error) && "needs bash and jq";

test("a release with a file missing is never published", { skip: noTools }, (t) => {
  const assets = ["notes-web-1.2.3.zip", "latest.yml", "latest-linux.yml", "android-latest.json", "notes-1.2.3.apk", "Notes-1.2.3.AppImage", "notes-desktop_1.2.3_amd64.deb", "notes-desktop-1.2.3.x86_64.rpm", "Notes-Setup-1.2.3.exe"];
  const lists = { "latest.yml": "version: 1.2.3\nfiles:\n  - url: Notes-Setup-1.2.3.exe\n    sha512: x\npath: Notes-Setup-1.2.3.exe\n", "latest-linux.yml": "version: 1.2.3\nfiles:\n  - url: Notes-1.2.3.AppImage\n    sha512: x\n  - url: notes-desktop_1.2.3_amd64.deb\npath: Notes-1.2.3.AppImage\n",
    "android-latest.json": '{"version":"1.2.3","url":"https://github.com/o/r/releases/download/v1.2.3/notes-1.2.3.apk"}' };
  const all = runStep(t, "Every file is there", { assets, lists });
  assert.equal(all.code, 0, all.out);
  for (const gone of assets) assert.notEqual(runStep(t, "Every file is there", { assets: assets.filter((a) => a !== gone), lists }).code, 0, `without ${gone}`);
  // a list that names another file than the one attached: an installed app would look for it in vain
  assert.notEqual(runStep(t, "Every file is there", { assets, lists: { ...lists, "latest-linux.yml": "files:\n  - url: Notes-9.9.9.AppImage\n" } }).code, 0);
});

test("a failed release can be tried again; one that is out is never changed", { skip: noTools }, (t) => {
  const out = [{ id: 1, tag_name: "v1.2.3", draft: false }], draft = [{ id: 7, tag_name: "v1.2.3", draft: true }, { id: 8, tag_name: "v1.2.4", draft: true }];
  assert.notEqual(runStep(t, "This version isn't out yet", { releases: out }).code, 0);
  assert.equal(runStep(t, "This version isn't out yet", { releases: draft }).code, 0);
  assert.equal(runStep(t, "This version isn't out yet").code, 0);
  const again = runStep(t, "Create the release as a draft, with the web app", { releases: draft });
  assert.equal(again.code, 0, again.out);
  assert.match(again.asked, /-X DELETE repos\/o\/r\/releases\/7\n/, "the unfinished one goes");
  assert.doesNotMatch(again.asked, /releases\/[18]\n/, "and no other");
  assert.match(again.asked, /release create v1\.2\.3 .*--draft/);
  for (const s of ["Upload the installers", "Upload the APK"]) {
    const late = runStep(t, s, { releases: out });
    assert.notEqual(late.code, 0, s); assert.doesNotMatch(late.asked, /release upload/, s);
    assert.match(runStep(t, s, { releases: draft }).asked, /release upload v1\.2\.3/, s);
  }
});

test("a tag that is there already has to name the commit being built", { skip: noTools }, (t) => {
  const step = (refs, tagObjects) => runStep(t, "This version isn't out yet", { refs, tagObjects });
  const ref = (type, sha, name = "v1.2.3") => ({ ref: "refs/tags/" + name, object: { type, sha } });
  const on = step([ref("commit", "abc")]);
  assert.equal(on.code, 0, on.out);
  const behind = step([ref("commit", "old")]);
  assert.notEqual(behind.code, 0);
  assert.match(behind.out, /::error::The tag v1\.2\.3 is on another commit/);
  // an annotated tag, and a tag of that tag: the commit under them counts
  const objects = { t1: { object: { type: "commit", sha: "abc" } }, t2: { object: { type: "tag", sha: "t1" } }, t3: { object: { type: "commit", sha: "old" } } };
  for (const sha of ["t1", "t2"]) { const r = step([ref("tag", sha)], objects); assert.equal(r.code, 0, r.out); }
  assert.notEqual(step([ref("tag", "t3")], objects).code, 0);
  // GitHub also answers with longer names that start the same
  assert.equal(step([ref("commit", "old", "v1.2.30")]).code, 0);
});

test("a run of an older commit never adds to, or publishes, a newer draft", { skip: noTools }, (t) => {
  const newer = [{ id: 7, tag_name: "v1.2.3", draft: true, target: "newer" }];
  for (const s of ["Upload the installers", "Upload the APK", "Publish the release"]) {
    const r = runStep(t, s, { releases: newer });
    assert.notEqual(r.code, 0, s);
    assert.doesNotMatch(r.asked, /release (upload|edit)/, s);
  }
});

test("\"latest\" goes only to the highest version", { skip: noTools }, (t) => {
  const publish = (...others) => {
    const r = runStep(t, "Publish the release", { releases: [{ id: 7, tag_name: "v1.2.3", draft: true }, ...others.map(([tag_name, draft = false], i) => ({ id: i + 1, tag_name, draft }))] });
    assert.equal(r.code, 0, r.out);
    return /release edit v1\.2\.3 --draft=false --latest=(\w+)/.exec(r.asked)?.[1];
  };
  assert.equal(publish(), "true", "the first release");
  assert.equal(publish(["v1.2.2"], ["v0.9.0"]), "true");
  assert.equal(publish(["v1.2.10"]), "false", "1.2.10 is higher than 1.2.3");
  assert.equal(publish(["v1.3.0"], ["v1.2.2"]), "false");
  assert.equal(publish(["v2.0.0", true]), "true", "a draft isn't out");
});

test("every package in a build, and every dictionary, has its license text, or the build stops", (t) => {
  const d = tmp(t), pkg = (name, files) => { const p = path.join(d, "node_modules", name); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, "package.json"), JSON.stringify({ name, version: "1.0.0", license: "MIT" })); for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(p, f), s); return p; };
  const good = pkg("good", { LICENSE: "Good's own words" }), styled = pkg("styled", { "license.md": "Styled's own words" }), bare = pkg("bare", { "license.js": "code" });
  const build = (ids, also = []) => { const made = licenses(also); let text = null; const ctx = { getModuleIds: () => ids, emitFile: (f) => { assert.equal(f.fileName, "licenses.txt"); text = f.source; } };
    made.worker.generateBundle.call({ getModuleIds: () => [path.join(styled, "w.js")] }, {}, {}); made.page.generateBundle.handler.call(ctx, {}, { "a.woff2": { originalFileNames: [path.join(good, "a.woff2")] } }); return text; };
  const text = build([path.join(root, "src/main.js")]);
  for (const s of ["Good's own words", "Styled's own words", "PolyForm Noncommercial"]) assert.ok(text.includes(s), s);
  assert.throws(() => build([path.join(bare, "x.js") + "?v=1"]), /bare has no license text/);
  for (const l of fs.readdirSync(path.join(root, "node_modules")).filter((n) => n.startsWith("dictionary-"))) assert.ok(textOf(path.join(root, "node_modules", l)).length > 100, l);
});

test("the README lists every setting the server reads", () => {
  const inside = ["NOTES_IN_CONTAINER", "WEB_DIR"]; // (set by the image and the desktop app themselves)
  const names = new Set(fs.readdirSync(path.join(root, "server")).filter((f) => f.endsWith(".js")).flatMap((f) => [...read(`server/${f}`).matchAll(/process\.env\.([A-Z][A-Z_]+)/g)].map((m) => m[1])));
  assert.ok(names.size > 10);
  const table = read("README.md").split("### Settings")[1].split("\n### ")[0];
  for (const n of names) if (!inside.includes(n)) assert.ok(table.includes(`| \`${n}\` |`), n);
});
