// (R's decisions, 2026-12-30) No code signing (it costs money): the README says what the first start of an unsigned
// installer asks. No Mac build (there's no Mac to test it on): nothing builds or uploads one, so a release no longer
// shows it missing. No Android or Google backup of the app's data: it stays off.
// Failed on 0.1.25+ (d469138): CI and Release built a Mac app, mac.yml added one, and the README had no install note.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const flows = fs.readdirSync(path.join(root, ".github/workflows")).filter((f) => /\.ya?ml$/.test(f));

test("no Mac build in any workflow", () => {
  assert.equal(flows.includes("mac.yml"), false);
  for (const f of flows) {
    const s = read(".github/workflows/" + f);
    assert.doesNotMatch(s, /runs-on:.*macos|os: macos|target: mac\b|dist:mac|\.dmg|-mac\.zip|latest-mac/, f);
  }
  // (the release still builds and uploads Linux, Windows and Android)
  const rel = read(".github/workflows/release.yml");
  for (const t of ["target: linux", "target: win", "*.AppImage", "*.deb", "*.rpm", "*.exe", "latest*.yml"]) assert.ok(rel.includes(t), t);
  assert.doesNotMatch(read("README.md"), /macOS(?! app: there)/);
});

test("the README says what an unsigned installer asks the first time", () => {
  const r = read("README.md");
  assert.match(r, /aren't signed \(signing costs money\)/);
  assert.match(r, /SmartScreen.*\*More info\*, then \*Run anyway\*/);
  assert.match(r, /chmod \+x Notes-\*\.AppImage/);
});

test("Android keeps no backup of the app's data", () => {
  const m = read("android/android/app/src/main/AndroidManifest.xml");
  assert.match(m, /android:allowBackup="false"/);
  assert.doesNotMatch(m, /android:(backupAgent|fullBackupContent|fullBackupOnly)=/);
});
