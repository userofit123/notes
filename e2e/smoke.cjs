// A first look at Notes in a real browser, on a computer and on a phone, against a fresh server with AUTH=off:
// the first-note welcome, a rich note and a Markdown note written and saved on the server, a folder, a menu,
// Settings, and on the phone the panes one at a time with Back. Fails (exit 1) on any failed check or page error.
//   NOTES_URL=http://localhost:8099/ node e2e/smoke.cjs [screenshot dir]
const { chromium, devices } = require("playwright");
const URL = process.env.NOTES_URL ?? "http://localhost:8099/";
const out = process.argv[2];
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };
const shot = (p, n) => (out ? p.screenshot({ path: `${out}/${n}.png` }) : null);

(async () => {
  const b = await chromium.launch();
  const page = async (opts) => {
    const c = await b.newContext(opts), p = await c.newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => errs.push(e.message));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_/.test(m.text()) && errs.push("console: " + m.text().slice(0, 300)));
    return p;
  };
  const onServer = (p) => p.evaluate(async () => (await (await fetch("api/notebook")).json()));
  const saved = (p) => p.waitForFunction(() => document.querySelector(".nb-state")?.textContent.trim() === "Saved", null, { timeout: 8000 });

  // rows move when a search filters the list and when it's cleared (they don't snap): the leaving and coming rows
  // are seen part way through their fade for a few frames
  const rowMotion = (p) => p.evaluate(() => new Promise((done) => {
    const seen = new Set(), t0 = performance.now();
    // (counted only when the row is seen part way: neither fully shown nor gone, so a row that snaps doesn't count)
    const look = () => { for (const e of document.querySelectorAll(".n-items > li")) for (const c of e.classList) if (/-(leave|enter)-active$/.test(c)) { const o = +getComputedStyle(e).opacity; if (o > 0.05 && o < 0.95) seen.add(c.replace(/^.*-(leave|enter)-active$/, "$1")); }
      // (watched for a second: a click on a toast's Undo first waits for the toast to settle, so the row comes back up to
      // ~350ms after the watch starts, then moves for ~200ms)
      if (performance.now() - t0 < 1000) requestAnimationFrame(look); else done([...seen]); };
    requestAnimationFrame(look);
  }));
  // ---- a computer ----
  const d = await page({ viewport: { width: 1280, height: 800 } });
  await d.goto(URL); await d.waitForSelector(".nb");
  check("the whole app shows before the first note", await d.locator(".n-nav").isVisible() && await d.locator(".nb-top .nb-newbtn").isVisible());
  await shot(d, "desk-first");
  await d.locator(".n-empty-go button", { hasText: "New note" }).click();
  await d.locator(".nb-title").fill("Shopping list");
  await d.keyboard.press("Enter");
  await d.keyboard.type("Milk and **bread**");
  await saved(d);
  let s = await onServer(d);
  check("the rich note is on the server", s.notes.length === 1, s);
  await d.click(".nb-navsec .ib[aria-label='New folder']");
  await d.locator(".ask-catch input").fill("Recipes"); await d.keyboard.press("Enter");
  await d.waitForTimeout(600);
  s = await onServer(d);
  check("the folder is on the server", s.folders.some((f) => f.name === "Recipes"), s.folders);
  await d.locator(".nb-top .nb-newmore").click();
  await d.getByText("New Markdown note", { exact: true }).click();
  await d.locator(".nb-title").fill("Ideas");
  await d.locator(".nb-plain .cm-content").fill("# Plans\n\n- one\n- two");
  await saved(d);
  await d.getByRole("button", { name: "View this note" }).click(); // (R) the View button beside Pin shows a Markdown note as it looks
  check("a Markdown note shows as it looks", await d.locator(".nb-body h1, .ProseMirror h1").first().isVisible());
  await d.getByRole("button", { name: /^Viewing/ }).click(); // back to writing
  // (R) the computer's top rows line up: the sidebar's row, the list's header and the tab row end on one line
  const rows = await d.evaluate(() => [".nb-viewbar", ".nb-lhead-d", ".nb-top"].map((x) => Math.round(document.querySelector(x).getBoundingClientRect().bottom)));
  check("the panes' first rows line up", new Set(rows).size === 1, rows);
  const top0 = await d.evaluate(() => document.querySelector(".nb-title").getBoundingClientRect().top);
  await d.locator(".n-nav .n-box", { hasText: "All notes" }).click(); await d.waitForTimeout(300);
  await d.locator(".n-item", { hasText: "Shopping list" }).click({ modifiers: ["Control"] }); await d.waitForTimeout(500);
  const top1 = await d.evaluate(() => document.querySelector(".nb-title").getBoundingClientRect().top);
  check("a second tab doesn't move the note", (await d.locator(".nb-tab").count()) === 2 && Math.abs(top1 - top0) < 1, [top0, top1]);
  await d.locator(".nb-tab-b", { hasText: "Ideas" }).click(); await d.waitForTimeout(300);
  await d.locator(".n-rbar .ib[aria-label='More for this note']").click();
  check("the note's menu opens", await d.locator(".ctx").isVisible());
  await shot(d, "desk-menu");
  await d.keyboard.press("Escape");
  // the sidebar as one tree: the folder and its notes in one column, and a note dragged into a folder moves there
  await d.locator(".nb-viewseg [aria-label='Tree']").click(); await d.waitForTimeout(400);
  check("the tree shows the notes in the sidebar", await d.locator(".nb-tree .nb-tnote", { hasText: "Shopping list" }).isVisible());
  await d.locator(".nb-tree .nb-tnote", { hasText: "Shopping list" }).dragTo(d.locator(".nb-tree .nb-tfold", { hasText: "Recipes" }));
  await d.waitForTimeout(900);
  await d.locator(".nb-viewseg [aria-label='Panels']").click(); await d.waitForTimeout(400);
  await d.locator(".n-nav .n-box", { hasText: "Recipes" }).click(); await d.waitForTimeout(400);
  check("a note dragged onto a folder moves into it", await d.locator(".n-list .n-item", { hasText: "Shopping list" }).isVisible());
  // and in the panels view, from the list onto a folder in the sidebar
  await d.locator(".n-list .n-item", { hasText: "Shopping list" }).dragTo(d.locator(".n-nav .n-box", { hasText: "All notes" }));
  await d.waitForTimeout(700);
  await d.locator(".n-nav .n-box", { hasText: "Recipes" }).click(); await d.waitForTimeout(400);
  check("a note dragged from the list onto All notes leaves its folder", (await d.locator(".n-list .n-item", { hasText: "Shopping list" }).count()) === 0);
  // a double-click on the sidebar's empty space makes a folder
  // in the tree one click closes an open folder and one opens it, also when another place is the selected one
  const recipes = d.locator(".nb-tree .nb-tfold", { hasText: "Recipes" }), isOpen = () => recipes.getAttribute("aria-expanded");
  if ((await isOpen()) !== "true") { await recipes.click(); await d.waitForTimeout(600); }
  await d.locator(".nb-viewseg [aria-label='Panels']").click(); await d.waitForTimeout(400);
  await d.locator(".n-nav .n-box", { hasText: "All notes" }).click(); await d.waitForTimeout(300);
  await d.locator(".nb-viewseg [aria-label='Tree']").click(); await d.waitForTimeout(400);
  const folds = [await isOpen()];
  for (let i = 0; i < 2; i++) { await recipes.click(); await d.waitForTimeout(600); folds.push(await isOpen()); }
  check("one click closes an open folder in the tree that isn't selected, and one opens it", folds.join() === "true,false,true", folds);
  const navBox = await d.locator(".n-nav").boundingBox();
  const foot = await d.locator(".n-nav .nb-navend").boundingBox().catch(() => null); // above the foot (Files, Recently deleted, Settings)
  await d.mouse.dblclick(navBox.x + navBox.width / 2, (foot ? foot.y : navBox.y + navBox.height) - 40); await d.waitForTimeout(300);
  check("a double-click on empty sidebar space asks for a folder name", await d.locator(".ask-catch input").isVisible());
  await d.keyboard.press("Escape"); await d.waitForTimeout(200);
  await d.locator(".n-nav .n-box", { hasText: "All notes" }).click(); await d.waitForTimeout(400);
  // (R) a computer's search drops its results down under the box; the sidebar and the list stay as they are
  const rowsBefore = await d.locator(".n-list .n-item").count();
  await d.locator(".nb-top-searchbtn").click(); await d.waitForTimeout(250); await d.locator(".nb-spanel input").fill("Shopping"); await d.waitForTimeout(300);
  check("search shows its results in the search panel and leaves the list", (await d.locator(".nb-sres", { hasText: "Shopping list" }).count()) === 1 && (await d.locator(".n-list .n-item").count()) === rowsBefore);
  await d.keyboard.press("Escape"); await d.waitForTimeout(250);
  // rows move when one is deleted and when Undo brings it back (they don't snap)
  await d.locator(".n-list .n-item").first().click({ button: "right" });
  const gone = rowMotion(d); await d.locator(".menu-catch [role=menuitem]", { hasText: /^Delete/ }).first().click(); const out1 = await gone;
  const back = rowMotion(d); await d.locator(".toast button, [role=status] button", { hasText: "Undo" }).first().click(); const out2 = await back;
  check("rows move when a note is deleted and brought back (computer)", out1.includes("leave") && out2.includes("enter"), { filter: out1, clear: out2 });
  await d.keyboard.press("Control+,");
  check("Settings open", await d.locator(".set").isVisible());
  await shot(d, "desk-settings");

  // ---- (audit P-B1) opening a note never saves it: only a real edit does, whatever blocks it holds ----
  {
    const api = (path, opt) => fetch(new globalThis.URL(path, URL), opt).then((r) => r.json());
    const BLOCKS = {
      heading: "<h2>A heading</h2><p>Text under it.</p>",
      list: "<ul><li><p>One</p></li><li><p>Two</p></li></ul>",
      checklist: '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Done</p></li><li data-type="taskItem" data-checked="false"><p>To do</p></li></ul>',
      table: "<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>",
      code: '<pre><code class="language-js">const a = 1;</code></pre>',
      quote: "<blockquote><p>Said once.</p></blockquote>",
      rtl: "<p>\u0645\u0631\u062d\u0628\u0627 hello</p><p>Line two</p>",
    };
    const ids = {};
    for (const [k, body] of Object.entries(BLOCKS)) {
      const id = crypto.randomUUID(); ids[k] = id;
      await api("api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id, title: `Open only ${k}`, body, type: "rich", folder: null, pinned: false, at: Date.now() - 86400e3, created: Date.now() - 86400e3 }, base: null }) });
    }
    const revs = async () => Object.fromEntries((await api("api/notebook")).notes.map((n) => [n.id, n.rev]));
    const before = await revs();
    await d.goto(URL); await d.waitForSelector(".nb.desk"); await d.waitForTimeout(1500);
    for (const k of Object.keys(BLOCKS)) {
      await d.locator(".n-items .n-item", { hasText: `Open only ${k}` }).first().click(); await d.waitForTimeout(1800);
    }
    await d.locator(".n-items .n-item").first().click(); await d.waitForTimeout(2500);
    const after = await revs();
    const changed = Object.entries(ids).filter(([, id]) => after[id] !== before[id]).map(([k]) => k);
    check("opening a note saves nothing, whatever blocks it holds", !changed.length, { changed });
    // and a real edit still saves
    await d.locator(".n-items .n-item", { hasText: "Open only checklist" }).first().click(); await d.waitForTimeout(800);
    await d.locator(".n-read:not(.nb-side) .nb-doc .ProseMirror p:visible").last().click(); await d.keyboard.type("more"); await d.waitForTimeout(3000);
    const edited = await revs();
    check("a real edit still saves", edited[ids.checklist] > after[ids.checklist], { before: after[ids.checklist], now: edited[ids.checklist] });
  }

  // ---- a phone ----
  const ph = await page({ ...devices["Pixel 7"] });
  await ph.goto(URL); await ph.waitForSelector(".nb.is-phone");
  check("the phone shows one pane", (await ph.locator(".n-list:visible, .n-read:visible, .n-nav:visible").count()) === 1);
  await ph.locator(".n-items .n-item").first().tap();
  check("a note opens full screen", await ph.locator(".n-read .nb-title").isVisible());
  await shot(ph, "phone-note");
  await ph.locator(".n-rbar .s-back").tap(); await ph.waitForTimeout(500);
  await ph.locator(".nb-side-btn[aria-label=Folders]:visible").first().tap(); await ph.waitForTimeout(500);
  check("the sidebar button opens the folders", await ph.locator(".n-nav.nb-drawer").isVisible());
  const wide = await ph.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  check("nothing runs off the phone's screen", wide);
  await shot(ph, "phone-folders");
  await ph.locator(".n-nav.nb-drawer .n-box", { hasText: "All notes" }).tap(); await ph.waitForTimeout(600);
  await ph.locator("button[aria-label^='Search notes']").tap(); await ph.waitForTimeout(400);
  const pf = rowMotion(ph); await ph.locator(".n-search input").fill("Shopping"); const pOut1 = await pf;
  const pc = rowMotion(ph); await ph.locator(".n-search input").fill(""); const pOut2 = await pc;
  check("rows move when a search filters and clears the list (phone)", pOut1.includes("leave") && pOut2.includes("enter"), { filter: pOut1, clear: pOut2 });

  await b.close();
  const failed = Object.entries(results).filter(([, v]) => v !== "ok");
  console.log(JSON.stringify({ results, errs }, null, 1));
  process.exit(failed.length || errs.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
