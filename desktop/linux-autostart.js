// "Start with the computer" on Linux: a file in ~/.config/autostart that names the program to start. Plain node, so
// test/desktop.test.js can run it.
const fs = require("fs");
const os = require("os");
const path = require("path");

const FILE = () => path.join(os.homedir(), ".config", "autostart", "notes.desktop");
const isOn = () => fs.existsSync(FILE());
// The program's path inside Exec's quotes, as the desktop entry rules say: " ` $ and backslash are escaped for the
// quotes, then every backslash once more for the file's own text, and a % (a field code otherwise) is doubled.
const quoted = (p) => String(p).replace(/["`$\\]/g, "\\$&").replace(/\\/g, "\\\\").replace(/%/g, "%%");
const unquoted = (s) => s.replace(/%%/g, "%").replace(/\\\\/g, "\\").replace(/\\(["`$\\])/g, "$1");
// The Exec line as set() writes it (and wrote it before it escaped anything)
const EXEC = /^Exec="((?:\\\\\\\\|\\\\[^\\\n]|\\[^\\\n]|[^"\\\n])*)" --hidden$/m;
function set(on, program) {
  if (!on) return fs.rmSync(FILE(), { force: true });
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  fs.writeFileSync(FILE(), `[Desktop Entry]\nType=Application\nName=Notes\nExec="${quoted(program)}" --hidden\nIcon=notes\nX-GNOME-Autostart-enabled=true\n`);
}
// An AppImage has its version in its name, so an update leaves the file naming a program that is gone. Run on every
// start: the program it names is then this one. Nothing else in the file changes, and a program still there stays.
// Another app may have a file of the same name: only one that Notes wrote is changed.
function repair(program) {
  try {
    const was = fs.readFileSync(FILE(), "utf8"), named = EXEC.exec(was)?.[1];
    if (!named || !/^Name=Notes$/m.test(was)) return;
    // (as written, or as read back: older versions wrote the path as it was)
    const paths = [unquoted(named), named];
    if (path.isAbsolute(paths[0]) && !paths.some((p) => fs.existsSync(p))) fs.writeFileSync(FILE(), was.replace(EXEC, () => `Exec="${quoted(program)}" --hidden`));
  } catch { /* off, or not readable */ }
}

module.exports = { isOn, set, repair };
