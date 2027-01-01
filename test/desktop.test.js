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

test("(R) the desktop app: a book in a picked folder can be read where it is, in pieces, and never written", () => {
  const { allowedPath, readPart, SHOWN, BOOK_EXT, FILE_EXT } = require("../desktop/files-allowed.js");
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "linked-books-")));
  const bytes = Buffer.from(Array.from({ length: 3000 }, (_, i) => i % 251));
  for (const f of ["Pages.xtc", "Pages.xtch", "Mill.epub", "Mill.fb2.zip", "Comic.cb7", "Kindle.azw3", "plain.zip", ".hidden/Book.epub"]) { fs.mkdirSync(path.dirname(path.join(top, f)), { recursive: true }); fs.writeFileSync(path.join(top, f), bytes); }
  fs.symlinkSync(path.join(top, "plain.zip"), path.join(top, "looks.epub"));
  const linked = { linkedFolders: [top], linkedFiles: [] };
  for (const f of ["Pages.xtc", "Pages.xtch", "Mill.epub", "Mill.fb2.zip", "Comic.cb7", "Kindle.azw3"]) assert.equal(allowedPath(path.join(top, f), linked), path.join(top, f), f);
  assert.equal(allowedPath(path.join(top, "plain.zip"), linked), null, "a zip that isn't a FictionBook");
  assert.equal(allowedPath(path.join(top, "looks.epub"), linked), null, "a link to a kind Notes doesn't show");
  assert.equal(allowedPath(path.join(top, ".hidden/Book.epub"), linked), null, "hidden folder");
  assert.ok(SHOWN("Mill.fb2.zip") && !SHOWN("plain.zip"));
  // only books are read in pieces; only documents are written (a PDF is both, and read only as a note)
  assert.ok(BOOK_EXT.test("Pages.xtc") && !FILE_EXT.test("Pages.xtc"));
  const f = path.join(top, "Pages.xtc");
  assert.deepEqual({ ...readPart(f, 0, 0), bytes: [...readPart(f, 0, 0).bytes] }, { bytes: [], size: 3000, mtime: Math.round(fs.statSync(f).mtimeMs) });
  assert.deepEqual([...readPart(f, 1000, 1010).bytes], [...bytes.subarray(1000, 1010)]);
  assert.deepEqual([...readPart(f, 2990, 5000).bytes], [...bytes.subarray(2990)], "cut at the end");
  const big = path.join(top, "Big.cbz"); fs.writeFileSync(big, ""); fs.truncateSync(big, 10 * 1024 * 1024);
  assert.equal(readPart(big, 0, 8 * 1024 * 1024).bytes.length, 8 * 1024 * 1024);
  assert.throws(() => readPart(big, 0, 9 * 1024 * 1024), /at once/, "no more than 8 MB at a time");
});

test("Linux: the computer's start file of another app is never rewritten, and never counts as Notes' own", { skip: process.platform !== "linux" }, (t) => {
  const { a, file: own, old: file, home } = autostartIn(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const other of [
    '[Desktop Entry]\nName=Notes\nExec="other-notes" --tray\n',
    '[Desktop Entry]\nName=Other Notes\nExec="/opt/Other Notes/gone" --tray\n',
    '[Desktop Entry]\nName=Other Notes\nExec="/opt/Other Notes/gone" --hidden\n',
    '[Desktop Entry]\nName=Notes\nExec="other-notes" --hidden\n',
  ]) {
    fs.writeFileSync(file, other);
    a.repair(path.join(home, "Notes.AppImage"));
    assert.equal(a.isOn(), false);
    a.set(true, path.join(home, "Notes.AppImage"));
    assert.ok(a.isOn() && fs.existsSync(own));
    a.set(false);
    assert.ok(!a.isOn() && !fs.existsSync(own));
    assert.equal(fs.readFileSync(file, "utf8"), other);
  }
  // the one an earlier Notes wrote there: on, and off means off
  const was = `[Desktop Entry]\nType=Application\nName=Notes\nExec="${home}/Notes.AppImage" --hidden\nIcon=notes\n`;
  fs.writeFileSync(file, was);
  assert.equal(a.isOn(), true);
  a.set(true, path.join(home, "Notes.AppImage"));
  assert.ok(fs.existsSync(own) && !fs.existsSync(file), "never started twice");
  a.set(false); fs.writeFileSync(file, was); a.set(false);
  assert.equal(a.isOn(), false);
});

