// (R, 2026-12-31) On an Android emulator with the app installed and opened: a phone-to-phone copy of the app (what
// Android 12 and newer do when a new phone is set up from an old one) carries none of the app's own data, and neither
// does a Google backup. Android's own test transport (bmgr with LocalTransport) makes the copy, and the check reads what
// it holds. Fails on 0.1.26 (its web view data, settings and notes went along to the new phone). Needs adb root (an
// emulator image without Google Play). Run by .github/workflows/checks.yml (android-open) and, against the old build,
// by android-compare.yml.
const { execFileSync } = require("child_process");
const APP = "app.notes.android";
const adb = (...a) => { try { return execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20 }).trim(); } catch (e) { return String(e.stdout ?? "") + String(e.stderr ?? ""); } };
const sh = (c) => adb("shell", c);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, more) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : " " + String(more ?? "").slice(0, 600)}`); };

// What a copy of the app made by the test transport holds: the files under the app's own folders (r: its private
// folder, f: files, db: databases, sp: settings, d_*: device storage), not the transport's own manifest of the app.
function copied() {
  const dir = sh("su 0 sh -c 'ls -d /data/cache/backup/*/_full 2>/dev/null; ls -d /data/cache/backup/_full 2>/dev/null'").split("\n").filter(Boolean);
  const out = [];
  for (const d of dir) {
    const f = `${d}/${APP}`;
    if (!sh(`su 0 sh -c 'test -s ${f} && echo yes'`).includes("yes")) continue;
    // (the full copy is a tar; its names say which folder each file came from)
    out.push(...sh(`su 0 sh -c 'tar -tf ${f} 2>/dev/null || toybox tar -tf ${f}'`).split("\n").filter((n) => /apps\/[^/]+\/(r|f|db|sp|ef|d_r|d_f|d_db|d_sp)\//.test(n)));
  }
  return out;
}
async function copy(kind) {
  sh(`su 0 sh -c 'rm -rf /data/cache/backup/*/_full/${APP} /data/cache/backup/_full/${APP}'`);
  sh(`settings put secure backup_local_transport_parameters ${kind === "transfer" ? "is_device_transfer=true" : "is_encrypted=true"}`);
  const said = sh(`bmgr backupnow --non-incremental ${APP}`) || sh(`bmgr backupnow ${APP}`);
  await sleep(2000);
  return said;
}

(async () => {
  adb("root"); await sleep(3000); adb("wait-for-device");
  // the app opened once, so it has data of its own (its page's storage, settings)
  sh(`am force-stop ${APP}`); sh(`am start -W -n ${APP}/.MainActivity`); await sleep(10000); sh(`am force-stop ${APP}`);
  const mine = sh(`su 0 sh -c 'ls /data/data/${APP}'`);
  check("the app has data of its own to keep", /app_webview|shared_prefs|files|databases/.test(mine), mine);
  sh("bmgr enable true");
  const transports = sh("bmgr list transports");
  const local = transports.split("\n").map((l) => l.replace(/^\s*\*?\s*/, "").trim()).find((t) => /LocalTransport/.test(t));
  check("Android's test transport is there", !!local, transports);
  if (local) sh(`bmgr transport ${local}`);

  const transfer = await copy("transfer"); const t = copied();
  check("a phone-to-phone copy carries none of the app's data", t.length === 0, `${t.length} files: ${t.slice(0, 8).join(", ")} | ${transfer}`);
  const backup = await copy("backup"); const b = copied();
  check("a backup carries none of it either", b.length === 0, `${b.length} files: ${b.slice(0, 8).join(", ")} | ${backup}`);
  sh("settings delete secure backup_local_transport_parameters");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
