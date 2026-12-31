// (R) "the ereader formats are still not released": books that stay where they are (Files > Link, and a linked folder)
// open in the reader, read where they are in pieces, like books added to Notes. Against a fresh server started with
// NOTES_FILES naming a folder this check fills itself (with e2e/book-samples.cjs). A release fails (exit 1) if any
// check fails or the page throws. What it checks, on a computer (1440) and a phone (390, touch, CPU 4x slower):
//  - Files lists every kind of book in a shared folder, the zipped FictionBook (.fb2.zip) too
//  - Link on a book (XTC, EPUB, PDF, CBZ): it opens in the reader, not as a document that can't be opened
//  - a linked folder shows its books with its notes, and they open in the reader
//  - Import into Notes on a linked book adds it as a book of its own (the file stays where it is)
//  - nothing nearby changes: a linked Markdown file still opens with its words, and every file on the disk is byte for
//    byte as it was
//   NOTES_URL=http://localhost:8106/ LINK_DIR=/the/folder/in/NOTES_FILES LINK_ROOT=Docs node e2e/linked-books.cjs
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), crypto = require("crypto"), { execFileSync } = require("child_process");
const URL = (process.env.NOTES_URL ?? "http://localhost:8106/").replace(/\/?$/, "/");
const DIR = process.env.LINK_DIR, ROOT = process.env.LINK_ROOT ?? "Docs";
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hashAll = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => fs.statSync(path.join(d, f)).isFile()).sort().map((f) => f + ":" + crypto.createHash("sha256").update(fs.readFileSync(path.join(d, f))).digest("hex")).join("\n");
const KINDS = { "Page Pictures.xtc": "XTC", "The Mill on the River.epub": "EPUB", "The Sample Document.pdf": "PDF", "Picture Story.cbz": "CBZ" };

