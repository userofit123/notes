// (R) "the ereader formats are still not released": books on the phone and on the computer itself, in the apps. The
// page is the real build; the apps' file bridges (the Android app's NotesFiles plugin, the desktop app's
// window.notesApp.files) are stand-ins that answer the way the real ones do (android/.../NotesFilesPlugin.java,
// desktop/main.js), reading real sample files from the disk here. A release fails (exit 1) if any check fails or the
// page throws. What it checks (phone: 390, touch, CPU 4x slower; computer: 1440):
//  - Link files on a book (XTC, EPUB, CBZ): it opens in the reader, read where it is
//  - Link a folder: its books are there with its notes and open in the reader
//  - Import a folder: every book comes in, one over the documents' 30 MB too (read in pieces)
//  - nothing nearby changes: a linked Markdown file still opens with its words; the files on the disk stay as they were
//   NOTES_URL=http://localhost:8106/ node e2e/linked-books-apps.cjs
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto"), { execFileSync } = require("child_process");
const URL = (process.env.NOTES_URL ?? "http://localhost:8106/").replace(/\/?$/, "/");
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "app-books-"));
const SHELF = path.join(DIR, "Shelf");
fs.mkdirSync(SHELF);
execFileSync(process.execPath, [path.join(__dirname, "book-samples.cjs"), SHELF]);
fs.writeFileSync(path.join(SHELF, "Reading list.md"), "# Reading list\n\nWords of the list.\n");
// a comic over 30 MB: the sample's pages and 32 MB more, stored (a zip whose last entry is the filler)
const bigReady = (async () => {
  const JSZip = require("jszip");
  const z = new JSZip();
  {
    const src = await JSZip.loadAsync(fs.readFileSync(path.join(SHELF, "Picture Story.cbz")));
    for (const [n, f] of Object.entries(src.files)) if (!f.dir) z.file(n, await f.async("uint8array"));
    z.file("zz-extra.bin", crypto.randomBytes(32 * 1024 * 1024), { compression: "STORE" });
    fs.writeFileSync(path.join(SHELF, "Big Comic.cbz"), await z.generateAsync({ type: "nodebuffer", compression: "STORE" }));
  }
})();
const hashAll = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => fs.statSync(path.join(d, f)).isFile()).sort().map((f) => f + ":" + crypto.createHash("sha256").update(fs.readFileSync(path.join(d, f))).digest("hex")).join("\n");
const MAX = 30_000_000;

// the bridges, in the page: they ask the page's host (exposed functions below) for what the real apps read from the disk
function bridges(kind) {
  if (kind === "android") {
    // NotesFilesPlugin: pick (files or a folder), list (a folder's files), read ({ uri } whole up to 30 MB, or a part)
    const plugin = {
      // (as the plugin answers: kept "rw" when Android lets Notes keep the file, as from Android's own Files)
      pick: async ({ folder }) => ({ items: (await window.__pick(folder)).map((x) => ({ ...x, kept: "rw" })) }),
      list: async ({ uri, doc }) => ({ items: await window.__list(doc || uri) }),
      read: async (o) => { const r = await window.__read(o.uri, o.offset ?? null, o.length ?? null); if (r.error) throw new Error(r.error); return r; },
      write: async (o) => { (window.__writes ??= []).push(o?.uri ?? "?"); return { ok: false, error: "not-allowed" }; },
    };
    window.Capacitor = { getPlatform: () => "android", isNativePlatform: () => true, Plugins: { NotesFiles: plugin } };
  } else {
    // desktop/preload.js files: pick, roots, list, read (whole, up to 30 MB), readPart (the fix), write
    window.notesApp = { desktop: true, files: {
      pick: async ({ folder }) => (await window.__pick(folder)).map((x) => ({ path: x.uri, name: x.name, dir: !!x.dir, size: x.size, mtime: x.mtime })),
      roots: async () => [],
      list: async (dir) => (await window.__list(dir)).map((x) => ({ path: x.dir ? x.doc : x.uri, name: x.name, dir: x.dir, size: x.size, mtime: x.mtime })),
      read: async (p) => { const r = await window.__read(p, null, null); if (r.error) throw new Error(r.error); const bin = atob(r.base64); const u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i); return { bytes: u, mtime: r.mtime }; },
      readPart: async (p, s, e) => { const r = await window.__read(p, s, e - s); if (r.error) throw new Error(r.error); const bin = atob(r.base64); const u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i); return { bytes: u, size: r.size, mtime: r.mtime }; },
      write: async (p) => { (window.__writes ??= []).push(p ?? "?"); return { ok: false, error: "not-allowed" }; },
    } };
  }
}

