// (R) "the ereader formats are still not released": books on a real Android system (an emulator), through Android's
// own pickers and its Files app, the way a person gets them in. Run against 0.1.26 and the fix (android-books.yml):
//  - Import files: Android's picker offers every book R asked for (AZW, AZW3, KF8, FB2, FBZ, .fb2.zip, CB7, XTC,
//    XTCH, HTMLZ, TXTZ), none greyed out, and each one picked opens in the reader
//  - a book over 32 MB comes in, from Import files and from Import a folder, and opens
//  - Link files: books are linked and open in the reader; a linked Markdown file still opens with its words
//  - Link a folder: its books show with its notes, and open in the reader; its Markdown still opens
//  - Open with from the Files app: Notes is offered and shows the book
// Needs adb with the emulator up, the app installed fresh, e2e/android-books-samples.sh's folders in /sdcard/Download.
//   node e2e/android-books.cjs <label> <folder for pictures and results>
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path");
const { _android } = require("playwright-core");
const [LABEL = "app", OUT = "out"] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const APP = "app.notes.android", ACT = `${APP}/.MainActivity`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
const sh = (cmd) => adb("shell", cmd);
const results = {};
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 700); console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : " " + results[name].slice(7)}`); };
let shots = 0;
const shot = (name) => { const f = path.join(OUT, `${String(++shots).padStart(2, "0")}-${name.replace(/[^\w.-]+/g, "_")}.png`); try { fs.writeFileSync(f, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20 })); } catch {} };

// what R asked to be able to pick, by the names e2e/android-books-samples.sh gives them
const PICK = ["Old.azw", "Kindle.azw3", "Kf.kf8", "Tale.fb2", "Zip.fbz", "Tale.fb2.zip", "Comic.cb7", "Pages.xtc", "Grey.xtch", "Web.htmlz", "Text.txtz"];
const ALSO = ["Book.epub", "Paper.pdf", "List.md"];

// ---- Android's own screens, read with uiautomator
function parse(xml) {
  const root = { attrs: {}, kids: [], parent: null }; let cur = root; const re = /<node\b([^>]*?)(\/?)>|<\/node>/g; let m;
  const un = (v) => v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  while ((m = re.exec(xml))) {
    if (m[0] === "</node>") { cur = cur.parent ?? root; continue; }
    const attrs = {}; m[1].replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => { attrs[k] = un(v); });
    const n = { attrs, kids: [], parent: cur }; cur.kids.push(n); if (!m[2]) cur = n;
  }
  return root;
}
const all = (r) => { const o = []; const w = (n) => { for (const k of n.kids) { o.push(k); w(k); } }; w(r); return o; };
const dump = () => { for (let i = 0; i < 5; i++) { try { const x = sh("uiautomator dump /sdcard/ui.xml > /dev/null 2>&1; cat /sdcard/ui.xml"); if (x.includes("<hierarchy")) return parse(x); } catch {} } return parse(""); };
const find = (r, pred) => all(r).filter(pred);
const label = (n) => n.attrs.text || n.attrs["content-desc"] || "";
const center = (n) => { const [a, b, c, d] = n.attrs.bounds.match(/\d+/g).map(Number); return [(a + c) >> 1, (b + d) >> 1]; };
const tap = (n) => { const [x, y] = center(n); sh(`input tap ${x} ${y}`); };
const until = async (pred, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const r = dump(); const f = find(r, pred); if (f.length) return f; await sleep(700); } return null; };
const enabled = (n) => { for (let k = n, i = 0; k && i < 7; k = k.parent, i++) if (k.attrs.enabled === "false") return false; return true; };
const [SW, SH] = (sh("wm size").match(/(\d+)x(\d+)/) ?? [0, 1080, 2400]).slice(1).map(Number);
const swipe = (up) => sh(`input swipe ${SW >> 1} ${Math.round(SH * (up ? 0.75 : 0.35))} ${SW >> 1} ${Math.round(SH * (up ? 0.35 : 0.75))} 300`);
const picker = (n) => /documentsui/.test(n.attrs.package ?? "");
const inPicker = async (ms = 20000) => !!(await until(picker, ms));
const back = () => sh("input keyevent 4");

// in a picker or the Files app: to Downloads › folder
// (Recent shows some of the same files: only the folder's own name at the top counts as being in it)
const inFolderNamed = (folder) => (n) => n.attrs.text === folder && picker(n) && Number(n.attrs.bounds?.match(/\d+/g)?.[1]) < SH * 0.2;
async function toFolder(folder, see) {
  if (!(await inPicker())) return "no picker";
  const there = () => find(dump(), inFolderNamed(folder)).length > 0 && find(dump(), (n) => see.includes(n.attrs.text)).length > 0;
  if (there()) return "ok";
  for (let t = 0; t < 2; t++) {
    let roots = find(dump(), (n) => /^Downloads?$/.test(label(n)) && picker(n));
    if (!roots.length) { const sr = find(dump(), (n) => /show roots|navigate up|open navigation/i.test(n.attrs["content-desc"] ?? "")); if (sr.length) { tap(sr[0]); await sleep(1200); } roots = (await until((n) => /^Downloads?$/.test(label(n)) && picker(n), 8000)) ?? []; }
    if (roots.length) { tap(roots.at(-1)); await sleep(1500); }
    for (let s = 0; s < 4; s++) {
      const f = find(dump(), (n) => n.attrs.text === folder && picker(n));
      if (f.length) { tap(f[0]); await sleep(1500); break; }
      swipe(true); await sleep(600);
    }
    await until(inFolderNamed(folder), 8000);
    if (there()) return "ok";
  }
  return "couldn't get to Download/" + folder + ": " + find(dump(), (n) => n.attrs.text).map((n) => n.attrs.text).slice(0, 25).join(" | ");
}
// a file in the open folder, scrolled to (from the top)
async function fileNode(name) {
  for (let i = 0; i < 3; i++) swipe(false);
  await sleep(500);
  for (let s = 0; s < 6; s++) { const f = find(dump(), (n) => n.attrs.text === name); if (f.length) return f[0]; swipe(true); await sleep(700); }
  return null;
}
// every name, with whether Android lets it be picked (scrolling through the folder once)
async function survey(names) {
  const got = {};
  for (let i = 0; i < 3; i++) swipe(false);
  await sleep(500);
  for (let s = 0; s < 6 && Object.keys(got).length < names.length; s++) {
    for (const n of find(dump(), (n) => names.includes(n.attrs.text))) got[n.attrs.text] ??= enabled(n);
    if (s === 0) shot(`${LABEL}-picker`);
    swipe(true); await sleep(700);
  }
  return got;
}

// ---- the app's page
let dev, said = [];
async function page() {
  for (let t = 0; t < 3; t++) {
    try {
      const p = await (await dev.webView({ pkg: APP }, { timeout: 30000 })).page(); p.setDefaultTimeout(15000);
      if (!p._heard) { p._heard = true; p.on("console", (m) => { if (m.type() === "error") said.push(m.text().slice(0, 300)); }); p.on("pageerror", (e) => said.push("pageerror: " + e.message.slice(0, 300))); }
      if (await p.locator(".pick").count()) { await p.locator(".pick").nth(1).evaluate((e) => e.click()); await sleep(2500); }
      await p.waitForSelector(".nb", { timeout: 30000 });
      return p;
    } catch (e) { if (t === 2) throw e; sh(`am start -W -n ${ACT}`); await sleep(5000); }
  }
}
// a real tap on an element of the page (a file chooser opens only for a person's own tap)
async function tapEl(p, sel, text) {
  const box = await p.evaluate(([sel, text]) => {
    const e = [...document.querySelectorAll(sel)].find((x) => !text || x.textContent.includes(text));
    if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, dpr: devicePixelRatio, w: innerWidth };
  }, [sel, text]);
  if (!box) return false;
  const wv = find(dump(), (n) => n.attrs.class === "android.webkit.WebView" && n.attrs.package === APP)[0];
  const [l, t, rr] = wv ? wv.attrs.bounds.match(/\d+/g).map(Number) : [0, 0, SW];
  const k = (rr - l) / box.w;
  sh(`input tap ${Math.round(l + box.x * k)} ${Math.round(t + box.y * k)}`);
  return true;
}
const toList = async (p) => { for (let i = 0; i < 4 && (await p.locator(".n-rbar .nb-backonly").isVisible().catch(() => false)); i++) { await p.locator(".n-rbar .nb-backonly").evaluate((e) => e.click()); await sleep(1200); } };
async function openFiles(p) {
  await toList(p);
  await p.locator(".nb-drawact", { hasText: "Files" }).evaluate((e) => e.click());
  await p.waitForSelector(".fb .fb-act", { timeout: 15000 }); await sleep(1200);
}
// what the page shows: the reader opened (its footer), couldn't, or nothing
async function reader(p, ms = 45000) {
  await p.waitForSelector(".bk-foot, .bk-cant", { timeout: ms }).catch(() => {});
  return p.evaluate(() => ({
    open: !!document.querySelector(".bk-foot") && !document.querySelector(".bk-cant"),
    cant: document.querySelector(".bk-cant")?.innerText.replace(/\s+/g, " ").slice(0, 160) ?? null,
    where: document.querySelector(".bk-where")?.innerText.replace(/\s+/g, " ") ?? null,
    toast: [...document.querySelectorAll(".toasts .toast")].map((t) => t.innerText.replace(/\s+/g, " ")).join(" / ").slice(0, 200) || null,
  })).catch((e) => ({ open: false, err: String(e).slice(0, 160) }));
}
// pick one file in Android's picker; false when it can't be picked (the picker stays)
async function pickIn(folder, name) {
  const where = await toFolder(folder, [name, ...ALSO, ...PICK]);
  if (where !== "ok") return { picked: false, why: where };
  const n = await fileNode(name);
  if (!n) return { picked: false, why: "not listed" };
  const can = enabled(n);
  tap(n);
  for (let i = 0; i < 12 && find(dump(), picker).length; i++) await sleep(800);
  if (find(dump(), picker).length) { shot(`${LABEL}-cant-pick-${name}`); for (let i = 0; i < 4 && find(dump(), picker).length; i++) { back(); await sleep(800); } return { picked: false, why: can ? "the picker stayed" : "greyed out" }; }
  return { picked: true };
}
// Android's folder picker: Downloads › folder › Use this folder › Allow
async function pickFolder(folder) {
  const where = await toFolder(folder, [...ALSO, ...PICK, "Big Book.epub", "Big Two.epub"]);
  if (where !== "ok") return where;
  const use = await until((n) => /^use this folder$/i.test(label(n)), 10000);
  if (!use) return "no Use this folder";
  tap(use[0]);
  const allow = await until((n) => /^allow$/i.test(label(n)), 10000);
  if (!allow) return "no Allow";
  tap(allow[0]); await sleep(3000);
  return "ok";
}
const listText = (p) => p.evaluate(() => document.querySelector(".n-list")?.innerText.replace(/\s+/g, " ") ?? "");
async function openRow(p, text) {
  const ok = await p.evaluate((text) => { const r = [...document.querySelectorAll(".n-list .n-item, .n-list .nb-tile")].find((e) => e.innerText.includes(text)); if (!r) return false; r.click(); return true; }, text);
  await sleep(2500); return ok;
}

(async () => {
  sh(`am start -W -n ${ACT}`); await sleep(7000);
  [dev] = await _android.devices();
  if (!dev) throw new Error("no Android device");
  let p = await page();

  if (process.env.ONLY === "folders") { await folders(p); return finish(); }
  // (ONLY=openwith runs the last part alone)
  if (process.env.ONLY !== "openwith") {
  // 0. spelling with the phone offline (a fresh app: no dictionary read before): a misspelt word gets its red line
  { sh("cmd connectivity airplane-mode enable"); sh("svc wifi disable"); sh("svc data disable"); await sleep(4000);
    const offline = !/bytes from/.test((() => { try { return sh("ping -c 1 -W 3 dns.google 2>&1 | head -2"); } catch { return ""; } })());
    await p.evaluate(() => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === "New note")?.click());
    await sleep(2000);
    const area = p.locator(".nb-plain, .ProseMirror, .cm-content").first();
    await area.evaluate((e) => e.focus()).catch(() => {});
    await p.keyboard.type("This sentnce has a mistake and anothr wrod. ");
    let miss = [];
    for (let i = 0; i < 60 && !miss.length; i++) {
      await sleep(500);
      miss = await p.evaluate(() => [...document.querySelectorAll(".nb-body *, .nb-plain *, .ProseMirror *, .cm-content *")].filter((e) => getComputedStyle(e).textDecorationStyle === "wavy" || getComputedStyle(e).textDecorationLine.includes("spelling-error")).map((e) => e.textContent.trim()));
    }
    const cached = await p.evaluate(async () => { try { return (await (await caches.open("notes-dictionaries")).keys()).length; } catch { return -1; } });
    shot(`${LABEL}-spelling-offline`);
    check("Spelling works with the phone offline (the misspelt words get their red line)", offline && miss.includes("sentnce"), { offline, underlined: miss, dictionaries_read: cached, said: said.slice(-3) });
    sh("cmd connectivity airplane-mode disable"); sh("svc wifi enable"); sh("svc data enable"); await sleep(4000);
    await toList(p); }

  // 1. Import files: what Android's picker lets be picked
  await openFiles(p);
  await tapEl(p, ".fb-act", "Import files");
  const where = await toFolder("Books", [...ALSO, ...PICK]);
  const got = where === "ok" ? await survey([...PICK, ...ALSO]) : {};
  for (let i = 0; i < 4 && find(dump(), picker).length; i++) { back(); await sleep(800); }
  const grey = PICK.filter((n) => got[n] !== true);
  check("Import files: Android's picker offers every book R asked for, none greyed out", where === "ok" && !grey.length, { where, greyed: grey });
  check("Import files: EPUB, PDF and Markdown still offered", ALSO.every((n) => got[n] === true), got);

  // 2. each one, picked, opens in the reader
  for (const name of PICK) {
    p = await page(); await openFiles(p);
    await tapEl(p, ".fb-act", "Import files");
    const r = await pickIn("Books", name);
    if (!r.picked) { check(`Import files: ${name} is picked and opens in the reader`, false, r); continue; }
    let s; try { p = await page(); s = await reader(p); } catch (e) { s = { open: false, err: String(e).slice(0, 160) }; }
    if (s.open || name === PICK[0] || name === "Comic.cb7" || name === "Grey.xtch") shot(`${LABEL}-reader-${name}`);
    check(`Import files: ${name} is picked and opens in the reader`, s.open, { ...s, said: said.slice(-3) });
  }

  // 3. a book over 32 MB: Import files, then Import a folder
  { p = await page(); await openFiles(p);
    await tapEl(p, ".fb-act", "Import files");
    const r = await pickIn("Big", "Big Book.epub");
    let s = null; if (r.picked) { p = await page(); s = await reader(p, 120000); shot(`${LABEL}-big-import`); }
    check("Import files: a 33 MB book comes in and opens", r.picked && s?.open, { ...r, ...s, said: said.slice(-3) }); }
  { p = await page(); await openFiles(p);
    await tapEl(p, ".fb-act", "Import a folder");
    const w = await pickFolder("Big2");
    p = await page();
    await p.waitForSelector(".fb-busy", { state: "detached", timeout: 180000 }).catch(() => {});
    await sleep(3000);
    const toast = await p.evaluate(() => [...document.querySelectorAll(".toasts .toast")].map((t) => t.innerText.replace(/\s+/g, " ")).join(" / ").slice(0, 240));
    // the folder it made: open it and the book in it
    await p.evaluate(() => { const b = document.querySelector(".fb [aria-label='Close']"); b?.click(); });
    await sleep(1500); await toList(p);
    // (Import a folder opens the folder it made; if not, it's opened from the sidebar)
    let list = await listText(p), inFolder = "opened";
    if (!/The Big Two/.test(list)) {
      inFolder = await p.evaluate(() => { const li = [...document.querySelectorAll(".n-nav li")].find((e) => e.innerText.trim() === "Big2"); const b = li?.querySelector("button, a, [role='treeitem']") ?? li; if (!b) return "no folder Big"; b.click(); return "from the sidebar"; });
      await sleep(2500); list = await listText(p);
    }
    let s = null; if (/The Big Two/.test(list)) { await openRow(p, "The Big Two"); s = await reader(p, 120000); }
    shot(`${LABEL}-big-folder`);
    check("Import a folder: a 33 MB book in it comes in and opens", w === "ok" && s?.open, { picker: w, folder: inFolder, list: list.slice(0, 200), toast, ...s, said: said.slice(-3) }); }

  // 4. Link files: books, and a Markdown file
  for (const name of ["Kindle.azw3", "Comic.cb7", "Grey.xtch", "List.md"]) {
    p = await page(); await openFiles(p);
    await tapEl(p, ".fb-act", "Link files");
    const r = await pickIn("Books", name);
    if (!r.picked) { check(`Link files: ${name} ${name.endsWith(".md") ? "opens with its words" : "opens in the reader"}`, false, r); continue; }
    p = await page();
    if (name.endsWith(".md")) {
      await p.waitForFunction(() => /Words of the list/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
      const words = await p.evaluate(() => /Words of the list/.test(document.body.innerText));
      shot(`${LABEL}-linked-md`);
      check("Link files: a Markdown file still opens with its words", words, { said: said.slice(-3) });
    } else {
      const s = await reader(p); shot(`${LABEL}-linked-${name}`);
      check(`Link files: ${name} opens in the reader`, s.open, { ...s, said: said.slice(-3) });
    }
  }

  // 5. Link a folder: its books are there, and open
  { p = await page(); await openFiles(p);
    await tapEl(p, ".fb-act", "Link a folder");
    const w = await pickFolder("Books");
    p = await page(); await sleep(4000);
    await p.evaluate(() => document.querySelector(".fb [aria-label='Close']")?.click()); await sleep(1500);
    const list = await listText(p);
    shot(`${LABEL}-linked-folder`);
    const want = { "Kindle.azw3": /Kindle/, "Comic.cb7": /Comic/, "Grey.xtch": /Grey|Pages/, "Tale.fb2": /Tale/, "Web.htmlz": /Web/, "Text.txtz": /Text/ };
    const missing = Object.entries(want).filter(([, re]) => !re.test(list)).map(([n]) => n);
    check("Link a folder: its books show with its notes", w === "ok" && !missing.length && /List|Reading list/.test(list), { picker: w, missing, list: list.slice(0, 300) });
    let s = null; if (await openRow(p, "Comic")) s = await reader(p);
    shot(`${LABEL}-linked-folder-book`);
    check("Link a folder: a book in it (CB7) opens in the reader", !!s?.open, { ...s, said: said.slice(-3) });
    await toList(p);
    let words = false; if (await openRow(p, "List")) { await p.waitForFunction(() => /Words of the list/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {}); words = await p.evaluate(() => /Words of the list/.test(document.body.innerText)); }
    check("Link a folder: its Markdown file still opens with its words", words, { said: said.slice(-3) }); }

  }
  // 6. Open with, from Android's Files app
  const files = sh("pm list packages documentsui").split(/\s+/).map((x) => x.replace("package:", "")).find(Boolean);
  for (const name of ["Kindle.azw3", "Comic.cb7", "Grey.xtch", "Zip.fbz", "Text.txtz"]) {
    sh(`am force-stop ${APP}`); await sleep(1000);
    sh(`am start -W -n ${files}/com.android.documentsui.files.FilesActivity`); await sleep(2500);
    const where = await toFolder("Books", [...ALSO, ...PICK]);
    const n = where === "ok" ? await fileNode(name) : null;
    if (!n) { check(`Open with from the Files app: ${name} shows in Notes`, false, { where }); sh(`am force-stop ${files}`); continue; }
    tap(n); await sleep(3000);
    // a chooser when more than one app can: Notes, then Just once
    // (Notes starts from cold: up to 20 s for it to come up, or for a chooser)
    await until((x) => x.attrs.package === APP || (/^Notes$/.test(label(x)) && x.attrs.package !== APP), 20000);
    let r = dump();
    // (Android 16 may ask "Open with Notes": Just once)
    { const once = find(r, (x) => /^just once$/i.test(label(x))); if (once.length && find(r, (x) => /Open with Notes/.test(label(x))).length) { tap(once[0]); await until((x) => x.attrs.package === APP, 20000); r = dump(); } }
    const notes = find(r, (x) => /^Notes$/.test(label(x)) && x.attrs.package !== APP);
    if (notes.length) { tap(notes[0]); await sleep(1500); const once = find(dump(), (x) => /^just once$/i.test(label(x))); if (once.length) tap(once[0]); await until((x) => x.attrs.package === APP, 20000); r = dump(); }
    const inNotes = find(r, (x) => x.attrs.package === APP).length > 0;
    let s = null;
    if (inNotes) { try { p = await page(); s = await reader(p); } catch (e) { s = { open: false, err: String(e).slice(0, 160) }; } }
    else shot(`${LABEL}-files-app-${name}`);
    if (s?.open && name === "Comic.cb7") shot(`${LABEL}-files-app-${name}`);
    const offered = find(r, (x) => x.attrs.text).map((x) => x.attrs.text).slice(0, 12).join(" | ");
    check(`Open with from the Files app: ${name} shows in Notes`, inNotes && !!s?.open, { inNotes, ...s, screen: inNotes ? undefined : offered });
    sh(`am force-stop ${files}`);
  }

  return finish();
})().catch((e) => { console.error(e); fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ ...results, crashed: "FAILED " + String(e).slice(0, 300) }, null, 1)); process.exit(1); });

async function finish() {
  await dev.close().catch(() => {});
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 1));
  const failed = Object.values(results).filter((v) => v !== "ok").length;
  console.log(`${LABEL}: ${Object.keys(results).length - failed} of ${Object.keys(results).length} pass`);
  process.exit(failed ? 1 : 0);
}

// ---- (R) Link a folder and Import a folder on Android: every book in the folder (ONLY=folders)
// What it holds: e2e/android-books-samples.sh's Books (one of each book R asked for, an EPUB, a PDF, a Markdown file and
// a picture), Big and Big2 (an EPUB over 32 MB each). What must not change: the Markdown file and the PDF still list and
// open, a picture still stays out of the list, and a linked folder still opens its files after Notes restarts (the
// permission Android gave is kept).
const ROWS = { "Old.azw": "AZW", "Kindle.azw3": "AZW3", "Kf.kf8": "AZW3", "Tale.fb2": "FB2", "Zip.fbz": "FB2", "Tale.fb2.zip": "FB2", "Comic.cb7": "CB7",
  "Pages.xtc": "XTC", "Grey.xtch": "XTCH", "Web.htmlz": "HTMLZ", "Text.txtz": "TXTZ", "Book.epub": "EPUB", "Paper.pdf": "PDF" };
// the list's rows as { name (its title), badge }
const rows = (p) => p.evaluate(() => [...document.querySelectorAll(".n-list .n-item, .n-list .nb-tile")].map((r, i) => ({ i, text: r.innerText.replace(/\s+/g, " ").trim() })));
async function openNth(p, i) { await p.evaluate((i) => [...document.querySelectorAll(".n-list .n-item, .n-list .nb-tile")][i]?.click(), i); await sleep(2500); }
// in a folder's list: open every row once (each a book, or a document), and say which opened
async function openAll(p, tag) {
  const out = {};
  const list = await rows(p);
  for (const r of list) {
    const badge = (r.text.match(/\b(AZW3|AZW|FB2|CB7|XTCH|XTC|HTMLZ|TXTZ|EPUB|PDF|MD)\b/) ?? [])[1] ?? "?";
    await openNth(p, r.i);
    if (badge === "MD") {
      await p.waitForFunction(() => /Words of the list/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
      out[r.text.slice(0, 30)] = (await p.evaluate(() => /Words of the list/.test(document.body.innerText))) ? "ok" : "no words";
    } else {
      const s = await reader(p);
      out[r.text.slice(0, 30)] = s.open ? "ok" : (s.cant ?? s.err ?? "didn't open");
      if (!s.open || /CB7|XTCH/.test(badge)) shot(`${LABEL}-${tag}-${badge}`);
    }
    await toList(p);
  }
  return out;
}
const sideFolder = (p, name) => p.evaluate((name) => {
  const li = [...document.querySelectorAll(".n-nav li")].find((e) => e.innerText.trim().split("\n")[0].trim() === name);
  const b = li?.querySelector("button, a, [role='treeitem']") ?? li; if (!b) return false; b.click(); return true;
}, name);
async function toSideFolder(p, name) {
  await toList(p);
  if (!(await sideFolder(p, name))) {
    await p.evaluate(() => document.querySelector(".n-lhead .nb-side-btn, .nb-side-btn")?.click()); await sleep(1200);
    if (!(await sideFolder(p, name))) return false;
  }
  await sleep(2500); return true;
}
const closeFiles = async (p) => { await p.evaluate(() => document.querySelector(".fb [aria-label='Close']")?.click()); await sleep(1500); };
const badges = (list) => list.map((r) => (r.text.match(/\b(AZW3|AZW|FB2|CB7|XTCH|XTC|HTMLZ|TXTZ|EPUB|PDF|MD)\b/) ?? [])[1]).filter(Boolean);
const want = () => { const c = {}; for (const b of Object.values(ROWS)) c[b] = (c[b] ?? 0) + 1; c.MD = 1; return c; };
const count = (bs) => bs.reduce((c, b) => ((c[b] = (c[b] ?? 0) + 1), c), {});

async function folders(p) {
  // 1. Link a folder: every book lists, and opens
  await openFiles(p); await tapEl(p, ".fb-act", "Link a folder");
  let w = await pickFolder("Books");
  p = await page(); await sleep(4000); await closeFiles(p);
  await toSideFolder(p, "Books");
  let list = await rows(p); shot(`${LABEL}-linked-folder`);
  check("Link a folder: every book in it lists, with the PDF and the Markdown file (and not the picture)", w === "ok" && JSON.stringify(count(badges(list))) === JSON.stringify(count(Object.keys(want()).flatMap((k) => Array(want()[k]).fill(k)))) && !list.some((r) => /Photo/.test(r.text)),
    { picker: w, listed: list.map((r) => r.text.slice(0, 40)), want: want() });
  let opened = await openAll(p, "linked");
  check("Link a folder: each book in it opens in the reader, and the Markdown file with its words", Object.keys(opened).length >= 14 && Object.values(opened).every((v) => v === "ok"), opened);

  // 2. after Notes restarts: the linked folder's books still open (Android's permission is kept)
  sh(`am force-stop ${APP}`); await sleep(1500); sh(`am start -W -n ${ACT}`); await sleep(6000);
  p = await page();
  const back = await toSideFolder(p, "Books");
  list = await rows(p);
  let after = {};
  for (const want1 of ["CB7", "AZW3", "XTCH", "MD"]) {
    const r = list.find((x) => new RegExp("\\b" + want1 + "\\b").test(x.text));
    if (!r) { after[want1] = "not listed"; continue; }
    await openNth(p, r.i);
    if (want1 === "MD") { await p.waitForFunction(() => /Words of the list/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {}); after[want1] = (await p.evaluate(() => /Words of the list/.test(document.body.innerText))) ? "ok" : "no words"; }
    else { const s = await reader(p); after[want1] = s.open ? "ok" : (s.cant ?? s.err ?? "didn't open"); }
    await toList(p);
  }
  shot(`${LABEL}-linked-after-restart`);
  check("After Notes restarts, the linked folder's books (CB7, AZW3, XTCH) and Markdown still open", back && Object.values(after).every((v) => v === "ok"), { folder: back, after });

  // 3. Link a folder with a 33 MB book: it lists and opens
  p = await page(); await openFiles(p); await tapEl(p, ".fb-act", "Link a folder");
  w = await pickFolder("Big"); p = await page(); await sleep(4000); await closeFiles(p);
  await toSideFolder(p, "Big"); list = await rows(p);
  let s = null; if (list.length) { await openNth(p, 0); s = await reader(p, 120000); }
  shot(`${LABEL}-linked-big`);
  check("Link a folder: a 33 MB book in it lists and opens", w === "ok" && list.length === 1 && !!s?.open, { picker: w, listed: list.map((r) => r.text.slice(0, 40)), ...s });

  // 4. Import a folder: every book comes in, and opens
  p = await page(); await openFiles(p); await tapEl(p, ".fb-act", "Import a folder");
  w = await pickFolder("Books"); p = await page();
  await p.waitForSelector(".fb-busy", { state: "detached", timeout: 240000 }).catch(() => {}); await sleep(3000);
  const toast = await p.evaluate(() => [...document.querySelectorAll(".toasts .toast")].map((t) => t.innerText.replace(/\s+/g, " ")).join(" / ").slice(0, 300));
  await closeFiles(p);
  // (the imported folder is the second one named Books: the linked one is first)
  list = await rows(p);
  if (!badges(list).includes("AZW")) { await toList(p); await p.evaluate(() => { const lis = [...document.querySelectorAll(".n-nav li")].filter((e) => e.innerText.trim().split("\n")[0].trim() === "Books"); (lis.at(-1)?.querySelector("button, a, [role='treeitem']") ?? lis.at(-1))?.click(); }); await sleep(2500); list = await rows(p); }
  shot(`${LABEL}-imported-folder`);
  check("Import a folder: every book in it comes in, with the PDF and the Markdown file (and not the picture)", w === "ok" && JSON.stringify(count(badges(list))) === JSON.stringify(count(Object.keys(want()).flatMap((k) => Array(want()[k]).fill(k)))),
    { picker: w, toast, listed: list.map((r) => r.text.slice(0, 40)) });
  opened = await openAll(p, "imported");
  check("Import a folder: each book that came in opens in the reader, and the Markdown file with its words", Object.keys(opened).length >= 14 && Object.values(opened).every((v) => v === "ok"), opened);

  // 5. Import a folder with a 33 MB book
  p = await page(); await openFiles(p); await tapEl(p, ".fb-act", "Import a folder");
  w = await pickFolder("Big2"); p = await page();
  await p.waitForSelector(".fb-busy", { state: "detached", timeout: 240000 }).catch(() => {}); await sleep(3000);
  const toast2 = await p.evaluate(() => [...document.querySelectorAll(".toasts .toast")].map((t) => t.innerText.replace(/\s+/g, " ")).join(" / ").slice(0, 300));
  await closeFiles(p);
  list = await rows(p);
  if (!list.some((r) => /Big Two/.test(r.text))) { await toSideFolder(p, "Big2"); list = await rows(p); }
  s = null; const bi = list.find((r) => /Big Two/.test(r.text)); if (bi) { await openNth(p, bi.i); s = await reader(p, 120000); }
  shot(`${LABEL}-imported-big`);
  check("Import a folder: a 33 MB book in it comes in and opens", w === "ok" && !!s?.open, { picker: w, toast: toast2, listed: list.map((r) => r.text.slice(0, 40)), ...s });
}