(async () => {
  for (const sub of ["desk", "phone"]) {
    fs.mkdirSync(path.join(DIR, sub, "Shelf"), { recursive: true });
    execFileSync(process.execPath, [path.join(__dirname, "book-samples.cjs"), path.join(DIR, sub, "Shelf")]);
    fs.writeFileSync(path.join(DIR, sub, "Shelf", "Reading list.md"), "# Reading list\n\nWords of the list.\n");
    fs.mkdirSync(path.join(DIR, sub, "One"), { recursive: true });
    for (const f of Object.keys(KINDS)) fs.copyFileSync(path.join(DIR, sub, "Shelf", f), path.join(DIR, sub, "One", f));
  }
  const before = hashAll(DIR);
  const put = (p, body) => fetch(URL + "api/notebook/" + p, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  for (const k of ["desk", "phone"]) await put("folder", { id: crypto.randomUUID(), name: `Shelf ${k}`, parent: null, link: { where: "server", root: ROOT, path: `/${k}/Shelf`, name: "Shelf" } });

  const b = await chromium.launch();
  for (const phone of [false, true]) {
    const tag = phone ? "390" : "1440", k = phone ? "phone" : "desk";
    const c = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 860 } });
    const p = await c.newPage();
    p.on("pageerror", (e) => errs.push(`${tag}: ${e.message}`));
    if (phone) { const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); }
    const t = (l) => (phone ? l.tap() : l.click());
    const drawer = async () => { if (phone) { await p.locator(".nb-side-btn:visible").first().tap(); await sleep(900); } };
    const page = () => (phone ? ".nb-bookpage .bk" : ".n-read .nb-bookpage:not(.asleep) .bk");
    // what shows where the note goes: the reader with a page, the reader saying why not, a linked file that failed, or words
    const shown = () => p.evaluate((sel) => {
      const bk = document.querySelector(sel);
      if (bk && !bk.querySelector(".bk-wait") && bk.querySelector("foliate-view, canvas") && !bk.querySelector(".bk-cant")) return "reader";
      if (bk?.querySelector(".bk-cant")) return "cant: " + bk.querySelector(".bk-cant").textContent.trim().slice(0, 80);
      const thin = [...document.querySelectorAll(".nb-thin")].find((e) => e.offsetParent);
      if (thin) return "file: " + thin.textContent.replace(/\s+/g, " ").trim().slice(0, 120);
      const words = [...document.querySelectorAll(".nb-plain, .ProseMirror")].find((e) => e.offsetParent);
      return words ? "words: " + (words.value ?? words.textContent).slice(0, 60) : "nothing";
    }, page());
    const waitShown = async () => { let s = ""; for (let i = 0; i < 40; i++) { s = await shown(); if (s === "reader" || s.startsWith("cant") || (s.startsWith("file") && !/Opening it/.test(s)) || s.startsWith("words")) break; await sleep(500); } return s; };
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1500);
    if (!phone) { await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await sleep(400); }

    // ---- Files: every book is listed; Link opens it in the reader ----
    const linked = {};
    let listed = [];
    for (const [f, kind] of Object.entries(KINDS)) {
      await drawer();
      await t(p.locator('.n-nav button:visible:is([aria-label="Files"], :has-text("Files"))').first()); await sleep(1000);
      const go = (n) => p.evaluate((n) => { const x = [...document.querySelectorAll(".fb button")].find((b) => b.innerText.split("\n")[0].trim() === n); x?.click(); return !!x; }, n);
      for (const n of [ROOT, k, kind === "XTC" ? "Shelf" : "One"]) { await go(n); await sleep(800); }
      if (kind === "XTC") listed = await p.evaluate(() => [...document.querySelectorAll(".fb .fb-row.file .fb-n")].map((e) => e.textContent.trim()));
      await t(p.locator(".fb .fb-row.file", { hasText: f }).first()); await sleep(500);
      await t(p.locator(".ctx button:visible, .ctx [role=menuitem]:visible", { hasText: /^Link/ }).first()); await sleep(1500);
      linked[kind] = await waitShown();
      if (phone) { await p.evaluate(() => window.notesBack?.()); await sleep(1200); }
    }
    const want = ["Page Pictures.xtc", "The Mill on the River.epub", "The Mill on the River.fb2", "Zipped Mill.fb2.zip", "Picture Story.cbz", "Web Book.htmlz", "Plain Text Book.txtz", "The Sample Document.pdf"];
    check(`${tag}: Files lists every book in a shared folder, the zipped FictionBook too`, want.every((w) => listed.includes(w)), { missing: want.filter((w) => !listed.includes(w)) });
    check(`${tag}: Link on a book opens it in the reader (XTC, EPUB, PDF, CBZ)`, Object.values(linked).every((s) => s === "reader"), linked);

    // ---- Files: Import into Notes on a book on the server adds it as a book of its own ----
    {
      await drawer();
      await t(p.locator('.n-nav button:visible:is([aria-label="Files"], :has-text("Files"))').first()); await sleep(1000);
      const go = (n) => p.evaluate((n) => { const x = [...document.querySelectorAll(".fb button")].find((b) => b.innerText.split("\n")[0].trim() === n); x?.click(); return !!x; }, n);
      for (const n of [ROOT, k, "Shelf"]) { await go(n); await sleep(800); }
      await t(p.locator(".fb .fb-row.file", { hasText: "Picture Story.cbz" }).first()); await sleep(500);
      await t(p.locator(".ctx button:visible, .ctx [role=menuitem]:visible", { hasText: /^Import into Notes/ }).first()); await sleep(2500);
      const s = await waitShown();
      const toast = await p.evaluate(() => document.querySelector(".toasts")?.textContent.replace(/\s+/g, " ").trim() ?? "");
      check(`${tag}: Files > Import into Notes on a book on the server adds it and opens it in the reader`, s === "reader" && /Imported/.test(toast), { shown: s, toast: toast.slice(0, 160) });
      if (phone) { await p.evaluate(() => window.notesBack?.()); await sleep(1200); }
    }

    // ---- a linked folder: its books are there and open in the reader; its note still opens with its words ----
    await drawer();
    await t(p.locator(".n-nav :is(button, .n-src)", { hasText: `Shelf ${k}` }).first()); await sleep(3500);
    const rows = await p.evaluate(() => [...document.querySelectorAll(".n-list .n-item")].map((e) => e.textContent.replace(/\s+/g, " ").trim()));
    const has = (w) => rows.some((r) => r.includes(w));
    check(`${tag}: a linked folder shows its books with its notes`, ["Page Pictures", "The Mill on the River", "Picture Story", "Web Book", "Plain Text Book", "The Sample Document", "Zipped Mill", "Reading list"].every(has), rows);
    const inFolder = {};
    for (const [n, kind] of [["Web Book", "HTMLZ"], ["Zipped Mill", "FB2 zip"], ["Plain Text Book", "TXTZ"]]) {
      const row = p.locator(".n-list .n-item", { hasText: n }).first();
      if (!(await row.count())) { inFolder[kind] = "not in the list"; continue; }
      await t(row); await sleep(1200);
      inFolder[kind] = await waitShown();
      if (phone) { await p.evaluate(() => window.notesBack?.()); await sleep(1200); }
    }
    check(`${tag}: books in a linked folder open in the reader (HTMLZ, zipped FB2, TXTZ)`, Object.values(inFolder).every((s) => s === "reader"), inFolder);
    const md = p.locator(".n-list .n-item", { hasText: "Reading list" }).first();
    let mdShown = "not in the list";
    if (await md.count()) { await t(md); await sleep(1200); mdShown = await waitShown(); if (phone) { await p.evaluate(() => window.notesBack?.()); await sleep(1200); } }
    check(`${tag}: unchanged: a linked Markdown file still opens with its words`, /^words: .*Words of the list/s.test(mdShown), mdShown);

    // ---- Import into Notes on a linked book: a book of its own ----
    const ownBooks = () => p.evaluate(async () => { const ids = (await (await fetch("api/notebook")).json()).notes.map((n) => n.id); const r = await (await fetch("api/notebook/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) })).json(); return (r.notes ?? []).filter((x) => x.type === "book" && !x.link).length; }).catch(() => -1);
    const before2 = await ownBooks();
    const bookRow = p.locator(".n-list .n-item", { hasText: "Web Book" }).first();
    let imported = null;
    if (await bookRow.count()) {
      await t(bookRow); await sleep(1500); await waitShown();
      await t(p.locator('[aria-label="More for this note"]:visible, [aria-label="More for this book"]:visible').first()); await sleep(500);
      const item = p.locator(".ctx button:visible, .ctx [role=menuitem]:visible", { hasText: /^Import into Notes/ });
      if (!(await item.count())) { const more = p.locator(".ctx button:visible", { hasText: /^More for this/ }); if (await more.count()) { await t(more.first()); await sleep(500); } }
      await t(p.locator(".ctx button:visible, .ctx [role=menuitem]:visible", { hasText: /^Import into Notes/ }).first()).catch(() => {}); await sleep(3000);
      const after = await ownBooks();
      imported = { before: before2, after, shown: await waitShown() };
      if (phone) { await p.evaluate(() => window.notesBack?.()); await sleep(1000); }
    }
    check(`${tag}: Import into Notes on a linked book adds it as a book of its own`, imported && imported.after === imported.before + 1 && imported.shown === "reader", imported);
    await c.close();
  }
  await b.close();
  check("the files on the disk are byte for byte as they were", hashAll(DIR) === before, "changed");
  const failed = Object.entries(results).filter(([, v]) => v !== "ok");
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`);
  if (errs.length) console.log("page errors:\n" + errs.join("\n"));
  process.exit(failed.length || errs.length ? 1 : 0);
})().catch((e) => { for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`); console.error(e.message.split("\n")[0]); process.exit(1); });
