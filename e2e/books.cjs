// The books release gate (R: "open all ereader and ebook type files in the app"): against a fresh server with
// AUTH=off, with the sample books e2e/book-samples.cjs makes. A release fails (exit 1) if any check fails or the page
// throws. What it checks:
//  - import adds every kind Notes reads, each with its kind, and names why each one it can't read is left out
//  - every kind opens in the reader (text books in foliate, PDF in PDF.js, pages of pictures), on a computer
//  - the parts of the reader load as scripts and styles (the PDF worker, a book's own style sheets)
//  - a PDF page fits its pane; picture pages keep room from the pane's edges; an Xteink file shows one page at a time
//  - keys turn pages, Contents jumps, search finds words and marks them softly (not red rings)
//  - Sepia and Dark fill the whole page (no light frame round the text), and the look and the place stay after a reload
//  - "Like Notes" is dark whenever Notes is, also when that changes while the book is open (computer and phone)
//  - the book's bar says its kind and size, not when it was saved
//  - a phone: the bars go while reading, a tap on an edge or a swipe turns, a tap in the middle brings the bars back
//  - "Open with" Notes: a file from outside shows at once, nothing is added until Save to Notes, then it's in the list
//  - a book added on one device opens on another (a fresh browser on the same server)
//  - a PDF opens in an older web view (no Promise.withResolvers, as in Android 14's own before updates)
//   NOTES_URL=http://localhost:8097/ node e2e/books.cjs [screenshot dir]
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const URL = (process.env.NOTES_URL ?? "http://localhost:8097/").replace(/\/?$/, "/");
const out = process.argv[2];
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };
const shot = (p, n) => (out ? p.screenshot({ path: `${out}/${n}.png` }) : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SAMPLES = fs.mkdtempSync(path.join(os.tmpdir(), "books-"));
execFileSync(process.execPath, [path.join(__dirname, "book-samples.cjs"), SAMPLES]);
const sample = (re) => path.join(SAMPLES, fs.readdirSync(SAMPLES).find((f) => re.test(f)));
const watch = (p, tag) => {
  p.on("pageerror", (e) => errs.push(`${tag}: ${e.message.slice(0, 200)} @ ${(e.stack || "").split("\n").slice(1, 4).map((l) => l.trim()).join(" < ").slice(0, 300)}`));
  p.on("console", (m) => { if (m.type() === "error" && /MIME type|Content Security Policy|Failed to load module/i.test(m.text())) errs.push(`${tag}: ${m.text().slice(0, 200)}`); });
};
const ready = (p) => p.waitForFunction(() => { const bk = document.querySelector(".n-read .nb-bookpage:not(.asleep) .bk, .obk .bk"); return bk && !bk.querySelector(".bk-wait") && (bk.querySelector("foliate-view, canvas, .bk-cant")); }, null, { timeout: 20000 }).then(() => true, () => false);
const where = (p) => p.evaluate(() => document.querySelector(".n-read .nb-bookpage:not(.asleep) .bk-where")?.textContent.replace(/\s+/g, " ").trim() ?? "");
const launchQueue = () => { let fn = null; const q = []; Object.defineProperty(window, "launchQueue", { configurable: true, value: { setConsumer(f) { fn = f; for (const x of q.splice(0)) f(x); } } }); window.__launch = (file) => { const p = { files: [{ getFile: async () => file }] }; if (fn) fn(p); else q.push(p); }; };
const launch = (p, file) => p.evaluate(([b64, name]) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); window.__launch(new File([u], name)); }, [fs.readFileSync(file).toString("base64"), path.basename(file)]);

