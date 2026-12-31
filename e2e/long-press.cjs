// (R, 0.1.27) "in mobile, in a note, when i touch a word and hold, it enters select mode, but it also opens the notes
// context menu". A phone (360, 390, touch), in a note: a long press on a word selects it, and the note's menu doesn't
// open, in a rich note, a Markdown note, a note being read (View) and a PDF's words. Unchanged: a long press on a row
// and on an empty place opens a menu, and a computer's right-click in a note opens the note's menu. Android fires, after the
// finger has stayed down a moment, a "contextmenu" PointerEvent (pointerType touch) at the finger, and selects the word
// unless the page stops that event: this check holds a finger down (touch events) and sends that event as Android does.
const { chromium } = require("playwright");
const path = require("path"), fs = require("fs"), os = require("os"), { execFileSync } = require("child_process");
const crypto = require("crypto");
const URL_ = (process.env.NOTES_URL ?? "http://localhost:8099/").replace(/\/?$/, "/");
const SAMPLES = fs.mkdtempSync(path.join(os.tmpdir(), "hold-"));
execFileSync(process.execPath, [path.join(__dirname, "book-samples.cjs"), SAMPLES]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const put = (n) => fetch(URL_ + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: n }) });
  await put({ id: crypto.randomUUID(), title: "Hold rich", body: "<p>Several plain words to hold</p><p>Second line here</p>", type: "rich", folder: null });
  await put({ id: crypto.randomUUID(), title: "Hold md", body: "Several plain words to hold\n\nSecond line here\n", type: "plain", folder: null });
  const out = {};
  // NOTES_URL=http://localhost:8099/ node e2e/long-press.cjs  (a fresh server, AUTH=off). Exit 1 if a check fails.
  { const d = await b.newContext({ viewport: { width: 1440, height: 860 } }); const p = await d.newPage(); await p.goto(URL_ + "?e2e"); await sleep(2500);
    await p.locator(".nb-top .nb-newmore").click(); await sleep(300);
    const [fc] = await Promise.all([p.waitForEvent("filechooser"), p.getByRole("menuitem", { name: /Import files or books/ }).click()]);
    await fc.setFiles([path.join(SAMPLES, "The Sample Document.pdf")]); await sleep(3000); await d.close(); }
  for (const W of [360, 390]) {
    const c = await b.newContext({ viewport: { width: W, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const p = await c.newPage(); const s = await c.newCDPSession(p);
    await p.goto(URL_ + "?e2e"); await sleep(2500);
    const here = p.locator("button:visible", { hasText: /^On this phone/ }); if (await here.count()) { await here.first().tap(); await sleep(1500); }
    await p.waitForSelector(".nb");
    // a finger held down, then Android's long-press event where it is; gives whether the page stopped it
    const hold = async (x, y) => {
      await s.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await sleep(550);
      const stopped = await p.evaluate(([x, y]) => { const t = document.elementFromPoint(x, y); const e = new PointerEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerType: "touch", isPrimary: true, button: 0 }); return !t.dispatchEvent(e); }, [x, y]);
      await sleep(150); await s.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(600);
      return stopped;
    };
    const menu = () => p.evaluate(() => !!document.querySelector(".menu-catch"));
    const back = async () => { await p.keyboard.press("Escape"); await sleep(300); await p.evaluate(() => window.notesBack?.()); await sleep(600); };
    const wordAt = (sel) => p.evaluate((sel) => {
      const ta = document.querySelector(".nb-plain textarea, textarea.nb-plain");
      if (sel === "md" && ta) { const cs = getComputedStyle(ta), cv = document.createElement("canvas").getContext("2d"); cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; const r = ta.getBoundingClientRect();
        return { x: r.left + parseFloat(cs.paddingLeft) + cv.measureText("Several plain wo").width, y: r.top + parseFloat(cs.paddingTop) + parseFloat(cs.lineHeight) / 2, focusBefore: null }; }
      const el = document.querySelector(sel === "md" ? ".nb-plain .cm-line" : ".nb-body p");
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode()) && !n.textContent.includes("words"));
      const i = n.textContent.indexOf("words"), r = document.createRange(); r.setStart(n, i + 1); r.setEnd(n, i + 3); const b = r.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }, sel);
    for (const [kind, name] of [["rich", "Hold rich"], ["md", "Hold md"]]) {
      await p.locator(".n-list .n-item", { hasText: name }).first().tap(); await sleep(1500);
      const pt = await wordAt(kind);
      const scroll0 = await p.evaluate(() => document.querySelector(".n-read")?.scrollTop ?? 0);
      const stopped = await hold(pt.x, pt.y);
      const k = `${W} ${kind === "md" ? "Markdown" : "rich"}`;
      out[`${k}: the note's menu stays shut`] = !(await menu());
      out[`${k}: the phone may select the word (the long press isn't stopped)`] = !stopped;
      out[`${k}: the note stays where it was (no scroll)`] = (await p.evaluate(() => document.querySelector(".n-read")?.scrollTop ?? 0)) === scroll0;
      await back();
    }
    // a note being read (View): its words are the phone's to select; a book's (PDF) text too
    await p.locator(".n-list .n-item", { hasText: "Hold rich" }).first().tap(); await sleep(1500);
    // View on (want true) or off: the note's ⋮ menu has "View" while editing and "Edit" while reading
    const toView = async (want = true) => {
      // (at 390 and up the bar has its own View button, under that it's in the ⋮ menu)
      const bar = p.locator(".nb-viewbtn:visible").first(); const on = (await bar.count()) ? await bar.getAttribute("aria-pressed") === "true" : null; if (on === want) return;
      if (await bar.count()) { await bar.tap({ timeout: 5000 }); await sleep(800); return; }
      await p.locator("button[aria-label='More for this note']:visible").first().tap({ timeout: 5000 }); await sleep(500);
      const item = p.locator(".menu-catch [role=menuitem]", { hasText: want ? /^View\b/ : /^Edit\b/ }).first();
      if (await item.count()) await item.tap({ timeout: 5000 }); else await p.keyboard.press("Escape");
      await sleep(800); };
    await toView().catch(() => {});
    const viewing = await p.evaluate(() => document.querySelector(".nb-body")?.getAttribute("contenteditable") === "false");
    const vp = await wordAt("rich");
    const vs = await hold(vp.x, vp.y);
    const vm = await menu();
    out[`${W} View: the note's menu stays shut, the word can be selected`] = viewing && !vm && !vs;
    await p.keyboard.press("Escape"); await sleep(300); await toView(false).catch(() => {}); await back();
    await p.locator(".n-list .n-item", { hasText: "The Sample Document" }).first().tap(); await sleep(4000);
    const pp = await p.evaluate(() => { const sp = [...document.querySelectorAll(".textLayer span")].find((e) => e.textContent.trim().length > 3 && e.getBoundingClientRect().width > 20); if (!sp) return null; const r = sp.getBoundingClientRect(); return { x: r.x + Math.min(12, r.width / 2), y: r.y + r.height / 2 }; });
    if (pp) { const ps = await hold(Math.round(pp.x), Math.round(pp.y)); out[`${W} PDF: a long press on its words leaves them to the phone`] = !(await menu()) && !ps; }
    else out[`${W} PDF: a long press on its words leaves them to the phone`] = "no text layer";
    await back();
    // must not change: a long press on a row, and on an empty place in the list, still opens a menu
    const row = await p.locator(".n-list .n-item", { hasText: "Hold rich" }).first().boundingBox();
    await hold(Math.round(row.x + row.width / 2), Math.round(row.y + row.height / 2));
    out[`${W}: a long press on a row still opens its menu`] = await menu(); await back();
    const list = await p.locator(".n-list").first().boundingBox();
    await hold(Math.round(list.x + list.width / 2), Math.round(list.y + list.height - 40));
    out[`${W}: a long press on an empty place still opens the menu`] = await menu(); await back();
    await c.close();
  }
  // must not change: a computer's right-click in a note's words opens the note's menu
  const d = await b.newContext({ viewport: { width: 1440, height: 860 } }); const p = await d.newPage();
  await p.goto(URL_ + "?e2e"); await sleep(2500);
  await p.locator(".n-list .n-item", { hasText: "Hold rich" }).first().click(); await sleep(1500);
  const bx = await p.locator(".nb-body p").first().boundingBox();
  await p.mouse.click(bx.x + 30, bx.y + bx.height / 2, { button: "right" }); await sleep(600);
  out["1440: a right-click in a note's words opens its menu"] = await p.evaluate(() => !!document.querySelector(".menu-catch"));
  console.log(JSON.stringify(out, null, 1));
  const bad = Object.entries(out).filter(([, v]) => v !== true).map(([k]) => k);
  console.log(bad.length ? "FAILED: " + bad.join(" | ") : "all passed");
  await b.close(); fs.rmSync(SAMPLES, { recursive: true, force: true });
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e.message.split("\n")[0]); process.exit(1); });