(async () => {
  await bigReady;
  // a comic as another app can hand it over on Android: no name, and no ending in its address
  fs.mkdirSync(path.join(DIR, "Other"));
  fs.copyFileSync(path.join(SHELF, "Picture Story.cbz"), path.join(DIR, "Other", "document-17"));
  const before = hashAll(DIR);
  const b = await chromium.launch();
  for (const kind of ["android", "desktop"]) {
    const phone = kind === "android", tag = phone ? "Android 390" : "desktop 1440";
    const c = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 860 } });
    let picks = [];
    const item = (f) => { const st = fs.statSync(f); return st.isDirectory() ? { uri: f, doc: f, name: path.basename(f), dir: true } : { uri: f, name: path.basename(f), size: st.size, mtime: Math.round(st.mtimeMs) }; };
    await c.exposeFunction("__pick", (folder) => (folder ? [item(SHELF)] : picks.map((f) => { const x = item(path.join(SHELF, f)); if (!x.name.includes(".")) delete x.name; return x; })));
    await c.exposeFunction("__list", (dir) => fs.readdirSync(dir).filter((n) => !n.startsWith(".")).map((n) => item(path.join(dir, n))));
    // the real apps: a whole file up to 30 MB; a part (the fix) up to 8 MB at a time, with the file's size
    await c.exposeFunction("__read", (f, offset, length) => {
      const st = fs.statSync(f);
      if (offset == null) { if (st.size > MAX) return { error: "It's larger than 30 MB." }; return { base64: fs.readFileSync(f).toString("base64"), size: st.size, mtime: Math.round(st.mtimeMs), name: path.basename(f) }; }
      const fd = fs.openSync(f, "r"); const n = Math.max(0, Math.min(st.size - offset, length)); const buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, offset); fs.closeSync(fd);
      return { base64: buf.toString("base64"), size: st.size, mtime: Math.round(st.mtimeMs), name: path.basename(f) };
    });
    await c.addInitScript(bridges, kind);
    const p = await c.newPage();
    p.on("pageerror", (e) => errs.push(`${tag}: ${e.message}`));
    if (phone) { const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); }
    const t = (l) => (phone ? l.tap() : l.click());
    const back = async () => { if (phone) { await p.evaluate(() => window.notesBack?.()); await sleep(1200); } };
    const page = phone ? ".nb-bookpage .bk" : ".n-read .nb-bookpage:not(.asleep) .bk";
    const shown = () => p.evaluate((sel) => {
      const bk = document.querySelector(sel);
      if (bk && !bk.querySelector(".bk-wait") && bk.querySelector("foliate-view, canvas") && !bk.querySelector(".bk-cant")) return "reader";
      if (bk?.querySelector(".bk-cant")) return "cant: " + bk.querySelector(".bk-cant").textContent.trim().slice(0, 80);
      const thin = [...document.querySelectorAll(".nb-thin")].find((e) => e.offsetParent);
      if (thin) return "file: " + thin.textContent.replace(/\s+/g, " ").trim().slice(0, 120);
      const words = [...document.querySelectorAll(".nb-plain, .ProseMirror")].find((e) => e.offsetParent);
      return words ? "words: " + (words.value ?? words.textContent).slice(0, 60) : "nothing";
    }, page);
    const waitShown = async () => { let s = ""; for (let i = 0; i < 40; i++) { s = await shown(); if (s === "reader" || s.startsWith("cant") || (s.startsWith("file") && !/Opening it/.test(s)) || s.startsWith("words")) break; await sleep(500); } return s; };
    const files = async () => {
      if (phone) { await p.locator(".nb-side-btn:visible").first().tap(); await sleep(900); }
      await t(p.locator('.n-nav button:visible:is([aria-label="Files"], :has-text("Files"))').first()); await sleep(1000);
      const tab = p.locator('.fb-tabs [role=tab]', { hasText: /On your (phone|computer)/ });
      if (await tab.count()) { await t(tab.first()); await sleep(400); }
    };
    await p.goto(URL + "?e2e"); await sleep(2500);
    // (the apps ask first where notes are kept: on the device itself, which is all linking needs)
    const here = p.locator("button:visible", { hasText: /^On this (phone|computer)/ });
    if (await here.count()) { await t(here.first()); await sleep(1500); }
    // (the desktop app with no account of its own on this computer: it asks for the server, this one)
    const addr = p.getByLabel("Server address");
    if (await addr.count()) { await addr.fill(URL); await t(p.locator("button:visible", { hasText: /^Connect$/ }).first()); await sleep(2500); }
    await p.waitForSelector(".nb"); await sleep(2000);
    if (!phone) { await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click().catch(() => {}); await sleep(400); }

    // Link files, one book at a time
    const opened = {};
    for (const f of ["Page Pictures.xtc", "The Mill on the River.epub", "Picture Story.cbz"]) {
      picks = [f];
      await files();
      await t(p.locator(".fb-act", { hasText: "Link files" }).first()); await sleep(1500);
      opened[f.split(".").pop().toUpperCase()] = await waitShown();
      await back();
    }
    check(`${tag}: Link files on a book opens it in the reader (XTC, EPUB, CBZ)`, Object.values(opened).every((s) => s === "reader"), opened);

    if (phone) {
      picks = ["../Other/document-17"];
      await files();
      await t(p.locator(".fb-act", { hasText: "Link files" }).first()); 
      const said = await p.getByText("“File.cbz” is linked").first().waitFor({ timeout: 10000 }).then(() => true, () => false);
      const got = await waitShown();
      check(`${tag}: a comic picked with no name is linked and opens in the reader`, said && got === "reader", { said, got });
      await back();
    }

    // Link a folder
    await files();
    await t(p.locator(".fb-act", { hasText: "Link a folder" }).first()); await sleep(3500);
    const rows = await p.evaluate(() => [...document.querySelectorAll(".n-list .n-item")].map((e) => e.textContent.replace(/\s+/g, " ").trim()));
    const has = (w) => rows.some((r) => r.includes(w));
    check(`${tag}: a linked folder shows its books with its notes`, ["Page Pictures", "Picture Story", "Web Book", "Plain Text Book", "Zipped Mill", "Big Comic", "Reading list"].every(has), rows);
    const inFolder = {};
    for (const n of ["Web Book", "Big Comic"]) {
      const row = p.locator(".n-list .n-item", { hasText: n }).first();
      if (!(await row.count())) { inFolder[n] = "not in the list"; continue; }
      await t(row); await sleep(1200); inFolder[n] = await waitShown(); await back();
    }
    check(`${tag}: books in a linked folder open in the reader (HTMLZ; a 32 MB comic)`, Object.values(inFolder).every((s) => s === "reader"), inFolder);
    const md = p.locator(".n-list .n-item", { hasText: "Reading list" }).first();
    let mdShown = "not in the list";
    let mdQuiet = "not opened";
    if (await md.count()) {
      await t(md); await sleep(1200); mdShown = await waitShown();
      // (0.1.27) opening only reads the file: nothing is written back, and it doesn't say "Saved to the file"
      await sleep(3000);
      mdQuiet = await p.evaluate(() => ({ writes: (window.__writes ?? []).length, state: document.querySelector(".nb-linkstate")?.innerText.trim() ?? "" }));
      await back();
    }
    check(`${tag}: unchanged: a linked Markdown file still opens with its words`, /^words: .*Words of the list/s.test(mdShown), mdShown);
    check(`${tag}: opening a linked Markdown file writes nothing and doesn't say it saved`, mdQuiet.writes === 0 && !/saved/i.test(mdQuiet.state), mdQuiet);

    // Import a folder: every book comes in, the big one too
    await files();
    await t(p.locator(".fb-act", { hasText: "Import a folder" }).first());
    await p.waitForFunction(() => !document.querySelector(".fb-spin"), null, { timeout: 120000 }).catch(() => {});
    await sleep(3000);
    const toast = await p.evaluate(() => document.querySelector(".toasts")?.textContent.replace(/\s+/g, " ").trim() ?? "");
    const notes = Number(toast.match(/(\d+) notes?/)?.[1] ?? -1);
    // (8 books Notes reads, the big comic and the list: 10; the copy-protected EPUB, DjVu and KFX are named as not added)
    check(`${tag}: Import a folder brings every book in, one over 30 MB too`, notes === 10 && !/Big Comic/.test(toast), toast.slice(0, 300));
    await c.close();
  }
  await b.close();
  check("the files on the disk are byte for byte as they were", hashAll(DIR) === before, "changed");
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`);
  if (errs.length) console.log("page errors:\n" + errs.join("\n"));
  fs.rmSync(DIR, { recursive: true, force: true });
  process.exit(Object.values(results).some((v) => v !== "ok") || errs.length ? 1 : 0);
})().catch((e) => { for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`); console.error(e.message.split("\n")[0]); process.exit(1); });
