// (R) "why does import files, import folder, link files, link folders open different file browsers? Only import file
// has the correct file browser option in android right now." On a real Android system (an emulator, the Android pickers
// workflow): each of the four buttons in Files is tapped as a finger would, and what Android opened is read from Android
// itself (the request the app made, and the app that answered it), with a picture of each.
//  - All four are answered by the same picker app as Import files (Android's own Files picker).
//  - Link files makes the same request as Import files (ACTION_GET_CONTENT: with "Browse files in other apps").
//    0.1.26 asked for Android's document picker instead, without that row.
//  - Import a folder and Link a folder use Android's folder picker (ACTION_OPEN_DOCUMENT_TREE), the only one Android
//    has: no app answers a folder request otherwise (e2e/android-picker-probe.cjs).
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
  check("Link files opens the same picker as Import files (the same request, so the same \"Browse files in other apps\" row)", seen["Link files"].act === imp.act && seen["Link files"].cat === imp.cat && seen["Link files"].comp === imp.comp, { import: imp.intent, link: seen["Link files"].intent });
  for (const a of ["Import a folder", "Link a folder"]) check(`${a} opens Android's folder picker`, seen[a].act === "android.intent.action.OPEN_DOCUMENT_TREE", seen[a]);
  check("Import a folder and Link a folder open the same picker", seen["Import a folder"].comp === seen["Link a folder"].comp && seen["Import a folder"].act === seen["Link a folder"].act, { i: seen["Import a folder"].comp, l: seen["Link a folder"].comp });

  // What Link files does stays the same: the picked file opens, after a restart too, and an edit goes back to the file.
  // Two ways: picked from Recent (Android keeps it for Notes at once), and picked from Downloads (Android doesn't: its
  // document picker opens right at the file, with a note to tap it once more, and that pick is kept).
  const state = async () => p.evaluate(() => { const s = document.querySelector(".nb-linkstate"); return s ? s.className.replace(/nb-state|nb-linkstate/g, "").trim() : null; });
  // (the file is read once it's linked: waited for, up to 15 s)
  const settled = async () => { let st = await state(); for (let i = 0; i < 30 && (st === "reading" || st === "saving"); i++) { await sleep(500); st = await state(); } return st; };
  const linkOne = async (file, fromDownloads) => {
    await openFiles();
    await tapEl(p, p.locator(".fb-act", { hasText: "Link files" }));
    await sleep(4000);
    const find = () => ui().find((n) => n.text === file);
    if (fromDownloads || !find()) {
      const roots = ui().find((n) => /Show roots|Open navigation|navigation drawer/i.test(n.desc));
      if (roots) { tapNode(roots); await sleep(1500); }
      const d = ui().find((n) => n.text === "Downloads");
      if (d) { tapNode(d); await sleep(2500); }
    }
    const f = find(); const tag = fromDownloads ? "link-from-downloads" : "link-from-recent";
    shot(tag + "-1"); if (f) { tapNode(f); await sleep(4000); }
    // a second pick, if Android asked for one: what's on the screen, and the file tapped once more
    const second = front(); let again = null;
    if (!second.pkg?.startsWith(APP)) { shot(tag + "-2"); again = { act: second.act, words: [...new Set(ui().map((n) => n.text || n.desc).filter(Boolean))].join(" | ").slice(0, 300) }; const g = find(); if (g) { tapNode(g); await sleep(4000); } }
    p = await page();
    return { found: !!f, again, state: await settled() };
  };
  const recent = await linkOne("Linked note.md", false);
  // ("linked": it opened and can be written to; "saved" waits for a save, line 149)
  check("Link files, picked in Recent: linked and opens, and can be saved to", recent.found && recent.state === "linked", recent);
  const dl = await linkOne("Linked two.md", true);
  check("Link files, picked in Downloads: Android's document picker opens at the file to tap it once more, then it's linked and opens", dl.found && dl.state === "linked" && (!dl.again || dl.again.act === "android.intent.action.OPEN_DOCUMENT"), dl);
  shot("link-files-after");
  sh(`am force-stop ${APP}`); await sleep(1500);
  sh(`am start -W -n ${ACT}`); await sleep(7000);
  p = await page();
  for (const [title, file] of [["Linked note", "Linked note.md"], ["Linked two", "Linked two.md"]]) {
    const row = p.locator(".n-list :is(.n-item, .nb-tile)", { hasText: title }).first();
    if (await row.count()) { await row.evaluate((e) => e.click()); await sleep(3000); }
    const st2 = await settled();
    check(`Link files (${file}): after the app restarts, the linked file still opens (Android kept the permission)`, st2 === "linked", { state: st2 });
    const ed = p.getByLabel("Note, in Markdown");
    if (await ed.count()) { await ed.first().click({ force: true }).catch(() => {}); await p.keyboard.press("End").catch(() => {}); await p.keyboard.type(" savedback").catch(() => {}); await sleep(4000); }
    const onDisk = sh(`cat '/sdcard/Download/${file}'`);
    check(`Link files (${file}): an edit in Notes is saved back to the file`, onDisk.includes("savedback"), { onDisk: onDisk.slice(0, 120), state: await state() });
    if (await p.locator(".n-rbar .nb-backonly").isVisible().catch(() => false)) { await p.locator(".n-rbar .nb-backonly").evaluate((e) => e.click()); await sleep(1500); }
  }

  const failed = Object.entries(results).filter(([, v]) => v !== "ok");
  console.log(JSON.stringify({ seen, results }));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log("ERROR", e?.stack ?? e); console.log(JSON.stringify({ results, error: String(e) })); process.exit(2); });
