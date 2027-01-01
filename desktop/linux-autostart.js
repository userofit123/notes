// "Start with the computer" on Linux: a file in ~/.config/autostart that names the program to start. Plain node, so
// test/desktop.test.js can run it.
const fs = require("fs");
const os = require("os");
const path = require("path");

const FILE = () => path.join(os.homedir(), ".config", "autostart", "notes.desktop");
const isOn = () => fs.existsSync(FILE());
function set(on, program) {
  if (!on) return fs.rmSync(FILE(), { force: true });
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  fs.writeFileSync(FILE(), `[Desktop Entry]\nType=Application\nName=Notes\nExec="${program}" --hidden\nIcon=notes\nX-GNOME-Autostart-enabled=true\n`);
}
// An AppImage has its version in its name, so an update leaves the file naming a program that is gone. Run on every
// start: the program it names is then this one. Nothing else in the file changes, and a program still there stays.
function repair(program) {
  try {
    const was = fs.readFileSync(FILE(), "utf8"), named = /^Exec="([^"\n]*)"/m.exec(was)?.[1];
    if (named && !fs.existsSync(named)) fs.writeFileSync(FILE(), was.replace(/^Exec="[^"\n]*"/m, () => `Exec="${program}"`));
  } catch { /* off, or not readable */ }
}

module.exports = { isOn, set, repair };
