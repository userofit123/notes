// A first look at Notes in a real browser, on a computer and on a phone, against a fresh server with AUTH=off:
// the blank note it opens on, a rich note and a Markdown note written and saved on the server, a folder, a menu,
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
    // (counted only when the row's opacity really runs over some time, so a row that snaps doesn't count. Read from the
    // animation itself: on a busy computer one slow frame can pass over the whole fade, and no part of it was ever seen)
    const look = () => { for (const e of document.querySelectorAll(".n-items > li")) for (const c of e.classList) if (/-(leave|enter)-active$/.test(c)) { if (e.getAnimations().some((a) => a.effect.getComputedTiming().duration > 50 && a.effect.getKeyframes().some((k) => "opacity" in k))) seen.add(c.replace(/^.*-(leave|enter)-active$/, "$1")); }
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
  // (R) with no note open, Notes opens on a blank one, the cursor in it: what's typed is the note. Opened again and again
  // without writing, it leaves nothing on the server or on the device
  const inTitle = (p) => p.waitForFunction(() => document.activeElement?.classList.contains("nb-title") && !document.activeElement.value, null, { timeout: 8000 }).then(() => true, () => false);
  const onDevice = (p) => p.evaluate(async () => { let n = 0; for (const { name } of await indexedDB.databases()) n += await new Promise((done) => { const q = indexedDB.open(name); q.onerror = () => done(0);
    q.onsuccess = () => { const db = q.result; if (!db.objectStoreNames.contains("notes")) { db.close(); return done(0); } const c = db.transaction("notes").objectStore("notes").count(); c.onsuccess = () => { db.close(); done(c.result); }; }; }); return n; });
  let blank = await inTitle(d);
  for (let i = 0; i < 4; i++) { await d.reload(); await d.waitForSelector(".nb"); blank = await inTitle(d) && blank; }
  await d.waitForTimeout(1500);
  const left = { server: (await onServer(d)).notes.length, device: await onDevice(d), tabs: await d.locator(".nb-tab").count() };
  check("with no note open, Notes opens on a blank note with the cursor in it (computer), and leaves no empty notes", blank && !left.server && !left.device && left.tabs === 1, { blank, left });
  await d.keyboard.type("Shopping list");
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
  // in the tree one click closes an open folder and one opens it, also when another place is the selected one
  const recipes = d.locator(".nb-tree .nb-tfold", { hasText: "Recipes" }), isOpen = () => recipes.getAttribute("aria-expanded");
  if ((await isOpen()) !== "true") { await recipes.click(); await d.waitForTimeout(600); }
  await d.locator(".nb-viewseg [aria-label='Panels']").click(); await d.waitForTimeout(400);
  await d.locator(".n-nav .n-box", { hasText: "All notes" }).click(); await d.waitForTimeout(300);
  await d.locator(".nb-viewseg [aria-label='Tree']").click(); await d.waitForTimeout(400);
  const folds = [await isOpen()];
  for (let i = 0; i < 2; i++) { await recipes.click(); await d.waitForTimeout(600); folds.push(await isOpen()); }
  check("one click closes an open folder in the tree that isn't selected, and one opens it", folds.join() === "true,false,true", folds);
  await d.locator(".nb-viewseg [aria-label='Panels']").click(); await d.waitForTimeout(400);
  await d.locator(".n-nav .n-box", { hasText: "Recipes" }).click(); await d.waitForTimeout(400);
  check("a note dragged onto a folder moves into it", await d.locator(".n-list .n-item", { hasText: "Shopping list" }).isVisible());
  // and in the panels view, from the list onto a folder in the sidebar
  await d.locator(".n-list .n-item", { hasText: "Shopping list" }).dragTo(d.locator(".n-nav .n-box", { hasText: "All notes" }));
  await d.waitForTimeout(700);
  await d.locator(".n-nav .n-box", { hasText: "Recipes" }).click(); await d.waitForTimeout(400);
  check("a note dragged from the list onto All notes leaves its folder", (await d.locator(".n-list .n-item", { hasText: "Shopping list" }).count()) === 0);
  // a double-click on the sidebar's empty space makes a folder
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

  // ---- (R) which note opens, where a new one goes, and preview tabs ----
  {
    const api = (path, body) => fetch(new globalThis.URL(path, URL), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const folder = (await onServer(d)).folders.find((f) => f.name === "Recipes").id;
    for (const [i, title] of ["Tab one", "Tab two", "Tab three"].entries()) await api("api/notebook/note", { note: { id: crypto.randomUUID(), title, body: "<p>Words</p>", type: "rich", folder: null, pinned: false, at: Date.now() - i * 1000, created: Date.now() }, base: null });
    const p = await page({ viewport: { width: 1280, height: 800 } });
    await p.goto(URL); await p.waitForSelector(".nb.desk .n-items .n-item"); await inTitle(p);
    const tabs = () => p.evaluate(() => [...document.querySelectorAll(".nb-top .nb-tab[data-tab]:not(.nb-tab-leave-active)")].map((e) => e.querySelector(".nb-tab-b").textContent.trim() + (e.classList.contains("preview") && getComputedStyle(e).outlineStyle === "dashed" && getComputedStyle(e.querySelector("bdi")).fontStyle === "italic" ? " (preview)" : "")).join(", "));
    const row = (t) => p.locator(".n-items .n-item", { hasText: t }).first(), beat = () => p.waitForTimeout(500), seen = {};
    await row("Tab one").click(); await beat(); seen.one = await tabs();
    await row("Tab two").click(); await beat(); seen.two = await tabs();
    await p.locator(".n-read .nb-doc .ProseMirror").click(); await beat(); seen.clicked = await tabs();
    await row("Tab three").click(); await beat(); seen.three = await tabs();
    await p.reload(); await p.waitForSelector(".nb-tab"); await beat(); seen.reopened = await tabs(); seen.title = await p.locator(".nb-title").inputValue();
    await row("Tab one").click(); await beat(); seen.again = await tabs();
    await row("Tab three").dblclick(); await beat(); seen.full = await tabs();
    check("one click previews a note in one tab (dashed, italic) that the next click reuses; a click in the note or a double click keeps it", seen.one === "Tab one (preview)" && seen.two === "Tab two (preview)" && seen.clicked === "Tab two"
      && seen.three === "Tab two, Tab three (preview)" && seen.again === "Tab two, Tab one (preview)" && seen.full === "Tab two, Tab three", seen);
    check("the note that was open shows again when Notes opens", seen.reopened === "Tab two, Tab three (preview)" && seen.title === "Tab three", seen);
    // a new note goes in no folder, whatever folder is shown; only the folder's own button puts it there
    const written = (p) => p.evaluate(async () => { const { notes } = await (await fetch("api/notebook")).json(); return (await (await fetch("api/notebook/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: notes.map((n) => n.id) }) })).json()).notes; });
    const made = {}, make = async (name, go) => { await p.locator(".n-nav .n-box", { hasText: "Recipes" }).click(); await beat(); await go(); await inTitle(p); await p.keyboard.type(name); await beat(); await saved(p);
      made[name] = { in: (await written(p)).find((n) => n.title === name)?.folder, shown: await p.locator(".n-items .n-item.on", { hasText: name }).count() === 1 }; };
    await make("From the top bar", () => p.locator(".nb-top .nb-newbtn .btn", { hasText: "New note" }).or(p.locator(".nb-top .btn[aria-label='New note']")).first().click());
    await make("From the keyboard", () => p.keyboard.press("Control+n"));
    await make("From the menu", async () => { await p.locator(".nb-top .nb-newmore").click(); await p.getByText("New Markdown note", { exact: true }).click(); });
    await make("In the folder", () => p.locator(".nb-ladd").click());
    check("a new note goes in no folder and shows in the list; the folder's own button puts it in the folder", Object.entries(made).every(([k, v]) => v.shown && v.in === (k === "In the folder" ? folder : null)), made);
    await p.context().close();
  }

  // ---- files from the computer go where they are dropped; New › Import files goes into the open folder ----
  {
    const top = (await onServer(d)).folders.find((f) => f.name === "Recipes").id, sub = crypto.randomUUID();
    await fetch(new globalThis.URL("api/notebook/folder", URL), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: sub, name: "Soups", parent: top }) });
    const p = await page({ viewport: { width: 1280, height: 800 } });
    await p.goto(URL); await p.waitForSelector(".nb.desk .n-items .n-item");
    const nav = (name) => p.locator(".n-nav .n-box", { hasText: name }).first(), lit = [];
    const over = async (at, name, folder) => { const files = await p.evaluateHandle((n) => { const t = new DataTransfer(); t.items.add(new File(["words"], `${n}.md`, { type: "text/markdown" })); return t; }, name);
      await at.dispatchEvent("dragover", { dataTransfer: files }); await p.waitForTimeout(200);
      // (the same folder shows in the sidebar and in the list: only the row held over lights up)
      lit.push([await p.locator(".nb .drop").count(), await p.locator(".nb .drop").filter({ hasText: folder }).count(), await p.locator(".n-list.dropping").count()].join()); await at.dispatchEvent("drop", { dataTransfer: files }); await p.waitForTimeout(900); };
    await over(nav("Recipes"), "On a sidebar row", "Recipes");
    await nav("Recipes").click(); await p.waitForTimeout(600);
    await over(p.locator(".n-list :is(.nb-subrow, .nb-tile)", { hasText: "Soups" }).first(), "On a subfolder", "Soups");
    await nav("Recipes").click(); await p.waitForTimeout(600);
    await p.locator(".nb-top .nb-newmore").click();
    const [pick] = await Promise.all([p.waitForEvent("filechooser"), p.getByRole("menuitem", { name: "Import files or books…" }).click()]);
    await pick.setFiles({ name: "From the New menu.md", mimeType: "text/markdown", buffer: Buffer.from("words") }); await p.waitForTimeout(2500);
    // in the tree, a note's row takes files into the note's folder; beside everything, a file is refused (the browser would open it)
    await p.locator(".nb-viewseg button").first().click(); await p.waitForTimeout(600);
    const inTree = p.locator(".nb-tree .nb-tnote", { hasText: "On a sidebar row" }).first();
    if (!(await inTree.count())) { await p.locator(".nb-tree .nb-tfold", { hasText: "Recipes" }).click(); await p.waitForTimeout(600); }
    await over(inTree, "On a note in the tree", "Recipes");
    const stray = await p.evaluate(() => [".nb-top", ".n-read", "body"].map((s) => ["dragover", "drop"].map((type) => { const t = new DataTransfer(); t.items.add(new File(["x"], "stray.md")); return !document.querySelector(s).dispatchEvent(new DragEvent(type, { dataTransfer: t, bubbles: true, cancelable: true })); }).join()).join(" "));
    check("a file dropped beside everything never opens in place of Notes", stray === "true,true true,true true,true", stray);
    await p.waitForTimeout(1500);
    const all = await p.evaluate(async () => { const { notes } = await (await fetch("api/notebook")).json(); return (await (await fetch("api/notebook/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: notes.map((n) => n.id) }) })).json()).notes; });
    const at = ["On a sidebar row", "On a subfolder", "From the New menu", "On a note in the tree"].map((t) => all.find((n) => n.title === t)?.folder);
    check("a file dropped on a folder's row goes into that folder (only that row lights up), and New › Import files into the open one", at.join() === [top, sub, top, top].join() && lit.join(" ") === "1,1,0 1,1,0 1,1,0", { at, top, sub, lit });
    await p.context().close();
  }

  // ---- the formatting bar stuck at the top of a long note: a small gap, and no words showing in it ----
  {
    await fetch(new globalThis.URL("api/notebook/note", URL), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id: crypto.randomUUID(), title: "A long one", body: "<p>Words</p>".repeat(80), type: "rich", folder: null, pinned: false, at: Date.now(), created: Date.now() }, base: null }) });
    const p = await page({ viewport: { width: 1280, height: 800 } });
    await p.goto(URL); await p.locator(".n-items .n-item", { hasText: "A long one" }).click();
    // (the note, its bar and its formatting tools are all there, and it's long enough to scroll)
    await p.waitForFunction(() => { const page = document.querySelector(".nb > .n-read"); return page?.querySelector(".nb-title")?.value === "A long one" && page.querySelector(".nb-tools")?.getBoundingClientRect().height > 0 && document.querySelector("#nb-notebar .n-rbar") && page.scrollHeight > page.clientHeight + 600; });
    await p.locator(".nb > .n-read").evaluate((e) => (e.scrollTop = 600)); await p.waitForTimeout(400);
    const stuck = await p.evaluate(() => { const page = document.querySelector(".nb > .n-read"), t = page.querySelector(".nb-tools").getBoundingClientRect(), bar = document.querySelector("#nb-notebar");
      // (the note's bar is above the scrolling page on a computer) the tools sit at the top of the page, and the page 8px
      // under the bar: words are cut off at the page's edge, so none show in the gap
      return { gap: Math.round(t.top - bar.getBoundingClientRect().bottom), atTop: Math.round(t.top - page.getBoundingClientRect().top) }; });
    check("a stuck formatting bar sits 8px under the note's bar, and no words show in the gap", stuck.gap === 8 && stuck.atTop === 0, stuck);
    await shot(p, "desk-stuck-tools");
    await p.context().close();
  }

  // ---- a phone ----
  const ph = await page({ ...devices["Pixel 7"] });
  await ph.goto(URL); await ph.waitForSelector(".nb.is-phone");
  check("the phone opens on a blank note with the cursor in it", await inTitle(ph) && await ph.locator(".n-read .nb-title").isVisible());
  await shot(ph, "phone-first");
  await ph.locator(".n-rbar .s-back").tap(); await ph.waitForTimeout(600);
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
