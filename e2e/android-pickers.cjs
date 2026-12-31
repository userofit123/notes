// (R) "why does import files, import folder, link files, link folders open different file browsers? Only import file
// has the correct file browser option in android right now." On a real Android system (an emulator, the Android pickers
// workflow): each of the four buttons in Files is tapped as a finger would, and what Android opened is read from Android
// itself (the request the app made, and the app that answered it), with a picture of each.
//  - All four are answered by the same picker app as Import files (Android's own Files picker).
//  - Import files asks for "any app's file" (ACTION_GET_CONTENT): there Android also offers other apps (a file manager,
//    Drive). Link files, Import a folder and Link a folder must use Android's document and folder picker
//    (ACTION_OPEN_DOCUMENT, ACTION_OPEN_DOCUMENT_TREE): only these let Notes keep the file or folder after a restart and
//    save edits back, and only the folder picker gives a folder. Tried: Link files through ACTION_GET_CONTENT links a
//    file that stops opening after a restart and can't be saved to (Android grants that picker read-only, this session).
//  - What each does stays as it was: a linked file opens, survives a restart of the app, and an edit is saved back to the
//    file itself.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { _android } = require("playwright-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const APP = "app.notes.android", ACT = `${APP}/.MainActivity`;
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
const sh = (cmd) => adb("shell", cmd);
const SHOTS = process.env.PICKER_SHOTS || "pickers";
fs.mkdirSync(SHOTS, { recursive: true });
const shot = (name) => { try { fs.writeFileSync(path.join(SHOTS, name + ".png"), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20 })); } catch {} };
const results = {};
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : "  " + JSON.stringify(got ?? null))); };

// The screen's elements (uiautomator), as { text, desc, cls, bounds: [x1, y1, x2, y2] }
function ui() {
  sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true");
  const xml = sh("cat /sdcard/ui.xml");
  return [...xml.matchAll(/<node [^>]*>/g)].map((m) => {
    const a = (k) => (new RegExp(` ${k}="([^"]*)"`).exec(m[0]) ?? [])[1] ?? "";
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(a("bounds"));
    return { text: a("text"), desc: a("content-desc"), cls: a("class"), pkg: a("package"), bounds: b ? b.slice(1).map(Number) : null };
  });
}
const tapAt = (x, y) => sh(`input tap ${Math.round(x)} ${Math.round(y)}`);
const tapNode = (n) => tapAt((n.bounds[0] + n.bounds[2]) / 2, (n.bounds[1] + n.bounds[3]) / 2);
// A tap on an element of the page, as a finger (a file chooser opens only for a real tap)
async function tapEl(p, loc) {
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  const r = await loc.evaluate((e) => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: innerWidth }; });
  const wv = ui().find((n) => n.cls === "android.webkit.WebView" && n.pkg === APP);
  if (!wv) throw new Error("no web view on the screen");
  const k = (wv.bounds[2] - wv.bounds[0]) / r.w;
  tapAt(wv.bounds[0] + r.x * k, wv.bounds[1] + r.y * k);
}
// What Android has on the screen now: the activity in front and the request that started it
function front() {
  const out = sh("dumpsys activity activities");
  const rec = /(?:topResumedActivity|mResumedActivity|ResumedActivity)[:=]\s*ActivityRecord\{(\w+) u\d+ ([^\s}]+)/.exec(out);
  if (!rec) return { raw: out.slice(0, 600) };
  const [, hash, comp] = rec;
  const lines = out.split("\n");
  let intent = "";
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes("ActivityRecord{" + hash) && /Hist|\* /.test(lines[i])) {
      for (let j = i; j < Math.min(lines.length, i + 25); j++) { const m = /[Ii]ntent[=\s]*\{(.*)\}/.exec(lines[j]); if (m) { intent = m[1]; break; } }
      if (intent) break;
    }
  }
  const f = (k) => (new RegExp(`${k}=(\\S+)`).exec(intent) ?? [])[1] ?? "";
  return { comp, pkg: comp.split("/")[0], act: f("act"), cat: f("cat"), typ: f("typ"), intent: intent.slice(0, 400) };
}
const backToApp = async () => { for (let i = 0; i < 4 && !front().pkg?.startsWith(APP); i++) { sh("input keyevent 4"); await sleep(1500); } };

