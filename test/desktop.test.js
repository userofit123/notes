// The desktop app (desktop/): what its page may reach on this computer, and that every file it needs is packaged.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "..", "desktop");

test("every file the desktop app requires is in the installers' file list", () => {
  const listed = new Set(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).build.files);
  for (const f of [...listed].filter((x) => x.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    for (const [, spec] of src.matchAll(/require\(\s*["'](\.\/[^"']+)["']\s*\)/g)) assert.ok(listed.has(spec.slice(2)), `${f} needs ${spec}, which isn't packaged`);
  }
});

test("L-5: the page reads only picked files and Notes' kinds of file inside picked folders, never hidden ones", () => {
  const { allowedPath } = require("../desktop/files-allowed.js");
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "linked-")));
  for (const f of ["a.md", ".ssh/id_key", ".git/config.txt", "sub/b.txt", "key.bin"]) { fs.mkdirSync(path.dirname(path.join(top, f)), { recursive: true }); fs.writeFileSync(path.join(top, f), "x"); }
  fs.symlinkSync(path.join(top, "key.bin"), path.join(top, "looks.md"));
  const linked = { linkedFolders: [top], linkedFiles: [] };
  assert.equal(allowedPath(path.join(top, "a.md"), linked), path.join(top, "a.md"));
  assert.equal(allowedPath(path.join(top, "sub/b.txt"), linked), path.join(top, "sub/b.txt"));
  assert.equal(allowedPath(path.join(top, ".ssh/id_key"), linked), null, "hidden folder");
  assert.equal(allowedPath(path.join(top, ".git/config.txt"), linked), null, "hidden folder, listed kind");
  assert.equal(allowedPath(path.join(top, "key.bin"), linked), null, "a kind Notes doesn't show");
  assert.equal(allowedPath(path.join(top, "looks.md"), linked), null, "a link to a kind Notes doesn't show");
  assert.equal(allowedPath(path.join(top, "sub"), linked, "dir"), path.join(top, "sub"));
  assert.equal(allowedPath(path.join(top, ".ssh"), linked, "dir"), null);
  assert.equal(allowedPath(path.join(os.tmpdir()), linked, "dir"), null, "outside");
});
