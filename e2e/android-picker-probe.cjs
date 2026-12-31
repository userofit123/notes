// (R) "I want the option I requested for all import and linking items": can Link files and the folder buttons use the
// picker Import files opens (Android's "any app's file" picker, with "Browse files in other apps") and still keep what
// linking needs (lasting access after a restart, saving back)? Tried on an emulator with a third-party file manager
// (Material Files) installed: what each route gives back, and pictures of each. Prints PROBE lines; writes pictures to
// $PICKER_SHOTS. Needs: adb, the debug app (with NotesFiles.pick's probe options), "Linked note.md" in Download.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { _android } = require("playwright-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const APP = "app.notes.android", ACT = `${APP}/.MainActivity`, MF = "me.zhanghai.android.files";
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
const sh = (cmd) => { try { return adb("shell", cmd); } catch (e) { return "ERR " + String(e.message).slice(0, 200); } };
const SHOTS = process.env.PICKER_SHOTS || "pickers";
fs.mkdirSync(SHOTS, { recursive: true });
const shot = (name) => { try { fs.writeFileSync(path.join(SHOTS, name + ".png"), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20 })); } catch {} };
const probe = (k, v) => console.log("PROBE " + k + ": " + (typeof v === "string" ? v : JSON.stringify(v)).slice(0, 1500));
function ui() {
  sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true");
  return [...sh("cat /sdcard/ui.xml").matchAll(/<node [^>]*>/g)].map((m) => {
    const a = (k) => (new RegExp(` ${k}="([^"]*)"`).exec(m[0]) ?? [])[1] ?? "";
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(a("bounds"));
    return { text: a("text"), desc: a("content-desc"), pkg: a("package"), id: a("resource-id"), bounds: b ? b.slice(1).map(Number) : null };
  });
}
const words = () => [...new Set(ui().map((n) => n.text || n.desc).filter(Boolean))].join(" | ");
const tap = (n) => n && sh(`input tap ${(n.bounds[0] + n.bounds[2]) >> 1} ${(n.bounds[1] + n.bounds[3]) >> 1}`);
const find = (re, opts = {}) => ui().find((n) => (re.test(n.text) || re.test(n.desc)) && (!opts.pkg || n.pkg === opts.pkg) && (!opts.below || n.bounds?.[1] > opts.below));
const back = async (n = 3) => { for (let i = 0; i < n; i++) { if (sh("dumpsys activity activities | grep -m1 ResumedActivity").includes(APP)) return; sh("input keyevent 4"); await sleep(900); } };

(async () => {
  // what answers which request on this phone
  probe("GET_CONTENT */* answered by", sh(`pm query-activities --brief -a android.intent.action.GET_CONTENT -c android.intent.category.OPENABLE -t '*/*'`));
  probe("OPEN_DOCUMENT answered by", sh(`pm query-activities --brief -a android.intent.action.OPEN_DOCUMENT -c android.intent.category.OPENABLE -t '*/*'`));
  probe("OPEN_DOCUMENT_TREE answered by", sh(`pm query-activities --brief -a android.intent.action.OPEN_DOCUMENT_TREE`));
  probe("GET_CONTENT folder (vnd.android.document/directory) answered by", sh(`pm query-activities --brief -a android.intent.action.GET_CONTENT -t vnd.android.document/directory`));
  probe("GET_CONTENT folder (resource/folder) answered by", sh(`pm query-activities --brief -a android.intent.action.GET_CONTENT -t resource/folder`));
  probe("Material Files' document provider", sh(`pm query-content-providers --brief 2>/dev/null | grep -i zhanghai || dumpsys package ${MF} | grep -i -A1 "DocumentsProvider\\|documents" | head -6`));
  probe("Material Files' actions", sh(`dumpsys package ${MF} | grep -o 'Action: "[^"]*"' | sort -u | head -30`));

  sh(`am start -W -n ${ACT}`); await sleep(6000);
  const [dev] = await _android.devices();
  const page = async () => { const p = await (await dev.webView({ pkg: APP }, { timeout: 30000 })).page(); p.setDefaultTimeout(15000); return p; };
  let p = await page();
  if (await p.locator(".pick").count()) { await p.locator(".pick").nth(1).evaluate((e) => e.click()); await sleep(2500); }
  const start = (opts) => p.evaluate((o) => { window.__got = null; window.Capacitor.Plugins.NotesFiles.pick(o).then((r) => (window.__got = r), (e) => (window.__got = { error: String(e) })); }, opts);
  const got = async () => { for (let i = 0; i < 20; i++) { const g = await p.evaluate(() => window.__got).catch(() => null); if (g) return g; await sleep(500); } return null; };
  const pickInFiles = async (tag) => {
    let f = find(/^Linked note\.md$/);
    if (!f) { tap(find(/Show roots|navigation drawer/i)); await sleep(1500); tap(find(/^Downloads?$/)); await sleep(2500); f = find(/^Linked note\.md$/); }
    shot(tag); tap(f); await sleep(3000);
    return !!f;
  };

  // 1. Import files' picker, the file picked in Android's own Files list
  await start({ mode: "get" }); await sleep(3500);
  const r1ok = await pickInFiles("probe-1-get-files"); p = await page();
  const r1 = await got(); probe("1 Import's picker, picked in Files: found / result", { found: r1ok, r1 });
  const uri1 = r1?.items?.[0]?.uri;

  // 2. Import's picker, then the third-party file manager from "Browse files in other apps"
  await start({ mode: "get" }); await sleep(3500);
  const head = find(/BROWSE FILES IN OTHER APPS/i);
  const mf = ui().find((n) => n.bounds && head && n.bounds[1] > head.bounds[1] && n.bounds[1] < head.bounds[1] + 400 && /^(Files|Material Files)$/.test(n.text));
  shot("probe-2-row"); probe("2 the other-apps row", { row: words().slice(0, 400), tapped: mf?.text ?? null });
  if (mf) {
    tap(mf); await sleep(4000);
    shot("probe-2-mf-open"); probe("2 Material Files shows", words().slice(0, 500));
    for (const step of [/^Download$/, /^Linked note\.md$/]) { const n = find(step); if (n) { tap(n); await sleep(2500); } }
    const ok = find(/^(Done|Select|OK|Open|Confirm|Choose)$/i) ?? ui().find((n) => /done|select|confirm|check/i.test(n.desc) && n.pkg === MF);
    if (ok) { tap(ok); await sleep(2500); }
    shot("probe-2-mf-after");
  }
  await back(); p = await page();
  const r2 = await got(); probe("2 Import's picker, picked in Material Files: result", r2);

  // 3. Android's document picker started at the file picked in 1 (a second, quick pick, as a fallback)
  if (uri1) {
    await start({ mode: "open", initial: uri1 }); await sleep(3500);
    shot("probe-3-open-at-file"); probe("3 document picker started at the file shows", words().slice(0, 500));
    const f = find(/^Linked note\.md$/); tap(f); await sleep(3000); p = await page();
    probe("3 result", { found: !!f, r: await got() });
  }

  // 4. the folder picker: what's in its list of places (a third-party file manager's folders, if it offers them)
  await start({ folder: true }); await sleep(3500);
  tap(find(/Show roots|navigation drawer/i)); await sleep(1800);
  shot("probe-4-tree-places"); probe("4 folder picker's places", words().slice(0, 600));
  await back(); p = await page();
  probe("4 result", await got());
  console.log("PROBE done");
})().catch((e) => { console.log("PROBE ERROR", e?.stack ?? e); process.exit(0); });