(async () => {
  sh(`am start -W -n ${ACT}`); await sleep(6000);
  const [dev] = await _android.devices();
  if (!dev) throw new Error("no Android device");
  const page = async () => { const p = await (await dev.webView({ pkg: APP }, { timeout: 30000 })).page(); p.setDefaultTimeout(15000); return p; };
  let p = await page();
  if (await p.locator(".pick").count()) { await p.locator(".pick").nth(1).evaluate((e) => e.click()); await sleep(2500); }
  await p.waitForSelector(".nb");
  const openFiles = async () => {
    await p.locator(".fb").waitFor({ state: "hidden", timeout: 3000 }).catch(() => {});
    if (!(await p.locator(".fb").isVisible().catch(() => false))) {
      await p.locator(".nb-fab").evaluate((e) => e.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
      await sleep(800);
      await p.locator(".ctx button, .ctx [role=menuitem]").filter({ hasText: "Browse files" }).first().evaluate((e) => e.click());
      await sleep(1500);
    }
    const dev = p.locator(".fb-tabs button", { hasText: /On your phone/ });
    if (await dev.count()) { await dev.evaluate((e) => e.click()); await sleep(500); }
  };
  const ACTIONS = ["Import files", "Import a folder", "Link files", "Link a folder"];
  const seen = {};
  for (const a of ACTIONS) {
    await openFiles();
    await tapEl(p, p.locator(".fb-act", { hasText: a }));
    await sleep(4000);
    seen[a] = front();
    const tag = a.replace(/\s+/g, "-").toLowerCase();
    shot(tag);
    console.log(a, JSON.stringify(seen[a]));
    console.log(`WORDS ${a}: ${[...new Set(ui().map((n) => n.text || n.desc).filter(Boolean))].join(" | ")}`);
    const places = ui().find((n) => /Show roots|Open navigation|navigation drawer/i.test(n.desc));
    if (places) { tapNode(places); await sleep(1800); shot(tag + "-places"); console.log(`WORDS ${a} (places): ${[...new Set(ui().map((n) => n.text || n.desc).filter(Boolean))].join(" | ")}`); }
    await backToApp(); await sleep(1500);
    p = await page();
  }
  const imp = seen["Import files"];
  check("Import files opens a picker outside Notes", !!imp.pkg && imp.pkg !== APP, imp);
  for (const a of ["Import a folder", "Link files", "Link a folder"]) check(`${a} is answered by the same picker app as Import files`, seen[a].pkg === imp.pkg && seen[a].comp === imp.comp, { import: imp.comp, [a]: seen[a].comp });
  check("Link files uses Android's document picker (lasting access, saving back)", seen["Link files"].act === "android.intent.action.OPEN_DOCUMENT", seen["Link files"]);
  for (const a of ["Import a folder", "Link a folder"]) check(`${a} opens Android's folder picker`, seen[a].act === "android.intent.action.OPEN_DOCUMENT_TREE", seen[a]);
  check("Import a folder and Link a folder open the same picker", seen["Import a folder"].comp === seen["Link a folder"].comp && seen["Import a folder"].act === seen["Link a folder"].act, { i: seen["Import a folder"].comp, l: seen["Link a folder"].comp });

  // What Link files does stays the same: the picked file opens, after a restart too, and an edit goes back to the file
  await openFiles();
  await tapEl(p, p.locator(".fb-act", { hasText: "Link files" }));
  await sleep(4000);
  const find = () => ui().find((n) => n.text === "Linked note.md" || n.text === "Linked note");
  let file = find();
  for (const way of ["Downloads", "Download"]) {
    if (file) break;
    const roots = ui().find((n) => /Show roots|Open navigation|navigation drawer/i.test(n.desc));
    if (roots) { tapNode(roots); await sleep(1500); }
    const d = ui().find((n) => n.text === way);
    if (d) { tapNode(d); await sleep(2500); }
    file = find();
  }
  shot("link-files-picking");
  if (file) { tapNode(file); await sleep(5000); }
  p = await page();
  const state = async () => p.evaluate(() => { const s = document.querySelector(".nb-linkstate"); return s ? s.className.replace(/nb-state|nb-linkstate/g, "").trim() : null; });
  // (the file is read once it's linked: waited for, up to 15 s)
  const settled = async () => { let st = await state(); for (let i = 0; i < 30 && (st === "reading" || st === "saving"); i++) { await sleep(500); st = await state(); } return st; };
  const st1 = await settled();
  check("Link files: the picked file is linked and opens, and can be saved to", !!file && st1 === "saved", { found: !!file, state: st1 });
  sh(`am force-stop ${APP}`); await sleep(1500);
  sh(`am start -W -n ${ACT}`); await sleep(7000);
  p = await page();
  const row = p.locator(".n-list :is(.n-item, .nb-tile)", { hasText: "Linked note" }).first();
  if (await row.count()) { await row.evaluate((e) => e.click()); await sleep(3000); }
  const st2 = await settled();
  check("Link files: after the app restarts, the linked file still opens (Android kept the permission)", st2 === "saved", { state: st2 });
  const ed = p.getByLabel("Note, in Markdown");
  if (await ed.count()) { await ed.first().click({ force: true }).catch(() => {}); await p.keyboard.press("End").catch(() => {}); await p.keyboard.type(" savedback").catch(() => {}); await sleep(4000); }
  const onDisk = sh("cat '/sdcard/Download/Linked note.md'");
  check("Link files: an edit in Notes is saved back to the file", onDisk.includes("savedback"), { onDisk: onDisk.slice(0, 120), state: await state() });
  shot("link-files-after");

  const failed = Object.entries(results).filter(([, v]) => v !== "ok");
  console.log(JSON.stringify({ seen, results }));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log("ERROR", e?.stack ?? e); console.log(JSON.stringify({ results, error: String(e) })); process.exit(2); });