(async () => {
  const b = await chromium.launch();

  // ---- a computer ----
  {
    const c = await b.newContext({ viewport: { width: 1440, height: 860 } });
    await c.addInitScript(launchQueue);
    const p = await c.newPage(); watch(p, "1440");
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1500);
    await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await sleep(500);
    await p.locator(".nb-top .nb-newmore").click(); await sleep(300);
    const [fc] = await Promise.all([p.waitForEvent("filechooser"), p.getByRole("menuitem", { name: /Import files or books/ }).click()]);
    await fc.setFiles(fs.readdirSync(SAMPLES).map((f) => path.join(SAMPLES, f)));
    await p.waitForFunction(() => document.querySelectorAll(".n-list .n-item.n-book").length >= 8, null, { timeout: 30000 }).catch(() => {});
    await sleep(2500);
    const kinds = await p.evaluate(() => [...document.querySelectorAll(".n-list .n-item.n-book")].map((e) => e.textContent.trim().match(/(EPUB|PDF|FB2|CBZ|XTC|HTMLZ|TXTZ)$/)?.[1]).filter(Boolean).sort());
    const toast = await p.evaluate(() => document.querySelector(".toasts")?.textContent ?? "");
    check("1440: import adds each kind (EPUB, PDF, FB2 and zipped FB2, CBZ, XTC, HTMLZ, TXTZ)", ["CBZ", "EPUB", "FB2", "FB2", "HTMLZ", "PDF", "TXTZ", "XTC"].every((k, i, a) => kinds.filter((x) => x === k).length >= a.filter((x) => x === k).length), kinds);
    check("1440: import names why copy-protected, DjVu and KFX files aren't added", /copy-protected/i.test(toast) && /DjVu/i.test(toast) && /KFX/i.test(toast), toast.slice(0, 300));
    await p.keyboard.press("Escape").catch(() => {});

    const opens = {};
    for (const k of ["EPUB", "PDF", "FB2", "CBZ", "XTC", "HTMLZ", "TXTZ"]) {
      await p.locator(".n-list .n-item.n-book", { hasText: k }).first().click();
      const ok = await ready(p);
      opens[k] = ok && (await p.evaluate(() => !document.querySelector(".n-read .nb-bookpage:not(.asleep) .bk-cant") && !!document.querySelector(".n-read .nb-bookpage:not(.asleep) foliate-view, .n-read .nb-bookpage:not(.asleep) canvas")));
      if (k === "PDF") {
        await sleep(800);
        const fit = await p.evaluate(() => { const s = document.querySelector(".n-read .nb-bookpage:not(.asleep) .bk-pdf")?.getBoundingClientRect(), c = document.querySelector(".n-read .nb-bookpage:not(.asleep) .bk-pdf canvas")?.getBoundingClientRect(); return s && c ? { stage: Math.round(s.height), page: Math.round(c.height) } : null; });
        check("1440: a PDF page fits its pane (not small in a corner)", fit && fit.page >= fit.stage * 0.8, fit);
      }
      if (k === "XTC" || k === "CBZ") {
        await sleep(800);
        const gap = await p.evaluate(() => { const s = document.querySelector(".n-read .nb-bookpage:not(.asleep) .bk-stage")?.getBoundingClientRect(), v = document.querySelector(".n-read .nb-bookpage:not(.asleep) foliate-view")?.getBoundingClientRect(); return s && v ? Math.round(v.left - s.left) : null; });
        check(`1440: ${k} pages keep room from the pane's edges`, gap >= 12, gap);
        if (k === "XTC") { await shot(p, "books-xtc"); }
      }
      await sleep(300);
    }
    check("1440: every kind opens in the reader", Object.values(opens).every(Boolean), opens);
    const bar = await p.evaluate(() => document.querySelector(".nb-bookstate")?.textContent.trim() ?? "");
    const edited = await p.evaluate(() => !!document.querySelector(".nb-edited"));
    check("1440: a book's bar says its kind and size, not when it was saved", /^(TXTZ|XTC|EPUB|PDF|CBZ|FB2|HTMLZ) · \d/.test(bar) && !edited, { bar, edited });

    // EPUB: keys, contents, search, look, place
    await p.locator(".n-list .n-item.n-book", { hasText: "EPUB" }).first().click(); await ready(p); await sleep(600);
    await p.locator(".n-read .nb-bookpage:not(.asleep) .bk-stage").click({ position: { x: 430, y: 300 } }); await sleep(200);
    const w0 = await where(p);
    await p.keyboard.press("ArrowRight"); await sleep(900); const w1 = await where(p);
    await p.keyboard.press("ArrowLeft"); await sleep(900); const w2 = await where(p);
    check("1440: keys turn pages forward and back", w0 && w1 !== w0 && w2 === w0, [w0, w1, w2]);
    await p.locator('.n-read [aria-label="Contents"]:visible').first().click(); await sleep(600);
    await p.locator(".n-read .nb-bookpage:not(.asleep) .bk-toc-i").nth(2).click(); await sleep(1200);
    check("1440: Contents jumps to a chapter", /Chapter 3/.test(await where(p)), await where(p));
    await p.locator('.n-read [aria-label="Search in the book"]:visible').first().click(); await sleep(500);
    await p.locator(".n-read .nb-bookpage:not(.asleep) .bk-q").fill("chapter 2"); await p.keyboard.press("Enter"); await sleep(2500);
    const found = await p.locator(".n-read .nb-bookpage:not(.asleep) .bk-results > *").count();
    await p.locator(".n-read .nb-bookpage:not(.asleep) .bk-results > *").nth(1).click().catch(() => {}); await sleep(1500);
    check("1440: search finds the words in the book", found >= 10, found);
    await shot(p, "books-search");
    // the marks: no red rings anywhere in the page's picture (they used to be red outlines)
    const reds = await p.evaluate(async (d) => { const bin = atob(d), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const im = await createImageBitmap(new Blob([u])); const c = new OffscreenCanvas(im.width, im.height), x = c.getContext("2d"); x.drawImage(im, 0, 0); const px = x.getImageData(0, 0, im.width, im.height).data; let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] > 200 && px[i + 1] < 60 && px[i + 2] < 60) n++; return n; }, (await p.locator(".n-read .nb-bookpage:not(.asleep) .bk-stage").screenshot()).toString("base64"));
    check("1440: found words get a soft mark, not red rings", reds < 20, reds);
    await p.keyboard.press("Escape"); await sleep(400);
    const frame = {};
    for (const t of ["Sepia", "Dark"]) {
      await p.locator('.n-read [data-tip="Text and look"]:visible').first().click(); await sleep(500);
      await p.locator(".n-read .nb-bookpage:not(.asleep) .bk-panel").getByRole("radio", { name: t, exact: true }).click(); await sleep(400);
      await p.keyboard.press("Escape"); await sleep(1200);
      // the stage's corner (outside the text column) is the same colour as the middle of the page between lines
      frame[t] = await p.evaluate(async (d) => { const bin = atob(d), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const im = await createImageBitmap(new Blob([u])); const c = new OffscreenCanvas(im.width, im.height), x = c.getContext("2d"); x.drawImage(im, 0, 0); const at = (px, py) => [...x.getImageData(px, py, 1, 1).data].slice(0, 3); return { corner: at(4, 4), edge: at(4, Math.round(im.height / 2)) }; }, (await p.locator(".n-read .nb-bookpage:not(.asleep) .bk-stage").screenshot()).toString("base64"));
    }
    const same = (a, b2) => a.every((v, i) => Math.abs(v - b2[i]) <= 6);
    const SEPIA = [244, 236, 216], DARK = [20, 20, 24];
    check("1440: Sepia and Dark fill the whole page (no light frame round the text)", same(frame.Sepia.corner, SEPIA) && same(frame.Sepia.edge, SEPIA) && same(frame.Dark.corner, DARK) && same(frame.Dark.edge, DARK), frame);
    const before = await where(p);
    await p.reload(); await p.waitForSelector(".nb"); await sleep(1500);
    await p.locator(".n-list .n-item.n-book", { hasText: "EPUB" }).first().click(); await ready(p); await sleep(1000);
    const after = await where(p), tone = await p.evaluate(() => document.querySelector(".n-read .nb-bookpage:not(.asleep) .bk")?.className ?? "");
    check("1440: the place in the book and its look stay after a reload", before && after === before && /bk-dark/.test(tone), { before, after, tone });
    await shot(p, "books-dark");
    // Like Notes: light and dark with Notes itself, while the book is open
    await p.locator('.n-read [data-tip="Text and look"]:visible').first().click(); await sleep(500);
    await p.locator(".n-read .nb-bookpage:not(.asleep) .bk-panel").getByRole("radio", { name: "Like Notes", exact: true }).click(); await sleep(400);
    await p.keyboard.press("Escape");
    const like = {};
    for (const scheme of ["dark", "light", "dark"]) {
      await p.emulateMedia({ colorScheme: scheme }); await sleep(1200);
      like[scheme] = await p.evaluate(() => [document.documentElement.dataset.mode, document.querySelector(".n-read .nb-bookpage:not(.asleep) .bk").classList.contains("bk-dark")]);
    }
    check("1440: Like Notes turns dark and light with Notes while the book is open", String(like.dark) === "dark,true" && String(like.light) === "light,false", like);
    await shot(p, "books-like-notes-dark-computer");
    await p.emulateMedia({ colorScheme: "light" });

    // Open with Notes: shown at once, nothing added until Save to Notes
    const n0 = await p.locator(".n-list .n-item.n-book").count();
    await launch(p, sample(/River\.epub$/));
    await p.waitForSelector(".obk", { timeout: 8000 }).catch(() => {});
    const shown = await ready(p);
    const n1 = await p.locator(".n-list .n-item.n-book").count();
    check("1440: a book opened with Notes shows at once and isn't added yet", shown && n1 === n0 && /not in Notes yet/.test(await p.evaluate(() => document.querySelector(".obk-name")?.textContent ?? "")), { shown, n0, n1 });
    await shot(p, "books-openwith");
    // (review) it has its own tab, marked as not in Notes yet, and the note's tab isn't the one shown; another tab hides it,
    // its tab brings it back
    const tabState = () => p.evaluate(() => ({ out: document.querySelectorAll(".nb-tab-out").length, outOn: !!document.querySelector(".nb-tab-out.on"), noteOn: !!document.querySelector(".nb-tab.on:not(.nb-tab-out)"), shown: !!document.querySelector(".obk") }));
    const t1 = await tabState();
    const noteTab = p.locator(".nb-tab:not(.nb-tab-out) .nb-tab-b:visible").first();
    if (await noteTab.count()) { await noteTab.click(); await sleep(700); }
    const t2 = await tabState();
    await p.locator(".nb-tab-out .nb-tab-b").first().click({ timeout: 3000 }).catch(() => {}); await sleep(700); await ready(p);
    const t3 = await tabState();
    check("1440: a book opened with Notes has its own tab (not in Notes yet); another tab hides it, its tab brings it back", t1.out === 1 && t1.outOn && !t1.noteOn && t1.shown && t2.out === 1 && !t2.outOn && !t2.shown && t3.outOn && t3.shown, { t1, t2, t3 });
    // (review) a file Notes can't open, opened with Notes: an error notice (not a success tick), with its close
    await launch(p, sample(/\.djvu$/)); await sleep(1200);
    const note = await p.evaluate(() => { const t = [...document.querySelectorAll(".toast")].at(-1); return t ? { error: t.classList.contains("error"), close: !!t.querySelector(".t-x"), text: t.textContent.trim().slice(0, 80) } : null; });
    check("1440: a file Notes can't open shows an error notice with a close, not a success tick", note && note.error && note.close && /DjVu|can't open/i.test(note.text), note);
    await p.locator(".nb-tab-out .nb-tab-b").first().click({ timeout: 3000 }).catch(() => {}); await sleep(500);
    await p.locator(".obk-save").click(); await sleep(400);
    await p.getByRole("menuitem", { name: "No folder" }).click(); await sleep(2500);
    const n2 = await p.locator(".n-list .n-item.n-book").count();
    check("1440: Save to Notes adds it and opens it (its outside tab gives way to the book's own)", !(await p.locator(".nb-tab-out").count()) && n2 === n0 + 1 && !(await p.locator(".obk").count()) && /EPUB/.test(await p.evaluate(() => document.querySelector(".nb-bookstate")?.textContent ?? "")), { n2 });
    await c.close();

    // another device: a fresh browser on the same server
    const c2 = await b.newContext({ viewport: { width: 1440, height: 860 } });
    const p2 = await c2.newPage(); watch(p2, "second device");
    await p2.goto(URL + "?e2e"); await p2.waitForSelector(".nb"); await sleep(2500);
    await p2.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await sleep(500);
    const synced = {};
    for (const k of ["EPUB", "PDF", "CBZ"]) { await p2.locator(".n-list .n-item.n-book", { hasText: k }).first().click(); synced[k] = await ready(p2) && !(await p2.locator(".n-read .nb-bookpage:not(.asleep) .bk-cant").count()); }
    check("1440: a book added on one device opens on another", Object.values(synced).every(Boolean), synced);
    await c2.close();
  }

  // ---- (review) a computer: going back to a book's tab shows its page at once (it isn't opened again) ----
  {
    const c = await b.newContext({ viewport: { width: 1440, height: 860 } });
    const p = await c.newPage(); watch(p, "1440 tabs");
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1500);
    const ids = {};
    // (R's decision 9) a single click opens one preview tab that the next click reuses: a double click gives each book its own tab
    for (const k of ["EPUB", "PDF", "CBZ"]) { await p.locator(".n-list .n-item.n-book", { hasText: k }).first().dblclick(); await ready(p); await sleep(1200); ids[k] = await p.evaluate(() => document.querySelector(".nb-tab.on")?.dataset.tab); }
    const blank = {};
    for (const k of ["EPUB", "PDF", "CBZ"]) {
      const fr = p.evaluate(() => new Promise((res) => { const f = []; const t0 = performance.now();
        const step = () => { const pg = [...document.querySelectorAll(".n-read .nb-bookpage")].find((x) => !x.classList.contains("asleep")); const bk = pg?.querySelector(".bk"), r = pg?.getBoundingClientRect();
          f.push(!!bk && !bk.querySelector(".bk-wait") && !!bk.querySelector("foliate-view, canvas") && r && r.width > 100 ? 1 : 0); if (performance.now() - t0 < 1200) requestAnimationFrame(step); else res(f); }; requestAnimationFrame(step); }));
      await sleep(30); await p.locator(`.nb-tab[data-tab="${ids[k]}"] .nb-tab-b`).click();
      blank[k] = (await fr).slice(1).filter((x) => !x).length; await sleep(500);
    }
    check("1440: going back to a book's tab shows its page at once (EPUB, PDF, CBZ)", Object.values(blank).every((n) => n === 0), blank);
    // (review) a comic's place and contents say "Page N of M", not its files' names
    await p.locator(`.nb-tab[data-tab="${ids.CBZ}"] .nb-tab-b`).click(); await sleep(800);
    const cw = await where(p);
    await p.locator('.n-read [aria-label="Contents"]:visible').first().click().catch(() => {}); await sleep(600);
    const toc = await p.evaluate(() => [...document.querySelectorAll(".n-read .nb-bookpage:not(.asleep) .bk-toc-i")].slice(0, 3).map((x) => x.textContent.trim()));
    await p.keyboard.press("Escape"); await sleep(300);
    check("1440: a comic says \"Page N of M\" where it is, and its contents list pages, not file names", /^Page \d+ of \d+/.test(cw) && toc.length > 0 && toc.every((t) => /^Page \d+$/.test(t)), { cw, toc });
    // (review) a book's menu says book
    await p.locator(`.nb-tab[data-tab="${ids.EPUB}"] .nb-tab-b`).click(); await sleep(800);
    await p.locator('[aria-label="More for this note"]:visible').first().click().catch(() => {}); await sleep(500);
    const menu = await p.evaluate(() => [...document.querySelectorAll(".ctx button, .ctx [role=menuitem]")].map((x) => x.textContent.trim()));
    await p.keyboard.press("Escape"); await sleep(300);
    check("1440: a book's menu says Delete book, not Delete note", menu.some((x) => /^Delete book/.test(x)) && !menu.some((x) => /^Delete note/.test(x)), menu.filter((x) => /Delete|Unlink/.test(x)));
    // (review) the search in a book is one field (no box inside its box)
    await p.locator('.n-read .nb-bookpage:not(.asleep) .bk-tools [aria-label^="Search"]').first().click().catch(() => {}); await sleep(500);
    const field = await p.evaluate(() => { const q = document.querySelector(".n-read .nb-bookpage:not(.asleep) .bk-q"); if (!q) return null; const s = getComputedStyle(q); return { border: s.borderTopWidth, bg: s.backgroundColor, shadow: s.boxShadow }; });
    await p.keyboard.press("Escape"); await sleep(300);
    check("1440: the search in a book is one field (the words sit straight in its box)", field && field.border === "0px" && /rgba\(0, 0, 0, 0\)|transparent/.test(field.bg) && field.shadow === "none", field);
    await c.close();
  }

  // ---- (review) a phone: opening the next book after one left with its bars gone (reading), the new book's bar is in
  // place from the first frame (it dropped in from above: the last book's hidden bars carried over); only the page moves ----
  for (const w of [360, 390]) {
    const c = await b.newContext({ viewport: { width: w, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const p = await c.newPage(); watch(p, `${w} next book`);
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1500);
    await p.locator(".n-list .n-item.n-book", { hasText: "EPUB" }).first().tap(); await ready(p); await sleep(4200);
    await p.goBack().catch(() => {}); await sleep(900);
    const fo = p.evaluate(() => new Promise((res) => { const out = []; const t0 = performance.now();
      const step = () => { const bar = document.querySelector(".nb > .n-read > .n-rbar"); if (bar?.getClientRects().length) out.push(Math.round(bar.getBoundingClientRect().top));
        if (performance.now() - t0 < 1200) requestAnimationFrame(step); else res(out); }; requestAnimationFrame(step); }));
    await sleep(30); await p.locator(".n-list .n-item.n-book", { hasText: "CBZ" }).first().tap();
    const tops = [...new Set(await fo)];
    check(`${w}: opening the next book, its bar is in place from the first frame`, tops.length === 1 && tops[0] === 0, tops);
    await c.close();
  }

  // ---- a phone ----
  for (const w of [360, 390]) {
    const c = await b.newContext({ viewport: { width: w, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await c.addInitScript(launchQueue);
    const p = await c.newPage(); watch(p, `${w}`);
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1500);
    await p.locator(".n-list .n-item.n-book", { hasText: "EPUB" }).first().tap(); await ready(p);
    const barTop = () => p.evaluate(() => Math.round(document.querySelector(".n-read .n-rbar")?.getBoundingClientRect().top ?? 0));
    await sleep(3200);
    check(`${w}: the bars go while reading`, (await barTop()) < 0, await barTop());
    // (review) the page starts under the bar, so the first line is never under it
    const clear = await p.evaluate(() => { const pg = document.querySelector(".nb > .n-read > .nb-bookpage"), bar = document.querySelector(".nb > .n-read > .n-rbar"); if (!pg || !bar) return null;
      return { pageTop: Math.round(pg.getBoundingClientRect().top + parseFloat(getComputedStyle(pg).paddingTop)), barBottom: bar.offsetHeight }; });
    check(`${w}: the book's page starts under the bar, so its first line is never under it`, clear && clear.pageTop >= clear.barBottom - 1, clear);
    const mid = 400, w0 = await where(p);
    await p.touchscreen.tap(w - 30, mid); await sleep(900); const w1 = await where(p);
    await p.touchscreen.tap(30, mid); await sleep(900); const w2 = await where(p);
    check(`${w}: a tap on the right turns forward, on the left back`, w1 !== w0 && w2 === w0, [w0, w1, w2]);
    const cdp = await c.newCDPSession(p);
    const swipe = async (x0, x1) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: mid }] }); for (let i = 1; i <= 8; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + ((x1 - x0) * i) / 8, y: mid }] }); await sleep(16); } await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(900); };
    await swipe(w - 60, 60); const w3 = await where(p); await swipe(60, w - 60); const w4 = await where(p);
    check(`${w}: a swipe turns forward and back`, w3 !== w4 && w4 === w0, [w0, w3, w4]);
    await p.touchscreen.tap(w / 2, mid); await sleep(700);
    check(`${w}: a tap in the middle brings the bars back`, (await barTop()) >= 0, await barTop());
    await shot(p, `books-phone-${w}`);
    await p.emulateMedia({ colorScheme: "dark" }); await sleep(1200);
    check(`${w}: Like Notes is dark when Notes is`, await p.evaluate(() => !!document.querySelector(".nb > .n-read .bk.bk-dark")), await p.evaluate(() => document.querySelector(".nb > .n-read .bk")?.className));
    await shot(p, `books-like-notes-dark-phone-${w}`);
    await p.emulateMedia({ colorScheme: "light" }); await sleep(600);
    // closing the book: its bar stays put (it only fades) while the page slides away, as with a note (it jumped to the
    // middle of the screen: the book's own place rule put the leaving page back in the row)
    {
      const fr = p.evaluate(() => new Promise((res) => { const out = []; const t0 = performance.now();
        const step = () => { const bar = document.querySelector(".nb > .n-read > .n-rbar"), pg = document.querySelector(".nb > .n-read > .nb-bookpage");
          if (bar?.getClientRects().length) out.push([Math.round(bar.getBoundingClientRect().left), pg ? Math.round(pg.getBoundingClientRect().left) : null]);
          if (performance.now() - t0 < 900) requestAnimationFrame(step); else res(out); }; requestAnimationFrame(step); }));
      await sleep(30); await p.locator(".nb-backonly").first().tap();
      const out = await fr, bars = [...new Set(out.map((f) => f[0]))], pages = out.map((f) => f[1]).filter((x) => x != null);
      check(`${w}: closing a book, its bar stays put and only the page slides away`, bars.length === 1 && bars[0] === 0 && pages.length && Math.max(...pages) - Math.min(...pages) > w / 2, { bars, moved: pages.length ? Math.max(...pages) - Math.min(...pages) : 0 });
    }
    // Open with, on a phone
    await launch(p, sample(/Document\.pdf$/));
    await p.waitForSelector(".obk", { timeout: 8000 }).catch(() => {});
    const shown = await ready(p);
    await sleep(800);
    const save = await p.evaluate(() => { const s = document.querySelector(".obk-save")?.getBoundingClientRect(); if (!s) return "none"; const at = document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2); return at?.closest(".obk-save") ? "free" : "covered by " + (at?.className?.baseVal ?? at?.className ?? at?.tagName); });
    check(`${w}: a PDF opened with Notes shows at once, and Save to Notes can be tapped`, shown && save === "free", { shown, save });
    await shot(p, `books-openwith-${w}`);
    await c.close();
  }

  // ---- (review) a book whose file is missing on the server, on a device that doesn't keep it: a clear notice (error icon,
  // close button) and the page says the same, with a way to close it; never a blank page (4d4cf50: a blank page) ----
  for (const [w, h] of [[1440, 860], [390, 844]]) {
    const phone = w < 600;
    const c = await b.newContext(phone ? { viewport: { width: w, height: h }, isMobile: true, hasTouch: true } : { viewport: { width: w, height: h } });
    await c.route("**/notebook/book?**", (r) => r.fulfill({ status: 404, body: "Not found" }));
    const p = await c.newPage(); watch(p, String(w));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1800);
    const bad = {};
    for (const kind of ["EPUB", "PDF", "CBZ", "XTC", "FB2", "HTMLZ", "TXTZ"]) {
      const row = p.locator(".n-list :is(.n-item, .nb-tile).n-book, .n-list .nb-tile:has(.bkc-tile)").filter({ hasText: new RegExp(kind + "$") }).first();
      await (phone ? row.tap() : row.click()).catch(() => {}); await sleep(3500);
      const seen = await p.evaluate(() => { const on = (e) => e && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden";
        const cant = [...document.querySelectorAll(".bk-cant")].find(on), t = [...document.querySelectorAll(".toast")].find((e) => /missing on the server/i.test(e.textContent));
        return { page: cant?.textContent.replace(/\s+/g, " ").trim() ?? null, icon: !!cant?.querySelector(".icon"), close: !!cant && [...cant.querySelectorAll("button")].some((b) => /^Close$/.test(b.textContent.trim())),
          notice: t ? { error: t.classList.contains("error"), close: !!t.querySelector("button") } : null }; });
      const closeBtn = p.locator(".bk-cant button", { hasText: /^Close$/ }).first();
      await (phone ? closeBtn.tap() : closeBtn.click()).catch(() => {}); await sleep(1200);
      const gone = await p.evaluate(() => ![...document.querySelectorAll(".bk-cant")].some((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden"));
      if (!(/missing on the server/i.test(seen.page ?? "") && seen.icon && seen.close && seen.notice?.error && seen.notice?.close && gone)) bad[kind] = { ...seen, gone };
      if (!gone || phone) { await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1500); }
      await p.evaluate(() => document.querySelectorAll(".toast button").forEach((b) => b.click())); await sleep(300);
    }
    check(`${w}: a book whose file is missing on the server says so (notice and page) and can be closed, every kind`, !Object.keys(bad).length, bad);
    await c.close();
  }

  // ---- an older web view (Android 14's own, before updates): no Promise.withResolvers in the page or its workers.
  // A PDF still opens. (Failed on 0.1.25: PDF.js's worker needs it, and every PDF "couldn't be opened".) ----
  {
    const c = await b.newContext({ viewport: { width: 1440, height: 860 }, serviceWorkers: "block" });
    await c.addInitScript(launchQueue);
    await c.addInitScript(() => {
      delete Promise.withResolvers;
      // every worker the page starts begins the same way (one more step before the worker's own script)
      const W = window.Worker;
      window.Worker = function (url, opts) {
        const abs = new URL(url, location.href).href;
        const code = opts?.type === "module" ? `delete Promise.withResolvers; await import(${JSON.stringify(abs)});` : `delete Promise.withResolvers; importScripts(${JSON.stringify(abs)});`;
        window.__oldWorkers = (window.__oldWorkers ?? 0) + 1;
        return new W(URL.createObjectURL(new Blob([code], { type: "text/javascript" })), opts);
      };
    });
    const p = await c.newPage(); watch(p, "old web view");
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1500);
    await launch(p, sample(/Document\.pdf$/));
    const ok = await ready(p);
    const got = await p.evaluate(() => ({ cant: !!document.querySelector(".obk .bk-cant"), page: !!document.querySelector(".obk canvas"), workers: window.__oldWorkers ?? 0 }));
    check("older web view: a PDF opens (no Promise.withResolvers in the page or its workers)", ok && !got.cant && got.page && got.workers > 0, got);
    await c.close();
  }

  await b.close();
  fs.rmSync(SAMPLES, { recursive: true, force: true });
  const failed = Object.entries(results).filter(([, v]) => v !== "ok");
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`);
  if (errs.length) console.log("page errors:\n" + errs.join("\n"));
  process.exit(failed.length || errs.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
