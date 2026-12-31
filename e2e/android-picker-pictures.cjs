// (R) What each of Android's picker modes looks like, to compare with what Import files opens: a picture of each (and of
// its side list of places, where it has one) and the words on its screen. The four buttons in Notes are pictured by
// e2e/android-pickers.cjs; these are the same requests made from adb, for the modes Notes could use instead.
// Needs: adb with the emulator up. Writes to $PICKER_SHOTS (default pickers/), and the words to stdout.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
const sh = (cmd) => adb("shell", cmd);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.PICKER_SHOTS || "pickers";
fs.mkdirSync(SHOTS, { recursive: true });
const shot = (name) => { try { fs.writeFileSync(path.join(SHOTS, name + ".png"), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20 })); } catch {} };
function ui() {
  sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true");
  return [...sh("cat /sdcard/ui.xml").matchAll(/<node [^>]*>/g)].map((m) => {
    const a = (k) => (new RegExp(` ${k}="([^"]*)"`).exec(m[0]) ?? [])[1] ?? "";
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(a("bounds"));
    return { text: a("text"), desc: a("content-desc"), bounds: b ? b.slice(1).map(Number) : null };
  });
}
const words = () => [...new Set(ui().map((n) => n.text || n.desc).filter(Boolean))].join(" | ");
const MIMES = "text/*,text/markdown,text/plain,text/html,application/pdf,application/epub+zip,application/msword";
const modes = [
  ["get-content", `am start -W -a android.intent.action.GET_CONTENT -c android.intent.category.OPENABLE -t '*/*' --ez android.intent.extra.ALLOW_MULTIPLE true`],
  ["get-content-types", `am start -W -a android.intent.action.GET_CONTENT -c android.intent.category.OPENABLE -t 'text/*' --esa android.intent.extra.MIME_TYPES '${MIMES}' --ez android.intent.extra.ALLOW_MULTIPLE true`],
  ["open-document", `am start -W -a android.intent.action.OPEN_DOCUMENT -c android.intent.category.OPENABLE -t '*/*' --ez android.intent.extra.ALLOW_MULTIPLE true`],
  ["open-document-types", `am start -W -a android.intent.action.OPEN_DOCUMENT -c android.intent.category.OPENABLE -t 'text/*' --esa android.intent.extra.MIME_TYPES '${MIMES}' --ez android.intent.extra.ALLOW_MULTIPLE true`],
  ["open-document-tree", `am start -W -a android.intent.action.OPEN_DOCUMENT_TREE`],
];
(async () => {
  for (const [name, cmd] of modes) {
    try { sh(cmd); } catch (e) { console.log(name, "didn't start:", String(e.message).slice(0, 200)); continue; }
    await sleep(3500);
    shot("mode-" + name);
    console.log(`WORDS ${name}: ${words()}`);
    const roots = ui().find((n) => /Show roots|Open navigation|navigation drawer/i.test(n.desc));
    if (roots) {
      sh(`input tap ${(roots.bounds[0] + roots.bounds[2]) >> 1} ${(roots.bounds[1] + roots.bounds[3]) >> 1}`); await sleep(1800);
      shot("mode-" + name + "-places");
      console.log(`WORDS ${name} (places): ${words()}`);
    }
    for (let i = 0; i < 3; i++) { sh("input keyevent 4"); await sleep(800); }
  }
})();