test("Linux: a path with %, $, backslash or quotes is written as the desktop entry rules say", { skip: process.platform !== "linux" }, (t) => {
  const { a, file, home } = autostartIn(t);
  const dir = path.join(home, 'a%f $HOME `x` "q" b\\c');
  const p = path.join(dir, "Notes.AppImage"), exec = () => /^Exec=.*$/m.exec(fs.readFileSync(file, "utf8"))[0];
  a.set(true, p);
  assert.equal(exec(), `Exec=nice -n 0 "${home}/a%%f \\\\$HOME \\\\\`x\\\\\` \\\\"q\\\\" b\\\\\\\\c/Notes.AppImage" --hidden`);
  fs.mkdirSync(dir); fs.writeFileSync(p, "");
  const before = fs.readFileSync(file, "utf8");
  a.repair(path.join(home, "other"));
  assert.equal(fs.readFileSync(file, "utf8"), before, "read back, the program is still there");
  fs.rmSync(p); a.repair(path.join(home, "100% new"));
  assert.equal(exec(), `Exec=nice -n 0 "${home}/100%% new" --hidden`);
  // a file an older version wrote, with the path as it was
  fs.writeFileSync(file, `[Desktop Entry]\nName=Notes\nExec="${home}/Old %f $HOME apps/gone" --hidden\n`);
  a.repair(p);
  assert.match(exec(), /^Exec=nice -n 0 ".*a%%f .*Notes\.AppImage" --hidden$/);
  // one that names a program still there, but in a way no launcher finds: written so that it starts
  const sure = path.join(home, "50% off"); fs.writeFileSync(sure, "");
  fs.writeFileSync(file, `[Desktop Entry]\nName=Notes\nExec="${home}/50%% off" --hidden\n`);
  a.repair(p);
  assert.equal(exec(), `Exec=nice -n 0 "${home}/50%% off" --hidden`);
});

function autostartIn(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "home-")), was = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = was; fs.rmSync(home, { recursive: true, force: true }); });
  const at = (name) => path.join(home, ".config/autostart", name);
  return { home, a: require("../desktop/linux-autostart.js"), file: at("io.github.userofit123.notes.desktop"), old: at("notes.desktop") };
}

test("Linux: after an update gives the program a new name, the computer's start finds it again", { skip: process.platform !== "linux" }, (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "home-")), was = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = was; fs.rmSync(home, { recursive: true, force: true }); });
  const a = require("../desktop/linux-autostart.js"), file = path.join(home, ".config/autostart/io.github.userofit123.notes.desktop");
  const old = path.join(home, "Notes-0.1.27.AppImage"), now = path.join(home, "My $& apps", "Notes-0.1.28.AppImage");
  a.repair(now);
  assert.equal(a.isOn(), false, "off stays off");
  fs.writeFileSync(old, ""); a.set(true, old);
  fs.appendFileSync(file, "X-Own=1\n");
  const before = fs.readFileSync(file, "utf8");
  a.repair(now);
  assert.equal(fs.readFileSync(file, "utf8"), before, "the program it names is still there");
  fs.rmSync(old); a.repair(now);
  assert.equal(fs.readFileSync(file, "utf8"), before.replace(old, () => now.replace("$", () => "\\\\$")), "only the program changes");
  a.set(false, now);
  assert.equal(a.isOn(), false);
  assert.match(fs.readFileSync(path.join(root, "main.js"), "utf8"), /app\.isPackaged\) linuxAutostart\.repair\(/, "on every start");
});
