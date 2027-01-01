// The Android app's copies of linked files that can't be read in pieces where they are (FileCopies.java), checked in Java.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const here = import.meta.dirname, java = path.join(here, "../android/android/app/src/main/java/app/notes/android");
// (a computer without a JDK skips this one; GitHub's machines have one, so there it always runs)
const noJava = !process.env.CI && !!spawnSync("javac", ["-version"]).error && "needs a JDK (javac), which isn't installed here; GitHub runs it";
test("a linked file that only streams is copied once, kept for offline, made again when it changed, and within limits", { skip: noJava }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "filecopies-"));
  try {
    execFileSync("javac", ["-d", out, path.join(java, "FileCopies.java"), path.join(here, "FileCopiesCheck.java")], { stdio: ["ignore", "ignore", "pipe"] });
    assert.equal(execFileSync("java", ["-ea", "-cp", out, "app.notes.android.FileCopiesCheck", out], { encoding: "utf8" }).trim(), "ok");
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
