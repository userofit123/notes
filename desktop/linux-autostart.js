// "Start with the computer" on Linux: a file in ~/.config/autostart that names the program to start. Plain node, so
// test/desktop.test.js can run it.
const fs = require("fs");
const os = require("os");
const path = require("path");

const at = (name) => path.join(os.homedir(), ".config", "autostart", name);
// (its own name, as the app's menu entry has; up to 0.1.27 it was notes.desktop, which another app may have as well)
const FILE = () => at("io.github.userofit123.notes.desktop"), OLD = () => at("notes.desktop");
const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };
// The program's path inside Exec's quotes, as the desktop entry rules say: " ` $ and backslash are escaped for the
// quotes, then every backslash once more for the file's own text, and a % (a field code otherwise) is doubled.
const quoted = (p) => String(p).replace(/["`$\\]/g, "\\$&").replace(/\\/g, "\\\\").replace(/%/g, "%%");
const unquoted = (s) => s.replace(/%%/g, "%").replace(/\\\\/g, "\\").replace(/\\(["`$\\])/g, "$1");
// A launcher looks for the program by the name as it's written, so one with %% in it is never found and doesn't start:
// a path with a % goes to a program that only starts it (nice, with nothing changed).
const execOf = (p) => `Exec=${String(p).includes("%") ? "nice -n 0 " : ""}"${quoted(p)}" --hidden`;
// The Exec line as set() writes it (and wrote it before it escaped anything)
const EXEC = /^Exec=(?:nice -n 0 )?"((?:\\\\\\\\|\\\\[^\\\n]|\\[^\\\n]|[^"\\\n])*)" --hidden$/m;
const ours = (text) => path.isAbsolute(EXEC.exec(text ?? "")?.[1] ?? "") && /^Name=Notes$/m.test(text);
const isOn = () => fs.existsSync(FILE()) || ours(read(OLD()));
function set(on, program) {
  if (on) {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    fs.writeFileSync(FILE(), `[Desktop Entry]\nType=Application\nName=Notes\n${execOf(program)}\nIcon=notes\nX-GNOME-Autostart-enabled=true\n`);
  } else fs.rmSync(FILE(), { force: true });
  if (ours(read(OLD()))) fs.rmSync(OLD(), { force: true });
}
// An AppImage has its version in its name, so an update leaves the file naming a program that is gone. Run on every
// start: the program it names is then this one. Nothing else in the file changes, and a program still there stays.
// Only a file that Notes wrote is changed.
function repair(program) {
  for (const f of [FILE(), OLD()]) try {
    const was = read(f);
    if (!ours(was)) continue;
    // (as written, or as read back: older versions wrote the path as it was)
    const line = EXEC.exec(was), paths = [unquoted(line[1]), line[1]], there = paths.find((p) => fs.existsSync(p));
    // (a program still there stays; one with a % that an older version wrote is written so that it starts)
    if (!there || (there.includes("%") && !line[0].startsWith("Exec=nice"))) fs.writeFileSync(f, was.replace(EXEC, () => execOf(there ?? program)));
  } catch { /* not writable */ }
}

module.exports = { isOn, set, repair };
