// The touch release gate (R: "you are missing extremely basic things"): Notes with a real finger, on phones at 360 and
// 390 wide (and a small phone turned sideways), and with a mouse at computer widths, against a fresh server with
// AUTH=off. A release fails (exit 1) if any check fails or the page throws. What it checks, on every screen it opens:
//  - long content scrolls with a finger (touch swipes, not a mouse wheel): the list, every Settings page, the menu sheet
//  - each visible button is a full touch target, inside the screen, and nothing lies on top of it
//  - the formatting bar shows only while the keyboard is open, sits on it, and what you type stays above it
//  - nothing sits under a note's title (its place and edit time are in the note's bar)
//  - Copy note copies the title and the note
//  - a setting changed on one device doesn't change another device (every device keeps its own settings)
//  - a computer's formatting bar leaves no gap before Undo wider than one button, at each width
//   NOTES_URL=http://localhost:8099/ node e2e/touch.cjs [screenshot dir]
// It is made of parts, each with pages of its own. All of them in one run take long on a slow computer, so they can be
// shared out over several runs, each against a fresh server of its own: TOUCH_RUN=2/6 is the second of six. Together the
// runs do every part once. TOUCH_ONLY="a phone's search" does only the parts with those words in their name.
const { chromium } = require("playwright");
const URL = (process.env.NOTES_URL ?? "http://localhost:8099/").replace(/\/?$/, "/");
const out = process.argv[2];
const results = {}, errs = [];
// (said at once: a run that is stopped halfway has told what it found)
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : " " + results[name]}`); };
const [RUN, RUNS] = (process.env.TOUCH_RUN ?? "1/1").split("/").map(Number), ONLY = process.env.TOUCH_ONLY;
if (!(RUN >= 1 && RUN <= RUNS)) throw new Error("TOUCH_RUN is like 2/6");
let parts = 0, did = 0;
// One part. One that stops halfway is a failed check, and the parts after it still run.
async function part(name, run) {
  if (parts++ % RUNS !== RUN - 1 || (ONLY && !name.includes(ONLY))) return;
  did++;
  const t0 = Date.now();
  try { await run(); } catch (e) { check(`${name}: ran to its end`, false, String(e?.stack ?? e).split("\n").filter((l, i) => !i || /touch\.cjs/.test(l)).slice(0, 3).join(" ")); }
  for (const c of browser.contexts()) await c.close().catch(() => {});
  console.log(`     (${name}: ${Math.round((Date.now() - t0) / 1000)} s)`);
}
const shot = (p, n) => (out ? p.screenshot({ path: `${out}/${n}.png` }) : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// (BP-18) Waiting for the page as well as for a time. Every page gets a small counter (QUIET below) of what it is still
// doing: animations and transitions that end, requests to the server, notebook database writes, and short timers (up
// to 1.3 s: a save after typing, a menu that closes). calm(ms) waits the time it always did, then on until every open
// page has been quiet for a few looks in a row (3 s more at most), so a slow computer gets the time it needs. The
// time stays as a floor: some steps start their animation a quarter of a second after the tap, or go quiet between
// two stages, so "quiet" alone can come too early. Short waits (under 250 ms) and waits measured on purpose stay plain
// sleeps.
const QUIET = () => {
  const st = window.setTimeout, ct = window.clearTimeout, of = window.fetch, timers = new Set();
  let fetches = 0, idb = 0;
  window.fetch = function (...a) {
    if (/\/api\/events/.test(String(a[0]?.url ?? a[0]))) return of.apply(this, a); // the live stream stays open
    fetches++;
    return of.apply(this, a).finally(() => fetches--);
  };
  window.setTimeout = function (fn, ms, ...rest) {
    if (typeof fn !== "function" || !(Number(ms) <= 1300)) return st.call(this, fn, ms, ...rest);
    const id = st.call(this, (...x) => { timers.delete(id); fn(...x); }, ms, ...rest);
    timers.add(id);
    return id;
  };
  window.clearTimeout = function (id) { timers.delete(id); return ct.call(this, id); };
  if (window.IDBDatabase) {
    const tx = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...a) {
      const t = tx.apply(this, a);
      let open = true; idb++;
      const done = () => { if (open) { open = false; idb--; } };
      for (const e of ["complete", "abort", "error"]) t.addEventListener(e, done);
      return t;
    };
  }
  window.__notesBusy = () => fetches + timers.size + idb + document.getAnimations()
    .filter((an) => an.playState === "running" && an.effect?.getComputedTiming?.().endTime !== Infinity).length;
};
let browser = null, settleCapped = 0;
async function calm(ms) {
  await sleep(ms);
  const until = Date.now() + 3000;
  for (let quiet = 0; Date.now() < until; await sleep(40)) {
    let busy = 0;
    for (const pg of browser.contexts().flatMap((c) => c.pages())) if (!pg.isClosed()) busy += await pg.evaluate(() => window.__notesBusy?.() ?? 0).catch(() => 0);
    if (busy) quiet = 0;
    else if (++quiet >= 3) return;
  }
  settleCapped++;
}
// (BP-18) A tap, click or wait that the checks after it rely on and that didn't work is a failed check, named by its
// line here, not passed over in silence.
const missed = () => {
  const at = new Error().stack.split("\n")[2]?.match(/:(\d+):\d+\)?$/)?.[1];
  return (e) => check(`a step the checks rely on worked (touch.cjs line ${at})`, false, String(e?.message ?? e).split("\n")[0]);
};
const uid = () => require("node:crypto").randomUUID();

async function seed() {
  const put = async (p, body) => { const r = await fetch(URL + "api/notebook/" + p, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(p + " " + r.status); };
  const F = {};
  for (const name of ["Work", "Recipes", "Health", "Travel", "Ideas", "Home", "Household bills and papers"]) { F[name] = uid(); await put("folder", { id: F[name], name, parent: null }); }
  const now = Date.now();
  let i = 0;
  const note = (title, body, folder, type = "plain", pinned = false) => put("note", { note: { id: uid(), title, body, type, folder: folder ? F[folder] : null, pinned, at: now - (i++) * 60e3, created: now - i * 60e3 }, base: 0 });
  await note("Long note", Array.from({ length: 80 }, (_, k) => `<p>Line ${k + 1} of a long note, written to fill the screen.</p>`).join(""), null, "rich");
  // (R) a long note, to check a click into it gives the cursor at once
  await note("Big guide", Array.from({ length: 160 }, (_, k) => `<h2>Part ${k}</h2><p>${"A paragraph of a long guide, with enough words to wrap over a few lines in the note. ".repeat(4)}</p><ul><li><p>Point one</p></li><li><p>Point two</p></li></ul>`).join(""), null, "rich");
  await note("Insurance", "Policy renewal", "Household bills and papers");
  // four folders deep, for Back one level at a time
  let up = F.Work;
  for (const name of ["Projects", "Website", "Launch", "Checklist"]) { const id = uid(); await put("folder", { id, name, parent: up }); await put("note", { note: { id: uid(), title: `In ${name}`, body: "x", type: "plain", folder: id, pinned: false, at: now, created: now } }); up = id; }
  // (R) a folder linked from the disk, named like one of your own: it goes under its own heading
  await put("folder", { id: uid(), name: "Recipes", parent: null, link: { where: "server", root: "Docs", path: "/recipes", name: "recipes" } });
  await note("Shopping list", "- [ ] Milk\n- [x] Bread", null, "plain", true);
  await note("نص تجريبي", "سطر أول، سطر ثان", null); // a right-to-left title and text (neutral sample)
  const para = (k) => Array.from({ length: 8 }, (_, j) => `<p>Section ${k}, line ${j + 1}: words to keep the headings apart.</p>`).join("");
  await note("Outline test", `<h1>Plan</h1>${para(1)}<h2>Goals</h2>${para(2)}<h3>This week</h3>${para(3)}<h1>المصادر</h1>${para(4)}<h2>The end</h2>${para(5)}`, null, "rich");
  // (R) a note switched from Markdown to rich keeps its Markdown words until first edited: its Outline still shows
  await note("Switched heads", `# Start\n\n${"words here\n\n".repeat(6)}## Middle part\n\n${"more words\n\n".repeat(6)}> ### In a quote\n\n${"last words\n\n".repeat(6)}`, null, "rich");
  for (let k = 1; k <= 30; k++) await note(`Note ${k}`, `Text of note ${k}`, ["Work", "Recipes", "Health", null][k % 4]);
  // (Round B) tags, a diagram and a formula, and a note with earlier versions (keep: the server
  // counts sittings by its own clock, so these saves, all made now, say that each keeps the one before it)
  await note("Sprint notes", "<p>Agenda for #work/meetings and #ideas</p>", "Work", "rich");
  await note("Diagram note", '<p>Area is $\\pi r^2$ and it costs $5.</p><pre><code class="language-mermaid">graph LR\n  A --&gt; B</code></pre>', null, "rich");
  const hid = uid(), h = 3_600_000;
  let rev = 0;
  for (const [body, ago] of [["<p>First words</p>", 30 * h], ["<p>Second words</p>", 5 * h], ["<p>Third words</p>", 60e3]]) {
    const r = await fetch(URL + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id: hid, title: "History note", body, type: "rich", folder: null, pinned: false, at: now - ago, created: now - 30 * h }, base: rev, keep: true }) });
    rev = (await r.json()).rev;
  }
}

(async () => {
  await seed();
  const b = await chromium.launch();
  browser = b;
  const made = b.newContext.bind(b);
  b.newContext = async (o) => { const c = await made(o); await c.addInitScript(QUIET); return c; };
  // (R) frames while something opens or closes in the sidebar: no row drawn over another, none above the row it opens from
// (review) by what's drawn only: every row box in the sidebar (no marks the app adds), each frame while a folder opens
// or closes. Two rows drawn over each other, or a row over the one it opens from, is the folder "sliding down from the
// top" that R saw (0.1.17: 11 to 12 of 49 frames)
const ROWBOX = ".nb-trow, .n-src, .n-box, .nb-fold > button, .nb-secrow, .nb-navsec";
const unfoldFrames = (p, clickSel, label) => p.evaluate(([sel, label, ROWBOX]) => new Promise((res) => {
  const root = document.querySelector(".nb-navscroll") || document.querySelector(".n-nav"), btn = document.querySelector(sel);
  if (!root || !btn) return res({ label, missing: true });
  const boxes = () => [...root.querySelectorAll(ROWBOX)].filter((el) => !el.parentElement.closest(ROWBOX));
  const parentEl = btn.closest(ROWBOX) || btn.closest("li")?.querySelector(ROWBOX);
  const out = []; let frames = 0; const t0 = performance.now();
  const clip = root.getBoundingClientRect();
  const tick = () => {
    frames++;
    // (what's drawn: a row that slides under the folder's own row is cut off along its edge, so only what shows counts)
    const rows = boxes().map((el) => { const r = el.getBoundingClientRect(); let o = 1; for (let e = el; e && e !== root; e = e.parentElement) o *= +getComputedStyle(e).opacity;
      const k = el.closest("[data-k]"), m = k && /inset\(([\d.]+)px/.exec(getComputedStyle(k).clipPath), top = m ? Math.max(r.top, k.getBoundingClientRect().top + +m[1]) : r.top;
      return { el, y: top, h: r.bottom - top, o }; })
      .filter((x) => x.h > 0 && x.o > 0.05 && x.y + x.h > clip.top && x.y < clip.bottom);
    const par = rows.find((x) => x.el === parentEl);
    let bad = false;
    for (let i = 0; i < rows.length && !bad; i++) for (let j = i + 1; j < rows.length; j++) { const a = rows[i], b = rows[j]; if (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 4) { bad = true; break; } }
    if (par && rows.some((x) => x !== par && x.y < par.y - 2 && x.y + x.h > par.y + 2)) bad = true;
    if (bad) out.push(Math.round(performance.now() - t0));
    if (performance.now() - t0 < 750) requestAnimationFrame(tick); else res({ label, bad: out.length, frames, first: out[0] });
  };
  requestAnimationFrame(tick); btn.click();
}), [clickSel, label, ROWBOX]);
// (R: "R's report is proof") a phone's late first frame: the CPU slowed 6x and every animation that starts held back
// two frames (as when the phone's own drawing starts it late). Frames before the thing first moves must not show it,
// or its dim, in the place where it ends: that is the sidebar box (or sheet) seen "before it slides in"
const lateFrames = async (p, cdp, trigger, sel, dimSel) => {
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  await p.evaluate(() => { const orig = Element.prototype.animate; window.__origAnimate = orig;
    Element.prototype.animate = function (...a) { const an = orig.apply(this, a); an.cancel(); requestAnimationFrame(() => requestAnimationFrame(() => an.play())); return an; }; });
  const r = await p.evaluate(([trigger, sel, dimSel]) => new Promise((res) => { const out = [];
    const tick = () => { const d = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length), s = dimSel && document.querySelector(dimSel);
      const q = d?.getBoundingClientRect(), cs = d && getComputedStyle(d);
      out.push({ x: q ? Math.round(q.left) : null, y: q ? Math.round(q.top) : null, o: cs ? +cs.opacity : 0, dim: s && getComputedStyle(s).display !== "none" ? +getComputedStyle(s).opacity : 0 });
      if (out.length < 45) requestAnimationFrame(tick); else res(out); };
    requestAnimationFrame(tick); (0, eval)(trigger); }), [trigger, sel, dimSel]);
  await p.evaluate(() => { if (window.__origAnimate) Element.prototype.animate = window.__origAnimate; });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const end = r[r.length - 1], at = (f) => f.x != null && Math.abs(f.x - end.x) <= 2 && Math.abs(f.y - end.y) <= 2;
  const firstMove = r.findIndex((f, i) => i > 0 && r[i - 1].x != null && f.x != null && (f.x !== r[i - 1].x || f.y !== r[i - 1].y));
  const early = r.slice(0, firstMove < 0 ? 0 : firstMove).filter((f) => (at(f) && f.o > 0.05) || f.dim > 0.05).length;
  return { moved: firstMove >= 0, early, frames: r.length };
};
const ctx = async (opts) => {
    const c = await b.newContext(opts);
    await c.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new globalThis.URL(URL).origin }).catch(() => {});
    const p = await c.newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => errs.push(`${opts.viewport.width}: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_|clipboard/i.test(m.text()) && errs.push("console: " + m.text().slice(0, 300)));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await calm(1200);
    return { c, p };
  };
  // a finger dragging up (or down) the screen, through the browser's own touch input
  const swipe = async (p, cdp, x, y1, y2) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y1 }] });
    for (let k = 1; k <= 10; k++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y1 + ((y2 - y1) * k) / 10 }] }); await sleep(12); }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await calm(450);
  };
  // every visible button on the screen (or inside one part): at least 40px each way on a phone (44 where R's rule
  // asks it, the tap area may be wider than the drawing), inside the screen, and the point at its middle is the button
  const buttons = (p, within, min) => p.evaluate(([within, min]) => {
    const bad = [];
    const root = within ? document.querySelector(within) : document;
    for (const e of root?.querySelectorAll("button, [role=button], a[href]") ?? []) {
      const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
      if (!r.width || !r.height || cs.visibility === "hidden" || +cs.opacity === 0 || e.closest("[aria-hidden=true], .gone, [inert]")) continue;
      if (r.bottom <= 0 || r.top >= innerHeight) continue; // scrolled out of sight
      const name = (e.getAttribute("aria-label") || e.textContent || e.className).trim().slice(0, 30);
      if (r.left < -1 || r.right > innerWidth + 1) { bad.push(`${name}: off the screen`); continue; }
      if (min && (r.width < min || r.height < min) && !e.closest(".nb-tools, .set-body, .nb-dets, .n-items, .nb-tree")) bad.push(`${name}: ${Math.round(r.width)}x${Math.round(r.height)}`);
      const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
      const top = document.elementFromPoint(x, y);
      if (top && !e.contains(top) && !top.contains(e)) bad.push(`${name}: covered by ${top.className || top.tagName}`);
    }
    return bad;
  }, [within, min]);
  const scrollOf = (p, sel) => p.evaluate((sel) => { const e = document.querySelector(sel); return e ? { top: e.scrollTop, room: e.scrollHeight - e.clientHeight } : null; }, sel);

  // ---- phones, by touch ----
  for (const [w, h] of [[360, 640], [390, 844], [844, 390]]) await part(`phones by touch ${w}`, async () => {
    const tag = `${w}x${h}`;
    const { c, p } = await ctx({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const cdp = await c.newCDPSession(p);
    if (!(await p.locator(".nb.is-phone").count())) { check(`${tag}: the phone layout shows`, false); await c.close(); return; }
    // the list scrolls with a finger
    const list = ".n-list";
    await swipe(p, cdp, w / 2, h * 0.8, h * 0.3);
    let ls = await scrollOf(p, list);
    // (the very first touch on a page that just loaded can land before the browser takes touches: one more try; a list
    // that really can't scroll fails both)
    if (ls && ls.room > 4 && ls.top === 0) { await calm(500); await swipe(p, cdp, w / 2, h * 0.8, h * 0.3); ls = await scrollOf(p, list); }
    check(`${tag}: the note list scrolls with a finger`, !ls || ls.room <= 4 || ls.top > 0, ls);
    await p.evaluate((s) => { const e = document.querySelector(s); if (e) e.scrollTop = 0; }, list); await sleep(200);
    check(`${tag}: the list's buttons can be tapped`, !(await buttons(p, ".n-lhead", 40)).length, await buttons(p, ".n-lhead", 40));
    await shot(p, `touch-${tag}-list`);
    // a note: its bar, nothing under its title, no formatting bar until the keyboard opens
    await p.locator(".n-list .n-item", { hasText: "Long note" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    check(`${tag}: the note bar's buttons are full size and clear`, !(await buttons(p, ".n-rbar", 40)).length, await buttons(p, ".n-rbar", 40));
    const under = await p.evaluate(() => { const t = document.querySelector(".n-read .nb-title"); const n = t?.nextElementSibling; return n ? n.className : "none"; });
    check(`${tag}: nothing sits under the note's title`, /nb-edit/.test(under), under);
    const barShown = () => p.evaluate(() => { const t = document.querySelector(".nb-tools"); return !!(t && t.getClientRects().length && getComputedStyle(t).display !== "none"); });
    check(`${tag}: no formatting bar while the keyboard is closed`, !(await barShown()));
    // the keyboard opens (as the Android app reports it): the bar shows on it; typing at the end stays above it
    await p.locator(".n-read .nb-body p").last().tap({ timeout: 3000 }).catch(missed()); await calm(300);
    await p.setViewportSize({ width: w, height: Math.round(h * 0.6) });
    await p.evaluate(() => window.notesKeyboard?.(true)); await calm(500);
    check(`${tag}: the formatting bar shows while the keyboard is open`, await barShown());
    // its tools sit side by side at the phone's size, with no holes (a phone held sideways shows more of them)
    const packed = await p.evaluate(() => { const el = document.querySelector(".nb-tools"); const bs = [...el.querySelectorAll(".nb-tool")].map((x) => x.getBoundingClientRect()); const g = [...el.children].filter((x) => x.classList.contains("nb-tgroup")); const end = g.length > 1 ? g.at(-1).getBoundingClientRect().left : Infinity; const gaps = bs.slice(1).map((x, i) => (x.left >= end - 1 ? 0 : Math.round(x.left - bs[i].right))); return { n: bs.length, gap: Math.max(...gaps), small: bs.filter((x) => x.height < 44).length, wide: el.classList.contains("wide") }; });
    check(`${tag}: the formatting bar's tools are packed and full size`, packed.small === 0 && (packed.wide ? packed.gap <= 12 && packed.n > 10 : true), packed);
    await p.keyboard.press("End");
    for (let k = 0; k < 6; k++) { await p.keyboard.press("Enter"); await p.keyboard.type(`typed ${k}`); }
    await calm(500);
    const caret = await p.evaluate(() => { const s = getSelection(); if (!s.rangeCount) return null; const r = s.getRangeAt(0).getClientRects()[0] ?? s.getRangeAt(0).startContainer.parentElement?.getBoundingClientRect(); const t = document.querySelector(".nb-tools").getBoundingClientRect(); return { caret: Math.round(r?.bottom ?? 0), bar: Math.round(t.top) }; });
    check(`${tag}: what you type stays above the formatting bar`, caret && caret.caret <= caret.bar + 1, caret);
    await shot(p, `touch-${tag}-typing`);
    await p.evaluate(() => { window.notesKeyboard?.(false); document.activeElement?.blur(); }); await p.setViewportSize({ width: w, height: h }); await calm(600);
    check(`${tag}: the formatting bar goes with the keyboard`, !(await barShown()));
    // Copy note (on a phone it's in the note's menu, so the bar keeps its room for where the note is)
    await p.locator(".n-rbar [aria-label='More for this note']").tap({ timeout: 3000 }).catch(missed()); await calm(500);
    await p.locator(".ctx [role=menuitem]", { hasText: "Copy note" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(400);
    const clip = await p.evaluate(() => navigator.clipboard.readText().catch(() => "")).catch(() => "");
    check(`${tag}: Copy note copies the title and the note`, clip.startsWith("Long note\n\n") && clip.includes("Line 80"), clip.slice(0, 60));
    // the note's menu sheet: its buttons, and a submenu
    await p.locator(".n-rbar [aria-label='More for this note']").tap({ timeout: 3000 }).catch(missed()); await calm(500);
    check(`${tag}: the note's menu has Details and Copy note`, (await p.locator(".ctx [role=menuitem]", { hasText: "Details" }).count()) > 0 && (await p.locator(".ctx [role=menuitem]", { hasText: "Copy note" }).count()) > 0);
    const mb = await buttons(p, ".ctx", 0);
    check(`${tag}: the menu's rows can be tapped`, !mb.length, mb);
    await p.locator(".ctx [role=menuitem]", { hasText: "Details" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(500);
    check(`${tag}: Details opens as a sheet`, (await p.locator(".nb-detpop.sheet").count()) === 1);
    const words = await p.locator(".nb-detpop").innerText().catch(() => "");
    check(`${tag}: Details names this device as it is (not a computer)`, !/this computer/i.test(words), words.slice(0, 120));
    await shot(p, `touch-${tag}-details`);
    await p.locator(".nb-detpop [aria-label='Close the details']").tap({ timeout: 3000 }).catch(missed()); await calm(400);
    // the note's bar: where the note is and when it changed read whole, even in a folder with a long name
    await p.goBack().catch(() => {}); await calm(700); // (a page that changes its own address: goBack sees no load, and the checks after it look at the page)
    await p.locator(".n-list .n-item", { hasText: "Insurance" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    const where = await p.evaluate(() => { const cut = (e) => !e || e.scrollWidth > e.clientWidth + 1; const f = document.querySelector(".nb-nwhere-f"), s = document.querySelector(".nb-nwhere-s"); return { folder: f?.textContent, when: s?.textContent, cut: cut(f) || cut(s) }; });
    // (review, R) the bar's buttons are the same on every note, so a long place is cut with … rather than moving buttons
    const fits = await p.evaluate(() => { const w = document.querySelector(".panes > .n-read .nb-nwhere"); const a = w?.getBoundingClientRect(), b = [...document.querySelectorAll(".panes > .n-read .n-rbar .ib")].filter((x) => x.offsetWidth && x.getBoundingClientRect().left > (a?.left ?? 0)).map((x) => x.getBoundingClientRect().left); const f = document.querySelector(".nb-nwhere-f bdi"); return { right: Math.round(a?.right ?? 0), nextButton: Math.round(Math.min(...b)), ellipsis: f ? getComputedStyle(f).textOverflow : null }; });
    check(`${tag}: the note bar's place and time fit beside its buttons (cut with … when long)`, fits.right <= fits.nextButton + 1 && fits.ellipsis === "ellipsis", { ...where, ...fits });
    await shot(p, `touch-${tag}-notebar`);
    // a long press on an empty place opens the app's menu (a row keeps its own)
    await p.goBack().catch(() => {}); await calm(700); // (a page that changes its own address: goBack sees no load, and the checks after it look at the page)
    const lh = await p.locator(".n-lhead").boundingBox();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: lh.x + lh.width * 0.55, y: lh.y + lh.height / 2 }] }); await sleep(750); // (on purpose: a long press, held this long)
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await calm(400);
    const held = (await p.locator(".ctx [role^=menuitem]").allInnerTexts()).map((t) => t.split("\n")[0]);
    check(`${tag}: a long press on an empty place opens the app's menu`, held.includes("New note") && held.includes("Settings"), held);
    await p.keyboard.press("Escape"); await calm(400);
    await p.locator(".n-list .n-item", { hasText: "Insurance" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    // the outline: (R) its button is on every note, so the bar never changes; a note without headings says so
    { const ob = p.locator(".n-rbar .nb-olbtn, .n-rbar [aria-label='More for this note']").first(); await ob.tap({ timeout: 3000 }).catch(missed()); await calm(400);
      if (await p.locator(".n-rbar .nb-olbtn").count()) { const t = await p.locator(".ctx").innerText().catch(() => ""); check(`${tag}: the outline button is there on a note without headings, and says so`, /No headings yet/.test(t), t.slice(0, 80)); }
      else { const t = await p.locator(".ctx").innerText().catch(() => ""); check(`${tag}: the outline button is there on a note without headings, and says so`, /Outline/.test(t), t.slice(0, 80)); }
      await p.keyboard.press("Escape"); await calm(300); }
    await p.goBack().catch(() => {}); await calm(700); // (a page that changes its own address: goBack sees no load, and the checks after it look at the page)
    await p.locator(".n-list .n-item", { hasText: "Outline test" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    // (the outline button, or, where the bar is full, Outline in its ⋮ menu)
    if (await p.locator(".n-rbar .nb-olbtn").count()) await p.locator(".n-rbar .nb-olbtn").tap({ timeout: 3000 }).catch(missed());
    else { await p.locator(".n-rbar [aria-label='More for this note']").tap({ timeout: 3000 }).catch(missed()); await calm(500); await p.locator(".ctx [role=menuitem]", { hasText: "Outline" }).first().tap({ timeout: 3000 }).catch(missed()); }
    await calm(600);
    const ol = await p.locator(".ctx [role=menuitem]").allInnerTexts().catch(() => []);
    check(`${tag}: the outline lists the note's headings`, ol.length === 5 && ol[3].trim() === "المصادر", ol);
    await p.locator(".ctx [role=menuitem]").nth(3).tap({ timeout: 3000 }).catch(missed()); await calm(900);
    const jumped = await p.evaluate(() => { const h = [...document.querySelectorAll(".n-read .nb-body h1, .n-read .nb-body h2")].find((x) => x.textContent === "المصادر"); const bar = document.querySelector(".n-rbar").getBoundingClientRect().bottom; const r = h?.getBoundingClientRect(); return r ? Math.round(r.top - bar) : null; });
    check(`${tag}: a heading in the outline brings it to the top`, jumped != null && jumped >= 0 && jumped < 90, jumped);
    // Back from the note, then Back from a folder goes to All notes (not out of the app)
    await p.goBack().catch(() => {}); await calm(700); // (a page that changes its own address: goBack sees no load, and the checks after it look at the page)
    // (review) the sidebar closes quicker than it opens, starting fast, with the dim on the same timing: both are gone together
    {
      await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap({ timeout: 3000 }).catch(missed()); await calm(700);
      const frames = p.evaluate(() => new Promise((res) => { const fr = [], t0 = performance.now();
        const step = () => { const d = document.querySelector(".n-nav.nb-drawer"), sc = document.querySelector(".nb-scrim");
          const shown = d && getComputedStyle(d).display !== "none" ? Math.max(0, d.getBoundingClientRect().right) / (d.offsetWidth || 1) : 0;
          const dim = sc && getComputedStyle(sc).display !== "none" ? Number(getComputedStyle(sc).opacity) : 0;
          fr.push([performance.now() - t0, shown, dim]); if (performance.now() - t0 < 520) requestAnimationFrame(step); else res(fr); };
        requestAnimationFrame(step); }));
      await sleep(30); await p.touchscreen.tap(w - 16, h / 2);
      const fr = await frames;
      const start = fr.findIndex((f) => f[1] < 0.99), gone = fr.findIndex((f) => f[1] < 0.01), dimGone = fr.findIndex((f) => f[2] < 0.02);
      const took = start >= 0 && gone >= 0 ? Math.round(fr[gone][0] - fr[start][0]) : null;
      // a quarter of the way out within the first ~70 ms of moving (a fast start, not a slow one that rushes at the end)
      const early = start >= 0 ? fr.filter((f) => f[0] - fr[start][0] <= 70).at(-1)?.[1] : null;
      const apart = fr.filter((f) => f[0] >= (fr[start]?.[0] ?? 0)).reduce((m, f) => Math.max(m, Math.abs(f[1] - f[2])), 0);
      check(`${tag}: the sidebar closes quickly, starting fast, the dim with it`, took != null && took <= 260 && early != null && early <= 0.75 && dimGone >= 0 && Math.abs(dimGone - gone) <= 2 && apart <= 0.25, { took, early, apart: +apart.toFixed(2) });
      // (review) by finger: no blur while it moves; let go past a third (or flicked) it closes, a slow short drag springs back
      const fingerFrames = (ms) => p.evaluate((ms) => new Promise((res) => { const fr = [], t0 = performance.now();
        const step = () => { const d = document.querySelector(".n-nav.nb-drawer"); const on = d && getComputedStyle(d).display !== "none";
          fr.push({ t: performance.now() - t0, right: on ? d.getBoundingClientRect().right : null, blur: on && getComputedStyle(d).backdropFilter !== "none", moving: on && (/dragging|moving/.test(d.className) || d.getBoundingClientRect().right < d.offsetWidth - 2), w: d?.offsetWidth ?? 1 });
          if (performance.now() - t0 < ms) requestAnimationFrame(step); else res(fr); }; requestAnimationFrame(step); }), ms);
      // (the finger starts inside the sidebar, at four fifths of its width)
      const dw = () => p.evaluate(() => document.querySelector(".n-nav.nb-drawer")?.offsetWidth ?? 300);
      const fingerDrag = async (dist, ms, steps) => { const x0 = Math.round((await dw()) * 0.8); const t = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: h / 2 }] });
        await t("touchStart", x0); for (let i = 1; i <= steps; i++) { await sleep(ms / steps); await t("touchMove", x0 - (dist * i) / steps); } await t("touchEnd", 0); };
      const drawerShown = () => p.evaluate(() => { const d = document.querySelector(".n-nav.nb-drawer"); return !!d && getComputedStyle(d).display !== "none"; });
      await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap({ timeout: 3000 }).catch(missed()); await calm(700);
      let f1 = fingerFrames(900); await sleep(20); await fingerDrag(Math.round((await dw()) * 0.45), 300, 8); f1 = await f1;
      const closedByFinger = f1.at(-1).right === null, blurMoving1 = f1.filter((f) => f.moving && f.blur).length;
      await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap({ timeout: 3000 }).catch(missed()); await calm(700);
      let f2 = fingerFrames(900); await sleep(20); await fingerDrag(45, 500, 10); f2 = await f2;
      const backOpen = f2.at(-1).right != null && f2.at(-1).right >= f2.at(-1).w - 2 && await drawerShown(), blurMoving2 = f2.filter((f) => f.moving && f.blur).length;
      // (review) a quick short flick (60px) closes it: the speed decides first, as phones' own drawers do
      // (BP-18: the finger above left it open, so the button is under it: opened only if it isn't)
      if (!(await drawerShown())) { await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap({ timeout: 3000 }).catch(missed()); await calm(700); }
      await fingerDrag(60, 45, 3); await calm(600);
      const flicked = !(await drawerShown());
      check(`${tag}: a quick short flick closes the sidebar`, flicked, { flicked });
      // (review) a flick that catches the sidebar while it's still sliding open closes it too (the finger takes it from there)
      let caught = 0;
      for (const at of [120, 200]) { await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap({ timeout: 3000 }).catch(missed()); await sleep(at);
        await fingerDrag(60, 45, 3); await calm(700); if (!(await drawerShown())) caught++; else { await p.touchscreen.tap(w - 16, h / 2); await calm(700); } }
      check(`${tag}: a quick flick closes the sidebar even while it's still sliding open`, caught === 2, { caught });
      if (await drawerShown()) { await p.touchscreen.tap(w - 16, h / 2); await calm(500); }
      check(`${tag}: the sidebar closes by finger with no blur while it moves, and a slow short drag springs back open`, closedByFinger && backOpen && !blurMoving1 && !blurMoving2, { closedByFinger, backOpen, blurMoving1, blurMoving2 });
      if (await drawerShown()) { await p.touchscreen.tap(w - 16, h / 2); await calm(500); }
    }
    await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap({ timeout: 3000 }).catch(missed()); await calm(600);
    await p.locator(".n-nav button", { hasText: "Work" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(700);
    const inWork = /Work/.test(await p.locator(".n-lhead").innerText().catch(() => ""));
    await p.goBack().catch(() => {}); await calm(700); // (a page that changes its own address: goBack sees no load, and the checks after it look at the page)
    const head = await p.locator(".n-lhead").innerText().catch(() => "");
    check(`${tag}: Back in a folder goes to All notes`, inWork && p.url().startsWith(URL) && /All notes/.test(head), { inWork, url: p.url(), head: head.slice(0, 40) });
    // every Settings page scrolls with a finger, all the way to its last control
    await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap({ timeout: 3000 }).catch(missed()); await calm(600);
    await p.locator(".n-nav button", { hasText: "Settings" }).last().tap({ timeout: 3000 }).catch(missed()); await calm(700);
    const pages = await p.locator(".set-row").allInnerTexts();
    for (let k = 0; k < pages.length; k++) {
      const label = pages[k].split("\n")[0];
      await p.locator(".set-row").nth(k).tap({ timeout: 3000 }).catch(missed()); await calm(600);
      const s0 = await scrollOf(p, ".set-body");
      let s = s0;
      for (let n = 0; n < 12 && s && s.room > 4 && s.top < s.room - 2; n++) { await swipe(p, cdp, w / 2, h * 0.8, h * 0.25); s = await scrollOf(p, ".set-body"); }
      // the page's last control is in sight on the sheet, and nothing is on top of it (a page that grew as tall as its
      // content and couldn't scroll left its end hidden below the sheet: M-33)
      const end = await p.evaluate(() => {
        const sheet = document.querySelector(".set").getBoundingClientRect(), body = document.querySelector(".set-body");
        const all = [...body.querySelectorAll(".srow, button, input, select, a[href]")].filter((e) => e.getClientRects().length);
        const last = all.at(-1); if (!last) return { ok: true };
        const r = last.getBoundingClientRect(), bottom = Math.min(innerHeight, sheet.bottom);
        const hit = document.elementFromPoint(r.left + Math.min(20, r.width / 2), Math.min(bottom - 2, r.top + r.height / 2));
        return { ok: r.bottom <= bottom + 1 && r.top >= sheet.top && !!hit && (last.contains(hit) || hit.contains(last)), last: Math.round(r.bottom), sheet: Math.round(bottom) };
      });
      check(`${tag}: Settings › ${label} scrolls to its end with a finger`, end.ok, { ...end, scroll: s });
      const sb = await buttons(p, ".set-head", 40);
      check(`${tag}: Settings › ${label}: its top buttons are full size`, !sb.length, sb);
      await shot(p, `touch-${tag}-set-${k}`);
      await p.locator(".set-back").tap({ timeout: 3000 }).catch(missed()); await calm(600);
    }
    await c.close();
  });


  // ---- Round A on a phone (R): tiles scroll, every sheet swipes down, the sidebar button, Back at any depth, one switch
  //      shape, the sidebar's rows, the top bar under the clock, pull to refresh in a note, menus above the formatting bar,
  //      pages moving over the wallpaper ----
  for (const [w, h] of [[360, 640], [390, 844], [844, 390]]) await part(`phone sheets, sidebar and Back ${w}`, async () => {
    const tag = `${w}x${h}`;
    const { c, p } = await ctx({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const cdp = await c.newCDPSession(p);
    await p.evaluate(() => document.documentElement.style.setProperty("--nst", "28px")); await calm(300);
    // (review) taps wait for the page to settle first: a list still gliding from a swipe takes a tap as "stop", as any
    // phone does, so the tap after a swipe waits for the scroll to rest; and each step waits for its result to show
    const settle = () => p.evaluate(() => new Promise((done) => { let last = null, still = 0; const t0 = performance.now();
      const look = () => { const now = [...document.querySelectorAll(".n-list, .nb-tiles, .nb-navscroll")].map((e) => e.scrollTop).join(); still = now === last ? still + 1 : 0; last = now;
        if (still >= 6 || performance.now() - t0 > 2500) done(); else requestAnimationFrame(look); }; requestAnimationFrame(look); }));
    const drawerOpen = () => p.evaluate(() => { const d = document.querySelector(".n-nav.nb-drawer"); return !!d && d.getClientRects().length > 0 && !/-active|moving|frosting/.test(d.className) && Math.round(d.getBoundingClientRect().left) >= 0; });
    const openDrawer = async () => {
      for (let k = 0; k < 3 && !(await drawerOpen()); k++) { await settle(); await p.locator(".n-lhead .nb-side-btn, .n-rbar .nb-side-btn").first().tap({ timeout: 3000 }).catch(missed()); await p.waitForFunction(() => { const d = document.querySelector(".n-nav.nb-drawer"); return d && !/-active|moving|frosting/.test(d.className); }, null, { timeout: 2000 }).catch(missed()); await sleep(150); }
    };
    const goFolder = async (name) => {
      await openDrawer(); await p.locator(".n-nav .n-box", { hasText: name }).first().tap({ timeout: 3000 }).catch(missed());
      await p.waitForFunction((name) => !document.querySelector(".n-nav.nb-drawer:not([style*='display: none'])")?.getClientRects().length && (document.querySelector(".n-lhead")?.textContent ?? "").includes(name), name, { timeout: 3000 }).catch(missed());
      await settle(); await sleep(200);
    };
    const sideBtn = () => p.evaluate(() => { const b = [...document.querySelectorAll(".n-lhead .nb-side-btn[aria-label=Folders], .n-rbar .nb-side-btn[aria-label=Folders]")].find((x) => x.getClientRects().length); if (!b) return false; const r = b.getBoundingClientRect(); return r.width >= 40 && r.left >= 0 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".nb-side-btn") === b; });
    // the top bar reaches up under the clock, as one frosted surface
    const bar = await p.evaluate(() => { const e = document.querySelector(".n-lhead"), s = getComputedStyle(e); return { top: Math.round(e.getBoundingClientRect().top), pad: parseFloat(s.paddingTop), fx: s.backdropFilter }; });
    check(`${tag}: the top bar runs up under the clock, frosted`, bar.top <= 0 && bar.pad >= 28 && bar.fx !== "none", bar);
    check(`${tag}: the sidebar button shows on All notes`, await sideBtn());
    // the sidebar: flat, full height, every row's count and arrow on one line down the right
    await openDrawer();
    const dr = await p.evaluate(() => { const d = document.querySelector(".nb-drawer"); const R = d.getBoundingClientRect(), s = getComputedStyle(d);
      // (review) two columns, by kind: counts on rows that have an arrow sit just before it; on rows without one, at the row's end
      const counts = [...d.querySelectorAll(".n-count")].filter((x) => x.getClientRects().length && !x.closest(".n-box.on")).map((x) => (x.closest(".nb-fold")?.querySelector(":scope > .nb-twist") ? "arrow " : "end ") + Math.round(R.right - x.getBoundingClientRect().right));
      const twists = [...d.querySelectorAll(".nb-twist")].filter((x) => x.getClientRects().length).map((x) => Math.round(R.right - x.getBoundingClientRect().right));
      const more = [...d.querySelectorAll(".n-more")].filter((x) => x.getClientRects().length).length;
      return { flat: s.borderTopRightRadius === "0px" && s.borderBottomRightRadius === "0px", full: Math.round(R.top) === 0 && Math.round(R.bottom) === innerHeight, frosted: s.backdropFilter !== "none", bg: s.backgroundColor, counts: [...new Set(counts)], twists: [...new Set(twists)], more }; });
    check(`${tag}: the sidebar is flat, full height and frosted`, dr.flat && dr.full && dr.frosted, dr);
    // (review) a row with no arrow: its number ends as far from the row's end as the icon starts from its start
    const ends = await p.evaluate(() => [...document.querySelectorAll(".n-nav .n-src.nb-fold:not(.sub), .n-nav .n-boxes > .n-box:not(.on)")].filter((r) => r.getClientRects().length && r.querySelector(".n-count") && !r.querySelector(":scope > .nb-twist")).map((r) => {
      const b = r.getBoundingClientRect(), i = r.querySelector(".n-bi svg, .n-bi .icon, svg").getBoundingClientRect(), c = r.querySelector(".n-count"), rg = document.createRange(); rg.selectNodeContents(c); const t = rg.getBoundingClientRect();
      return [r.textContent.trim().slice(0, 8), Math.round(i.left - b.left), Math.round(b.right - t.right)]; }));
    check(`${tag}: in the sidebar, a row with no arrow ends its number at its padding`, ends.length > 2 && ends.every(([, l, r]) => Math.abs(l - r) <= 4), ends);
    check(`${tag}: the sidebar's counts and arrows line up on every row`, dr.counts.filter((x) => x.startsWith("arrow")).length <= 1 && dr.counts.filter((x) => x.startsWith("end")).length <= 1 && dr.twists.length <= 1 && dr.more === 0, dr);
    await p.locator(".nb-scrim").tap({ timeout: 3000 }).catch(missed()); await calm(500);
    // tiles scroll with a finger, on All notes and in a folder
    await p.locator(".n-lhead [aria-label='More for this list'], .n-lhead .ib[aria-haspopup=menu]").last().tap({ timeout: 3000 }).catch(missed()); await calm(500);
    await p.locator(".ctx .seg button", { hasText: "Tiles" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(400);
    await p.keyboard.press("Escape"); await calm(400);
    for (const where of ["All notes", "Work"]) {
      if (where !== "All notes") await goFolder(where);
      const t = await p.locator(".nb-tiles").count();
      await p.evaluate(() => { const e = document.querySelector(".n-list"); if (e) e.scrollTop = 0; });
      await swipe(p, cdp, w / 2, h * 0.8, h * 0.3);
      const s = await scrollOf(p, ".n-list");
      check(`${tag}: Tiles in ${where} scroll with a finger`, t > 0 && (!s || s.room <= 4 || s.top > 0), { tiles: t, s });
    }
    check(`${tag}: the sidebar button shows in a folder (Tiles)`, await sideBtn());
    await p.locator(".n-lhead .ib[aria-haspopup=menu]").last().tap({ timeout: 3000 }).catch(missed());
    await p.waitForSelector(".ctx .seg button.on", { timeout: 2500 }).catch(missed()); await calm(300);
    // the menu's switch is the same switch as everywhere: a capsule, the highlight inside it at the same gap all round
    const segOk = (sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length).map((s) => {
      const T = s.getBoundingClientRect(), st = getComputedStyle(s), pb = getComputedStyle(s, "::before"), on = s.querySelector("button.on");
      if (!on) return null; const O = on.getBoundingClientRect(), pad = parseFloat(st.paddingTop);
      const ins = [O.left - T.left, T.right - O.right, O.top - T.top, T.bottom - O.bottom].map((v) => Math.round(v));
      const tr = Math.min(parseFloat(st.borderTopLeftRadius), T.height / 2), br = Math.min(parseFloat(getComputedStyle(on).borderTopLeftRadius), O.height / 2), gr = Math.min(parseFloat(pb.borderTopLeftRadius) || 0, parseFloat(pb.height) / 2 || 0);
      const inside = O.left >= T.left + pad - 1 && O.right <= T.right - pad + 1 && O.top >= T.top + pad - 1 && O.bottom <= T.bottom - pad + 1;
      return { ok: inside && Math.abs(Math.round(O.top - T.top) - Math.round(T.bottom - O.bottom)) <= 1 && Math.abs(br - Math.max(0, tr - pad)) <= 1.5 && (!gr || Math.abs(gr - br) <= 1.5), ins, tr, br, gr, label: on.textContent.trim() };
    }).filter(Boolean), sel);
    const ms = await segOk(".ctx .seg");
    check(`${tag}: the menu's switches: the highlight sits evenly inside, its corners follow the track`, ms.length > 0 && ms.every((x) => x.ok), ms);
    // the menu sheet swipes down to close
    const sheetClosed = async (open, sheetSel, gone) => {
      const box = await p.locator(sheetSel).first().boundingBox().catch(() => null);
      if (!box) return { open: false };
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + 12 }] });
      for (let k = 1; k <= 10; k++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: box.x + box.width / 2, y: box.y + 12 + k * 30 }] }); await sleep(16); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await calm(700);
      return { open: true, closed: (await p.locator(gone).count()) === 0 };
    };
    let r = await sheetClosed(null, ".ctx", ".ctx");
    check(`${tag}: a menu sheet swipes down to close`, r.open && r.closed, r);
    // a note: the sidebar button, pull to refresh keeps the bar still and stays in the note
    await p.locator(".n-lhead .ib[aria-haspopup=menu]").last().tap({ timeout: 3000 }).catch(missed()); await calm(500);
    await p.locator(".ctx .seg button", { hasText: "List" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(300);
    await p.keyboard.press("Escape"); await calm(400);
    await p.locator(".n-list .n-item", { hasText: "Long note" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    check(`${tag}: the sidebar button shows in a note`, await sideBtn());
    check(`${tag}: the note bar's buttons don't overlap`, !(await buttons(p, ".n-rbar", 40)).length, await buttons(p, ".n-rbar", 40));
    const rb = await p.locator(".n-rbar").boundingBox();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: w / 2, y: rb.y + rb.height + 60 }] });
    let barTop = [];
    for (let k = 1; k <= 12; k++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: w / 2, y: rb.y + rb.height + 60 + k * 14 }] }); await sleep(16); barTop.push(Math.round((await p.locator(".n-rbar").boundingBox()).y)); }
    const pulled = await p.evaluate(() => { const m = document.querySelector(".nb-pull-note"); return m ? +getComputedStyle(m).opacity : 0; });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(350); // (on purpose: measured while it refreshes)
    // (review) while it refreshes, the note waits under the spinner: the spinner never sits over the title
    const held = await p.evaluate(() => { const sp = document.querySelector(".nb-pull-note"), t = document.querySelector(".n-read .nb-title"); return sp && t ? { spin: Math.round(sp.getBoundingClientRect().bottom), title: Math.round(t.getBoundingClientRect().top), shown: +getComputedStyle(sp).opacity } : null; });
    check(`${tag}: while it refreshes, the note waits under the spinner`, held && held.shown > 0.5 && held.spin <= held.title, held);
    await calm(1400);
    const still = await p.evaluate(() => { const r = document.querySelector(".n-read"); return !!r && r.getClientRects().length > 0 && !!r.querySelector(".n-rbar"); });
    check(`${tag}: pull to refresh in a note: the bar stays, the mark shows, the note stays open`, new Set(barTop).size === 1 && pulled > 0.5 && still, { barTop: [...new Set(barTop)], pulled, still });
    // Details sheet swipes down
    await p.locator(".n-rbar [aria-label='More for this note']").tap({ timeout: 3000 }).catch(missed()); await calm(500);
    await p.locator(".ctx [role=menuitem]", { hasText: "Details" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(600);
    r = await sheetClosed(null, ".nb-detpop-box", ".nb-detpop");
    check(`${tag}: Details swipes down to close`, r.open && r.closed, r);
    // the formatting bar's menus open above the bar
    await p.locator(".n-read .nb-body p").first().tap({ timeout: 3000 }).catch(missed()); await calm(300);
    await p.evaluate(() => window.notesKeyboard?.(true)); await calm(500);
    const first = p.locator(".nb-tools.docked button").first();
    if (await first.count()) {
      await first.tap({ timeout: 3000 }).catch(missed()); await calm(600);
      const ab = await p.evaluate(() => { const m = document.querySelector(".ctx")?.getBoundingClientRect(), b = document.querySelector(".nb-tools.docked")?.getBoundingClientRect(); return m && b ? { menu: Math.round(m.bottom), bar: Math.round(b.top) } : null; });
      check(`${tag}: the formatting bar's menu opens above the bar`, ab && ab.menu <= ab.bar + 1, ab);
      const ts = await segOk(".ctx .seg");
      check(`${tag}: the Text look switches sit evenly inside their tracks`, ts.every((x) => x.ok), ts);
      await p.keyboard.press("Escape"); await calm(400);
      // (review RA-3) the "/" list stays on the screen, above the keyboard's bar, on whichever side of the line has room
      await p.setViewportSize({ width: w, height: Math.round(h * 0.6) }); await calm(300);
      await p.locator(".n-read .nb-body p").nth(2).tap({ timeout: 3000 }).catch(missed()); await sleep(200);
      await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.type("/", { delay: 30 }); await calm(500);
      const sl = await p.evaluate(() => { const m = document.querySelector(".nb-slash")?.getBoundingClientRect(), d = document.querySelector(".nb-tools.docked")?.getBoundingClientRect(); return m ? { top: Math.round(m.top), bottom: Math.round(m.bottom), dock: d ? Math.round(d.top) : innerHeight, h: innerHeight } : null; });
      check(`${tag}: the "/" list stays on the screen above the formatting bar`, sl && sl.top >= 0 && sl.bottom <= sl.dock + 1, sl);
      await p.keyboard.press("Escape"); await p.keyboard.press("Backspace"); await p.keyboard.press("Backspace"); await sleep(200);
      await p.setViewportSize({ width: w, height: h }); await calm(300);
    } else check(`${tag}: the formatting bar shows while writing`, false);
    await p.evaluate(() => { window.notesKeyboard?.(false); document.activeElement?.blur(); }); await calm(500);
    // the pages move over the wallpaper: no solid ground on a page while it moves
    await p.evaluate(() => { window.__grounds = []; const seen = () => { for (const e of document.querySelectorAll(".panes.stack > :is(.n-list, .n-read)")) if (/m-push/.test(e.className) && /active/.test(e.className)) window.__grounds.push(getComputedStyle(e).backgroundColor); if (window.__grounds.length < 400) requestAnimationFrame(seen); }; requestAnimationFrame(seen); });
    await p.evaluate(() => window.notesBack()); await calm(700);
    const grounds = [...new Set(await p.evaluate(() => window.__grounds))];
    check(`${tag}: a page moving over the wallpaper has no solid ground`, grounds.every((g) => /rgba\(0, 0, 0, 0\)|transparent/.test(g)), grounds);
    // Back, one level at a time from four folders deep, then the app leaves only from All notes
    await goFolder("Work");
    for (const name of ["Projects", "Website", "Launch", "Checklist"]) { await p.locator(".nb-subrow", { hasText: name }).first().tap({ timeout: 3000 }).catch(missed()); await calm(700); }
    const heads = [];
    for (let k = 0; k < 5; k++) { const more = await p.evaluate(() => window.notesBack()); await calm(600); heads.push((await p.locator(".n-lhead h2").first().innerText().catch(() => "")).trim() + (more ? "" : " (left)")); }
    const left = await p.evaluate(() => window.notesBack());
    check(`${tag}: Back goes up one folder at a time, then to All notes, and only then leaves`, JSON.stringify(heads) === JSON.stringify(["Launch", "Website", "Projects", "Work", "All notes"]) && left === false, { heads, left });
    // Settings: swipe down to close, and every switch on Appearance sits evenly in its track
    await openDrawer();
    await p.locator(".n-nav button", { hasText: "Settings" }).last().tap({ timeout: 3000 }).catch(missed()); await calm(700);
    await p.locator(".set-row", { hasText: "Appearance" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(700);
    const as = await segOk(".set .seg");
    check(`${tag}: every switch on Appearance: the highlight sits evenly inside, its corners follow the track`, as.length >= 4 && as.every((x) => x.ok), as.filter((x) => !x.ok));
    await p.locator(".set-back").tap({ timeout: 3000 }).catch(missed()); await calm(600);
    r = await sheetClosed(null, ".set .set-head", ".set-catch");
    check(`${tag}: Settings swipes down to close`, r.open && r.closed, r);
    await c.close();
  });


  // ---- (R) spelling on a phone: Notes' own checker underlines a mistake, a tap shows its corrections, and a pick fixes
  //      it, in a rich note and a Markdown note (a tiny made-up dictionary stands in for a real one, so no download) ----
  await part("spelling on a phone", async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    // (the dictionary comes from the Notes server, which fetches it once from the package site: here a tiny one stands in)
    const tiny = (r) => r.fulfill({ status: 200, contentType: "text/plain",
      body: /index\.aff/.test(r.request().url()) ? "SET UTF-8\nTRY esianrtolcdugmphbyfvkwzxjq\n" : "6\nhello\nsample\ntext\nwords\nline\nnote\n" });
    await c.route("**/api/dictionary?**", tiny); await c.route("https://cdn.jsdelivr.net/npm/**", tiny);
    const p = await c.newPage(); p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => errs.push(`spelling: ${e.message}`));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb");
    await p.evaluate(() => localStorage.setItem("notes:spelling", JSON.stringify({ on: true, langs: ["en-US"], words: [] })));
    await p.reload(); await p.waitForSelector(".nb"); await calm(1200);
    await p.locator(".n-list .n-item", { hasText: "Long note" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    await p.locator(".n-read .nb-body p").first().tap({ timeout: 3000 }).catch(missed());
    await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.type("helo sample", { delay: 15 }); await p.keyboard.press("Enter"); await calm(1800);
    const marked = await p.evaluate(() => [...document.querySelectorAll(".nb-body .nb-miss")].map((e) => e.textContent));
    check("spelling: a misspelt word gets the red line (and a right word doesn't)", marked.includes("helo") && !marked.includes("sample"), marked.slice(0, 8));
    await p.locator(".nb-body .nb-miss", { hasText: "helo" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    // (audit C-22, R) a phone: the corrections come in a sheet from the bottom, like the long-press menu
    const pop = await p.locator(".ctx").innerText().catch(() => "");
    check("spelling: tapping it shows its corrections, in a sheet", /hello/.test(pop) && /to your words/.test(pop) && /Ignore/.test(pop), pop.slice(0, 80));
    const box = await p.locator(".ctx").boundingBox().catch(() => null);
    check("spelling: the corrections' sheet sits along the bottom, inside the screen", box && box.y >= 0 && Math.abs(box.y + box.height - 844) <= 24 && box.x >= 0 && box.x + box.width <= 390, box);
    // (R) the keyboard coming up (the screen gets shorter) doesn't close the corrections
    await p.setViewportSize({ width: 390, height: 470 }); await calm(900);
    const kb = await p.locator(".ctx").boundingBox().catch(() => null);
    check("spelling: the corrections stay open when the keyboard comes up, inside what's left of the screen", kb && kb.y >= 0 && kb.y + kb.height <= 470, kb);
    await p.setViewportSize({ width: 390, height: 844 }); await calm(600);
    await p.locator(".ctx button", { hasText: "hello" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(600);
    check("spelling: picking a correction fixes the word", await p.evaluate(() => document.querySelector(".nb-body").textContent.includes("hello sample")));
    await p.goBack().catch(() => {}); await calm(700); // (a page that changes its own address: goBack sees no load, and the checks after it look at the page)
    await p.locator(".n-list .n-item", { hasText: "Shopping list" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    await p.locator(".n-read .nb-plain .cm-content").tap({ timeout: 3000 }).catch(missed()); await p.keyboard.press("Control+End"); await p.keyboard.type("\nsample wrods `codde`\n", { delay: 15 }); await calm(1800);
    const md = await p.evaluate(() => [...document.querySelectorAll(".nb-plain mark.nb-miss")].map((e) => e.textContent));
    check("spelling: a Markdown note gets the red lines too (not on code)", md.includes("wrods") && !md.includes("codde") && !md.includes("sample"), md);
    await c.close();
  });

  // ---- (R "there is already the ghost of it in place") the phone sidebar, opening, closing and by finger: every painted
  // frame from the tap, the CPU slowed 4x. The strip just inside the sidebar's open edge, while the panel isn't over it,
  // must be dimmed like the page to its right, never left bright as the page was: that bright sidebar-shaped area was
  // the ghost (0.1.18 and 0.1.19: the dim started at the sidebar's open edge, 2 to 3 frames each way). The panel is frosted.
  for (const dark of [true, false]) await part(`phone sidebar, no ghost ${dark}`, async () => {
    const { c, p } = await ctx({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, colorScheme: dark ? "dark" : "light" });
    await p.locator(".n-list .n-item", { hasText: "Long note" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(1200);
    const cdp = await c.newCDPSession(p);
    const nav = 320;
    // decode PNGs in the page (the app's rules allow blob: pictures) and measure the strip and the right side
    const measure = (pageB64, frames) => p.evaluate(async ([pg, fr, nav]) => {
      const px = async (s) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const im = await createImageBitmap(new Blob([u], { type: "image/png" })); const c = new OffscreenCanvas(im.width, im.height), x = c.getContext("2d"); x.drawImage(im, 0, 0); return { w: im.width, d: x.getImageData(0, 0, im.width, im.height).data }; };
      const P = await px(pg);
      const lum = (img, x0, x1) => { const out = []; for (let y = 120; y < 780; y += 2) for (let x = x0; x < x1; x++) { const i = (y * img.w + x) * 4; out.push(0.3 * img.d[i] + 0.59 * img.d[i + 1] + 0.11 * img.d[i + 2]); } return out; };
      const ps = lum(P, nav - 22, nav - 4), pr = lum(P, nav + 12, P.w - 4), mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
      let ghosts = 0;
      for (const f of fr) { const F = await px(f); if (F.w !== P.w) continue; const fs = lum(F, nav - 22, nav - 4), frr = lum(F, nav + 12, F.w - 4); const k = mean(frr) / mean(pr);
        const asWas = mean(fs.map((v, i) => Math.abs(v - ps[i]))), dimmed = mean(fs.map((v, i) => Math.abs(v - ps[i] * k)));
        if (k < 0.9 && asWas < 3 && asWas < dimmed) ghosts++; }
      return ghosts;
    }, [pageB64, frames, nav]);
    const record = async (act, ms) => { const fr = []; const on = (f) => { fr.push(f.data); cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); };
      cdp.on("Page.screencastFrame", on); await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 }); await sleep(200); fr.length = 0;
      await act(); await sleep(ms); await cdp.send("Page.stopScreencast"); cdp.off("Page.screencastFrame", on); return fr; };
    const pageShot = (await p.screenshot()).toString("base64");
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const openF = await record(() => p.locator(".nb-side-btn[aria-label=Folders]:visible").first().tap(), 1500);
    const frosted = await p.evaluate(() => getComputedStyle(document.querySelector(".n-nav.nb-drawer")).backdropFilter !== "none");
    const closeF = await record(() => p.touchscreen.tap(375, 500), 1500);
    // by finger: open, drag it two thirds of the way shut and hold; the strip must be dimmed while the finger holds it
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await p.locator(".nb-side-btn[aria-label=Folders]:visible").first().tap(); await calm(1200);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 280, y: 500 }] });
    for (let i = 1; i <= 10; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 280 - i * 12, y: 500 }] }); await sleep(30); }
    await sleep(200);
    const held = (await p.screenshot()).toString("base64");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await calm(900);
    const g = { open: await measure(pageShot, openF), close: await measure(pageShot, closeF), finger: await measure(pageShot, [held]), frames: [openF.length, closeF.length] };
    // no blur while it slides, opening or closing (the frost comes once it has stopped)
    const slideBlur = async (act) => { const fr = p.evaluate(() => new Promise((res) => { let n = 0, moving = 0; const t0 = performance.now();
      const step = () => { const d = document.querySelector(".n-nav.nb-drawer"); if (d && getComputedStyle(d).display !== "none") { const r = d.getBoundingClientRect(); if (r.left < -1 && r.right > 1) { moving++; if (getComputedStyle(d).backdropFilter !== "none") n++; } }
        if (performance.now() - t0 < 1200) requestAnimationFrame(step); else res({ blurred: n, moving }); }; requestAnimationFrame(step); })); await sleep(30); await act(); return fr; };
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    if (await p.locator(".n-nav.nb-drawer").count()) { await p.touchscreen.tap(375, 500); await calm(900); }
    const sOpen = await slideBlur(() => p.locator(".nb-side-btn[aria-label=Folders]:visible").first().tap());
    await calm(600);
    const restFrost = await p.evaluate(() => getComputedStyle(document.querySelector(".n-nav.nb-drawer")).backdropFilter !== "none");
    const sClose = await slideBlur(() => p.touchscreen.tap(375, 500));
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    check(`390 ${dark ? "dark" : "light"}: the phone sidebar has no blur while it slides (opening and closing; CPU 4x) and is frosted once open`, sOpen.moving >= 3 && sClose.moving >= 2 && !sOpen.blurred && !sClose.blurred && restFrost, { sOpen, sClose, restFrost });
    check(`390 ${dark ? "dark" : "light"}: the phone sidebar leaves no bright shape in its place (opening, closing, by finger; CPU 4x) and is frosted`, g.open === 0 && g.close === 0 && g.finger === 0 && openF.length >= 8 && frosted, { ...g, frosted });
    await c.close();
  });

  // ---- each device keeps its own settings ----
  await part("settings stay on their device", async () => {
    const a = await ctx({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const d = await ctx({ viewport: { width: 1280, height: 800 } });
    const look = (p) => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--acc").trim());
    const before = await look(d.p);
    const serverBefore = await (await fetch(URL + "api/notebook")).json();
    await a.p.locator(".nb-side-btn[aria-label=Folders]:visible").first().tap({ timeout: 3000 }).catch(missed()); await calm(600);
    await a.p.locator(".n-nav button", { hasText: "Settings" }).last().tap({ timeout: 3000 }).catch(missed()); await calm(700);
    await a.p.locator(".set-row", { hasText: "Appearance" }).tap({ timeout: 3000 }).catch(missed()); await calm(600);
    const sets = a.p.locator(".set-body .atms .atm:not(.on)");
    if (await sets.count()) { await sets.nth(1).scrollIntoViewIfNeeded(); await sets.nth(1).tap({ timeout: 3000 }).catch(missed()); }
    await calm(300);
    await a.p.locator(".set-back").tap({ timeout: 3000 }).catch(missed()); await calm(500);
    await a.p.locator(".set-row", { hasText: "Notes" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(500);
    await a.p.locator(".set-body [role=radio]", { hasText: "Name" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(1500);
    const changedHere = await look(a.p);
    await d.p.reload(); await d.p.waitForSelector(".nb"); await calm(1500);
    check("a colour set chosen on the phone changes the phone", changedHere !== before, [before, changedHere]);
    check("a colour set chosen on the phone leaves the computer as it was", (await look(d.p)) === before, [before, await look(d.p)]);
    const serverAfter = await (await fetch(URL + "api/notebook")).json();
    check("settings changed on the phone don't reach the server", JSON.stringify(serverAfter.settings ?? null) === JSON.stringify(serverBefore.settings ?? null) && JSON.stringify(serverAfter.prefs ?? null) === JSON.stringify(serverBefore.prefs ?? null), [serverBefore.settings, serverAfter.settings]);
    await a.c.close(); await d.c.close();
  });

  // ---- (Round B) links, version history, tags, diagrams; Save to Notes on a phone ----
  await part("links, versions, tags, diagrams", async () => {
    const { c, p } = await ctx({ viewport: { width: 1440, height: 900 } });
    const w = "round B";
    // [[ in a rich note: the list, the link, and Linked from in the other note's Details
    await p.locator(".n-list .n-item", { hasText: "Outline test" }).first().click(); await calm(700);
    await p.locator(".nb-body p").last().click(); await p.keyboard.press("End"); await p.keyboard.press("Enter");
    await p.keyboard.type("See [[Shopp", { delay: 25 }); await calm(400);
    const offered = await p.locator(".nb-linkpick .nb-slash-i").allInnerTexts();
    await p.keyboard.press("Enter"); await calm(400);
    const linked = await p.evaluate(() => [...document.querySelectorAll('.nb-body a[href^="#note="]')].map((a) => a.textContent));
    check(`${w}: [[ offers notes by name and puts in a link`, offered[0]?.includes("Shopping list") && linked.includes("Shopping list"), { offered, linked });
    await calm(1200);
    await p.locator('.nb-body a[href^="#note="]', { hasText: "Shopping list" }).click({ modifiers: ["Control"] }); await calm(800);
    await p.keyboard.press("Control+."); await calm(600);
    const from = await p.locator(".nb-dets-links").innerText().catch(() => "");
    check(`${w}: Details lists the notes that link here`, /Outline test/.test(from), from);
    await p.keyboard.press("Control+."); await calm(400);
    // tags in the sidebar, and a tag's notes
    const tags = await p.locator(".nb-tag .n-box").allInnerTexts();
    await p.locator(".nb-tag .n-box", { hasText: "work" }).first().click(); await calm(600);
    const tagged = await p.locator(".n-list .n-item").allInnerTexts();
    check(`${w}: the sidebar lists tags, and a tag shows its notes`, tags.some((t) => t.startsWith("work")) && tagged.length === 1 && /Sprint notes/.test(tagged[0]), { tags, tagged });
    // version history: two earlier versions; one goes back in, and what was there becomes a version
    await p.locator(".nb-tag .n-box", { hasText: "work" }).first().click({ button: "right" }); await sleep(200); await p.keyboard.press("Escape");
    await p.getByText("All notes", { exact: true }).first().click(); await calm(500);
    await p.locator(".n-list .n-item", { hasText: "History note" }).first().click(); await calm(700);
    await p.locator(".n-rbar [aria-label='More for this note']").click(); await calm(300);
    await p.locator(".ctx [role=menuitem]", { hasText: "Version history" }).click(); await calm(1500);
    const versions = await p.locator(".vh-row").count();
    await p.locator(".vh-row").nth(1).click(); await calm(800);
    const older = await p.locator(".vh-show .nb-body").innerText().catch(() => "");
    await p.locator(".vh-foot .btn", { hasText: "Put this version back" }).click(); await calm(300);
    await p.locator(".ask-catch button, .ask button", { hasText: "Put it back" }).first().click(); await calm(2500);
    const now = await p.locator(".n-read .nb-body").innerText();
    check(`${w}: Version history lists earlier versions and puts one back`, versions === 2 && /First words/.test(older) && /First words/.test(now), { versions, older, now });
    // a diagram and a formula: drawn under the code while writing, alone in View mode; money stays money
    await p.locator(".n-list .n-item", { hasText: "Diagram note" }).first().click(); await calm(2500);
    const editing = await p.evaluate(() => ({ svg: !!document.querySelector(".nb-drawn-svg svg"), code: !!document.querySelector(".nb-code.drawn pre")?.offsetHeight }));
    await p.keyboard.press("Control+e"); await calm(1500);
    const reading = await p.evaluate(() => ({ svg: !!document.querySelector(".nb-drawn-svg svg"), code: !!document.querySelector(".nb-code.drawn pre")?.offsetHeight, math: document.querySelectorAll(".nb-math .katex").length, money: document.querySelector(".nb-body p")?.textContent.includes("$5") }));
    await p.keyboard.press("Control+e"); await calm(400);
    // (review RC-2) "/" Diagram: its sample goes in selected, so typing replaces it
    await p.locator(".nb-body p").first().click(); await p.keyboard.press("End"); await p.keyboard.press("Enter");
    await p.keyboard.type("/diagr", { delay: 30 }); await calm(300); await p.keyboard.press("Enter"); await calm(300);
    await p.keyboard.type("graph LR\nX-->Y", { delay: 10 }); await calm(1200);
    const typed = await p.evaluate(() => [...document.querySelectorAll('.nb-code[data-lang="mermaid"] code')].map((c) => c.textContent));
    check(`${w}: "/" Diagram's sample is replaced by what's typed`, typed.some((t) => t === "graph LR\nX-->Y"), typed);
    await p.keyboard.press("Control+z"); await p.keyboard.press("Control+z"); await p.keyboard.press("Control+z"); await calm(300);
    check(`${w}: a diagram is drawn under its code, and alone in View mode`, editing.svg && editing.code && reading.svg && !reading.code, { editing, reading });
    check(`${w}: $…$ draws a formula in View mode, and $5 stays money`, reading.math === 1 && reading.money, reading);
    // (review) a #tag in a note, read: a tap opens that tag's notes
    await p.locator(".n-list .n-item", { hasText: "Sprint notes" }).first().click().catch(async () => { await p.getByText("All notes", { exact: true }).first().click(); await p.locator(".n-list .n-item", { hasText: "Sprint notes" }).first().click(); }); await calm(700);
    const marked = await p.locator(".nb-body .nb-tagmark").count();
    await p.keyboard.press("Control+e"); await calm(500);
    await p.locator(".nb-body .nb-tagmark", { hasText: "#ideas" }).first().click(); await calm(700);
    const head = await p.locator(".n-lhead").innerText().catch(() => "");
    await p.keyboard.press("Control+e"); await calm(300);
    check(`${w}: tags in a note are marked, and a tap opens the tag's notes`, marked === 2 && /#ideas/.test(head), { marked, head });
    await c.close();
    // (R, 2026-12-29) Claude access is gone: no routes for it, and the server answers nothing at /mcp
    const gone = [(await fetch(URL + "api/claude")).status, (await fetch(URL + "mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status];
    check("Claude access is removed: /api/claude and /mcp are not found", gone.every((s) => s === 404), { gone });
    // a phone: something shared to Notes opens Save to Notes; Save makes the note and opens it
    const ph = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const pp = await ph.newPage(); pp.setDefaultTimeout(8000); pp.on("pageerror", (e) => errs.push(`share: ${e.message}`));
    await pp.goto(URL + "?e2e&share&title=Soup%20idea&text=" + encodeURIComponent("Try it\nhttps://example.com/soup")); await calm(1500);
    const sheet = await pp.locator(".ss").count();
    const small = await buttons(pp, ".ss", 40);
    await pp.locator(".ss-foot .btn").tap(); await calm(1200);
    const made = { title: await pp.locator(".nb-title").inputValue().catch(() => ""), link: await pp.locator('.nb-body a[href="https://example.com/soup"]').count() };
    check("390: Save to Notes opens for something shared, and makes the note", sheet === 1 && made.title === "Soup idea" && made.link === 1, { sheet, made });
    check("390: Save to Notes' buttons are clear and big enough", !small.length, small);
    await ph.close();
  });

  // ---- computers ----
  for (const w of [1024, 1280, 1440, 1920]) await part(`computers ${w}`, async () => {
    const { c, p } = await ctx({ viewport: { width: w, height: 860 } });
    check(`${w}: the top bar's buttons are clear`, !(await buttons(p, ".nb-top", 0)).length, await buttons(p, ".nb-top", 0));
    // (R) in the desktop app the top bar moves the window: every button over it must take a click, with the sidebar open
    // and closed and tabs open. Its drag area is worked out as the app does it (the elements marked drag or no-drag, in
    // page order, each one over those before it), with the page set up as the desktop app's (html.frameless).
    {
      const tabOpen = async (name) => { await p.locator(".n-list .n-item", { hasText: name }).first().click({ modifiers: ["Control"], timeout: 3000 }).catch(missed()); await calm(300); };
      for (const name of ["Note 1", "Note 2", "Note 3"]) await tabOpen(name);
      const dead = () => p.evaluate(() => {
        document.documentElement.classList.add("frameless");
        const reg = (e) => getComputedStyle(e).webkitAppRegion || getComputedStyle(e).appRegion;
        const live = [...document.querySelectorAll("body *")].filter((e) => (reg(e) === "drag" || reg(e) === "no-drag") && e.getClientRects().length);
        const at = (e, x, y) => [...e.getClientRects()].some((b) => x >= b.left && x < b.right && y >= b.top && y < b.bottom);
        const after = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        // (as the desktop app was seen to do it, with real clicks) a drag area over a button is cut away there only by a
        // no-drag part that comes after it in the page and either holds the button or lies inside that drag area: the
        // button's own no-drag, before the area, isn't enough
        const dragAt = (x, y, btn) => live.filter((d) => reg(d) === "drag" && at(d, x, y))
          .some((d) => !live.some((n) => reg(n) === "no-drag" && after(d, n) && at(n, x, y) && (n.contains(btn) || d.contains(n))));
        const top = document.querySelector(".nb-top")?.getBoundingClientRect().bottom ?? 48;
        const out = [];
        for (const b of document.querySelectorAll("button, input, [role=tab], [role=radio], a[href]")) {
          const r = b.getBoundingClientRect();
          if (!r.width || !r.height || r.top >= top || getComputedStyle(b).visibility === "hidden") continue;
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          if (document.elementFromPoint(x, y)?.closest("button, input, [role=tab], [role=radio], a") !== b) continue;
          if (dragAt(x, y, b)) out.push((b.getAttribute("aria-label") || b.textContent || b.className).trim().slice(0, 30));
        }
        document.documentElement.classList.remove("frameless");
        return out;
      });
      const open = await dead();
      await p.locator(".nb-top-side").click({ timeout: 3000 }).catch(missed()); await calm(700);
      const sideOff = await p.evaluate(() => document.querySelector(".nb").classList.contains("side-off"));
      const closed = await dead();
      await p.locator(".nb-top-side").click({ timeout: 3000 }).catch(missed()); await calm(700);
      // (coordinator) one order for the two everywhere: New folder, then New note (the list's header, the Tree's)
      const order = await p.evaluate(() => [".n-lhead", ".nb-navsec-acts"].map((sel) => { const box = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length); if (!box) return null; const bs = [...box.querySelectorAll("button")].filter((b) => b.getClientRects().length).map((b) => b.getAttribute("aria-label") ?? ""); const f = bs.findIndex((x) => /^New folder/.test(x)), n = bs.findIndex((x) => /^New note/.test(x)); return f < 0 || n < 0 ? null : f < n; }));
      check(`${w}: New folder comes before New note`, order.every((x) => x !== false) && order.some((x) => x === true), order);
      check(`${w}: in the desktop app every button over the top bar takes a click (sidebar open and closed, tabs open)`, sideOff && !open.length && !closed.length, { sideOff, open, closed });
    }
    // the path in the top bar: every step that fits, always the note's own folder
    await p.locator(".n-list .n-item", { hasText: "Note 4" }).first().click({ timeout: 3000 }).catch(missed()); await calm(600);
    const path = await p.evaluate(() => { const h = document.querySelector(".nb-here"); return { text: h.innerText.replace(/\n/g, " › "), folded: !!h.querySelector(".nb-here-more") }; });
    check(`${w}: the path shows the note's folder`, /Work/.test(path.text) && !path.folded, path);
    await p.locator(".n-list .n-item", { hasText: "Long note" }).first().click({ timeout: 3000 }).catch(missed()); await calm(800);
    for (const withDetails of [false, true]) {
      if (withDetails) { await p.keyboard.press("Control+."); await calm(600); }
      const g = await p.evaluate(() => {
        const el = document.querySelector(".nb-tools"); if (!el || !el.offsetParent) return null;
        const gs = [...el.children].filter((x) => x.classList.contains("nb-tgroup"));
        const a = gs.at(-2).getBoundingClientRect(), z = gs.at(-1).getBoundingClientRect();
        const slot = el.querySelector(".nb-tool.ib").getBoundingClientRect().width;
        const rtl = getComputedStyle(el).direction === "rtl";
        return { gap: Math.round(rtl ? a.left - z.right : z.left - a.right), slot: Math.round(slot), wraps: gs.some((x) => x.offsetTop > gs[0].offsetTop + 2) };
      });
      check(`${w}${withDetails ? " with Details" : ""}: the formatting bar has no gap before Undo`, g && !g.wraps && g.gap >= 0 && g.gap <= g.slot + 9, g); // (one slot, with the divider a new group needs)
    }
    check(`${w}: Details shows beside the note`, (await p.locator(".nb-detpanel").count()) === 1);
    await p.keyboard.press("Escape"); await calm(500);
    check(`${w}: Esc closes Details`, (await p.locator(".nb-detpanel").count()) === 0);
    check(`${w}: the note bar's buttons are clear`, !(await buttons(p, ".n-rbar", 0)).length, await buttons(p, ".n-rbar", 0));
    // (R) a click into a note that isn't focused gives the cursor at once, and what's typed lands
    if (w === 1440) for (const [name, sel] of [["Big guide", ".nb-body"], ["Note 4", ".nb-plain"]]) {
      await p.locator(".n-list .n-item", { hasText: name }).first().click({ timeout: 3000 }).catch(missed()); await calm(900);
      await p.locator(".n-list .n-item").first().focus().catch(missed()); await sleep(200);
      const bx = await p.locator(sel).first().boundingBox();
      await p.evaluate(() => { window.__t0 = performance.now(); });
      await p.mouse.click(bx.x + 40, bx.y + 14);
      const focus = await p.evaluate(() => new Promise((res) => { const t0 = window.__t0; const tick = () => { const a = document.activeElement; if (a && (a.isContentEditable || a.tagName === "TEXTAREA") && !a.classList.contains("nb-title")) res(Math.round(performance.now() - t0)); else if (performance.now() - t0 > 3000) res(-1); else requestAnimationFrame(tick); }; tick(); }));
      await p.keyboard.type("qz");
      const landed = await p.evaluate(async (s) => { for (let k = 0; k < 100; k++) { const el = document.querySelector(s); if ((el?.value ?? el?.innerText ?? "").includes("qz")) return true; await new Promise((r) => setTimeout(r, 10)); } return false; }, sel);
      check(`${w}: a click into "${name}" gives the cursor at once, and typing lands`, focus >= 0 && focus <= 150 && landed, { focus, landed });
      await p.keyboard.press("Backspace"); await p.keyboard.press("Backspace"); await calm(300);
    }
    await p.locator(".n-list .n-item", { hasText: "Outline test" }).first().click({ timeout: 3000 }).catch(missed()); await calm(900);
    const roomy = await p.evaluate(() => document.querySelector(".n-read").clientWidth >= 672);
    if (roomy) {
      const items = await p.locator(".nb-outline-i").allInnerTexts();
      check(`${w}: the outline shows beside the note`, items.length === 5, items);
      const page = await p.evaluate(() => { const o = document.querySelector(".nb-outline")?.getBoundingClientRect(), g = document.querySelector(".nb-page").getBoundingClientRect(); return o ? Math.round(g.left - o.right) : null; });
      check(`${w}: the note moves over for the outline (no overlap)`, page != null && page >= 0, page);
      await p.locator(".nb-outline-i", { hasText: "The end" }).click(); await calm(900);
      check(`${w}: a heading in the outline is marked once there`, (await p.locator(".nb-outline-i.on").innerText().catch(() => "")) === "The end");
    } else {
      await p.locator(".n-rbar .nb-olbtn").click({ timeout: 3000 }).catch(missed()); await calm(400);
      check(`${w}: a narrow note opens the outline as a list`, (await p.locator(".menu-catch [role=menuitem]").count()) === 5);
      await p.keyboard.press("Escape"); await calm(300);
    }
    // ---- Round A, once on a computer ----
    if (w === 1440) {
      const menuRows = async () => (await p.locator(".ctx [role^=menuitem]").allInnerTexts()).map((t) => t.split("\n")[0]);
      const esc = async () => { await p.keyboard.press("Escape"); await calm(250); };
      // Ctrl+O: the one search for notes and folders (R: exactly two finders), a note opens by its name
      await p.keyboard.press("Control+o"); await calm(300); await p.keyboard.type("Note 1", { delay: 20 }); await calm(300);
      const label = await p.locator(".nb-spanel input").getAttribute("aria-label").catch(() => null);
      const first = await p.locator(".nb-sres-r").first().innerText().catch(() => "");
      await p.keyboard.press("Enter"); await calm(800);
      check(`${w}: Ctrl+O opens the search for notes and folders, and a note opens by its name`, label === "Search notes, folders and tags" && /Note 1/.test(first) && (await p.locator(".nb-title").inputValue()).startsWith("Note 1"), { label, first });
      // Ctrl+P: an action by its name; Today's note twice is still one note
      await p.keyboard.press("Control+p"); await calm(300); await p.keyboard.type("today", { delay: 20 }); await sleep(200); await p.keyboard.press("Enter"); await calm(900);
      const today = new Date(); const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      await p.keyboard.press("Control+Shift+D"); await calm(900);
      const dailies = /Daily/.test(await p.locator(".nb-here").innerText()) ? await p.locator(".n-list .n-item").count() : -1;
      check(`${w}: Ctrl+P runs Today's note, and today's note stays one note`, (await p.locator(".nb-title").inputValue()) === ymd && dailies === 1, { title: await p.locator(".nb-title").inputValue(), dailies });
      // (review RA-1) today's note opens with the cursor at its end: what's typed lands in it, and no key makes a new note
      await p.keyboard.type("Morning words", { delay: 15 }); await calm(500);
      const typedIn = await p.evaluate(() => document.querySelector(".nb-body")?.textContent.includes("Morning words"));
      const dailies2 = await p.locator(".n-list .n-item").count();
      check(`${w}: typing right after Today's note lands in the note`, typedIn && dailies2 === 1 && (await p.locator(".nb-title").inputValue()) === ymd, { typedIn, dailies2 });
      // "/" menu, a checklist, a code block with colours, and right-to-left paragraphs, in a new rich note
      await p.locator(".nb-newbtn button", { hasText: "New note" }).first().click(); await calm(900);
      await p.locator(".nb-title").fill("Round A test"); await p.locator(".nb-body").click(); await sleep(200);
      await p.keyboard.type("/check", { delay: 25 }); await calm(300);
      const slash = await p.locator(".nb-slash-i").allInnerTexts();
      await p.keyboard.press("Enter"); for (const x of ["Milk", "Bread"]) { await p.keyboard.type(x); await p.keyboard.press("Enter"); } await p.keyboard.press("Enter");
      check(`${w}: "/" opens the list of blocks and adds a checklist`, slash.includes("Checklist") && (await p.locator(".nb-body ul[data-type=taskList] > li").count()) >= 2, slash);
      await p.keyboard.type("/code", { delay: 25 }); await calm(250); await p.keyboard.press("Enter"); await p.keyboard.type("const total = 1 + 2; // sum"); await calm(300);
      await p.locator(".nb-code-lang").selectOption("javascript").catch(missed()); await calm(400);
      check(`${w}: a code block has colours, a language list and Copy`, (await p.locator(".nb-code [class^=hljs-]").count()) > 0 && (await p.locator(".nb-code-lang").count()) === 1 && (await p.locator(".nb-code-copy").count()) === 1);
      await p.keyboard.press("ArrowDown"); await p.keyboard.press("End"); await p.keyboard.press("Enter");
      await p.keyboard.type("نص تجريبي للاتجاه"); await p.keyboard.press("Enter"); await p.keyboard.type("A line read left to right"); await calm(300);
      const dirs = await p.evaluate(() => [...document.querySelectorAll(".nb-body > p")].slice(-2).map((e) => getComputedStyle(e).direction));
      check(`${w}: each paragraph reads its own way (right to left, then left to right)`, dirs[0] === "rtl" && dirs[1] === "ltr", dirs);
      await p.keyboard.press("Control+Shift+X"); await sleep(200);
      check(`${w}: Ctrl+Shift+X sets a paragraph's direction by hand`, ["rtl", "ltr"].includes(await p.locator(".nb-body > p").last().getAttribute("dir")));
      // right-click: the note's menu with the text part; the app's menu where nothing else has one; a row's own
      const bb = await p.locator(".nb-body > p").last().boundingBox();
      await p.mouse.click(bb.x + 10, bb.y + bb.height / 2, { button: "right" }); await calm(350);
      const noteRows = await menuRows(); await esc();
      check(`${w}: right-click in a note: Paste, Select all, then the note's actions`, noteRows.includes("Paste") && noteRows.includes("Copy note") && noteRows.includes("Delete note"), noteRows);
      const top = await p.locator(".nb-top").boundingBox();
      await p.mouse.click(top.x + top.width * 0.72, top.y + top.height / 2, { button: "right" }); await calm(350);
      const appRows = await menuRows(); await esc();
      check(`${w}: right-click on an empty place opens the app's menu`, appRows.some((r) => r.startsWith("New note")) && appRows.includes("Settings"), appRows);
      const browserMenu = await p.evaluate(() => { let shown; const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }); document.querySelector(".nb-top").dispatchEvent(e); shown = !e.defaultPrevented; return shown; }); await esc();
      check(`${w}: the browser's own menu never shows`, !browserMenu);
      await p.locator(".n-list .n-item").first().focus(); await p.keyboard.press("Shift+F10"); await calm(350);
      const kbRows = await menuRows(); await esc();
      check(`${w}: Shift+F10 opens the focused row's menu`, kbRows.includes("Details"), kbRows);
      // find and replace, and Ctrl+Z after Replace all
      await p.getByText("All notes", { exact: true }).first().click(); await calm(600);
      await p.locator(".n-list .n-item", { hasText: "Long note" }).first().click(); await calm(800);
      await p.keyboard.press("Control+h"); await calm(300); await p.keyboard.type("Line 7", { delay: 20 }); await calm(300);
      const found = await p.locator(".nb-find-n").innerText();
      await p.locator(".nb-findbar input[aria-label='Replace with']").fill("Row 7"); await p.locator(".nb-findbar button", { hasText: "All" }).click(); await calm(400);
      const replaced = await p.evaluate(() => document.querySelector(".nb-body").textContent.includes("Row 70"));
      await p.keyboard.press("Control+z"); await calm(400);
      const undone = await p.evaluate(() => document.querySelector(".nb-body").textContent.includes("Line 70") && !document.querySelector(".nb-body").textContent.includes("Row 7"));
      check(`${w}: find, Replace all, and Ctrl+Z takes it back`, found === "1 of 11" && replaced && undone, { found, replaced, undone });
      await p.keyboard.press("Escape"); await calm(300);
      // (R) find in the note: a button among the note's buttons opens a small box under it, over the note. Nothing else
      // moves, in any frame, at 1x and 4x (the note's title, its first line, the formatting bar, every button in the bar)
      await p.locator(".nb-body p").first().click(); await sleep(200);
      const findRun = async (rate) => {
        if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
        await p.evaluate(() => { window.__fr = []; const t0 = performance.now(); const key = () => [".nb > .n-read .nb-title", ".nb > .n-read .nb-body p", ".nb-tools", ...[...document.querySelectorAll(".n-rbar > .ib, .n-rbar > .btn")].map((_, i) => `.n-rbar > :is(.ib, .btn):nth-of-type(${i + 1})`)];
          const f = (ts) => { const sel = key(); window.__fr.push([ts, sel.map((q) => { const e = document.querySelector(q); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(","); }).join("|"), (() => { const b = document.querySelector(".nb-findbar"); return b ? +getComputedStyle(b).opacity : -1; })()]); if (performance.now() - t0 < 900) requestAnimationFrame(f); }; requestAnimationFrame(f); });
        await p.locator(".nb-findbtn").click().catch(missed()); await sleep(1000); // on purpose: the frames are being read
        const t = await p.evaluate(() => window.__fr); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        const moved = t.filter((x) => x[1] !== t[0][1]).length, fades = new Set(t.map((x) => x[2]).filter((o) => o > 0 && o < 1)).size;
        return { frames: t.length, "frames where something moved": moved, "in-between opacities": fades, end: t.at(-1)[2] };
      };
      const cdp = await c.newCDPSession(p);
      const fr1 = await findRun(1); const back1 = await p.evaluate(() => document.activeElement?.getAttribute("aria-label")); await p.keyboard.press("Escape"); await calm(500);
      const escd = await p.evaluate(() => ({ open: !!document.querySelector(".nb-findbar"), inNote: !!document.activeElement?.closest?.(".nb-body, .n-read") }));
      await p.locator(".nb-body p").first().click(); await sleep(200);
      const fr4 = await findRun(4);
      check(`${w}: the find button opens a small box under it; nothing else moves in any frame, at 1x and 4x; it fades in over several frames`, [fr1, fr4].every((r) => r["frames where something moved"] === 0 && r.end === 1) && fr1["in-between opacities"] >= 2 && back1 === "Find in this note", { "1x": fr1, "4x": fr4, focus: back1 });
      check(`${w}: Esc in the find box closes it and puts you back in the note`, !escd.open && escd.inNote, escd);
      const geo = await p.evaluate(() => { const f = document.querySelector(".nb-findbar"), btn = document.querySelector(".nb-findbtn"); if (!f || !btn) return null; const r = f.getBoundingClientRect(), br = btn.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + 30, r.top + r.height / 2); return { right: Math.round(r.right - br.right), gap: Math.round(r.top - br.bottom), w: Math.round(r.width), onTop: !!hit?.closest(".nb-findbar"), pressed: btn.classList.contains("on") }; });
      check(`${w}: the find box sits just under its button, right edges lined up, in front of the note`, !!geo && Math.abs(geo.right) <= 1 && geo.gap >= 0 && geo.gap <= 12 && geo.onTop && geo.pressed && geo.w <= 400, geo);
      // the button again closes it; Esc while writing in the note too (as in a code editor: it stays open while you work)
      await p.locator(".nb-findbtn").click().catch(missed()); await calm(400); const shutByBtn = !(await p.locator(".nb-findbar").count());
      await p.keyboard.press("Control+f"); await calm(400); await p.keyboard.type("Line 3", { delay: 20 }); await calm(300);
      await p.locator(".nb-body p").nth(5).click(); await calm(300); const stays = !!(await p.locator(".nb-findbar").count());
      await p.keyboard.press("Escape"); await calm(400); const shutByEsc = !(await p.locator(".nb-findbar").count());
      const barMenu = await (async () => { await p.locator(".n-rbar .ib[aria-label='More for this note']").click().catch(missed()); await calm(350); const rows = await menuRows(); await esc(); return rows; })();
      check(`${w}: the find button closes it again, it stays open while you write in the note, Esc in the note closes it, and the bar's ⋮ doesn't list Find twice`, shutByBtn && stays && shutByEsc && !barMenu.includes("Find in note"), { shutByBtn, stays, shutByEsc, barMenu });
      await p.keyboard.press("Control+f"); await calm(500);
      const ring = await p.evaluate(() => { const i = document.querySelector(".nb-findbar .nb-find-in input"); if (!i) return {}; const s = getComputedStyle(i); return { border: s.borderTopWidth, shadow: s.boxShadow, bg: s.backgroundColor }; });
      check(`${w}: the find bar is one field with one ring`, ring.border === "0px" && ring.shadow === "none", ring);
      await p.keyboard.press("Escape"); await calm(400);
      // Recently deleted: delete a note, put it back
      await p.locator(".n-list .n-item", { hasText: "Note 30" }).first().click({ button: "right" }); await calm(300);
      await p.locator(".ctx [role=menuitem]", { hasText: "Delete note" }).first().click(); await calm(600);
      if (await p.locator(".ask-catch button", { hasText: /Delete/ }).count()) { await p.locator(".ask-catch button", { hasText: /Delete/ }).first().click(); await calm(600); }
      await p.locator("button[aria-label^='Recently deleted']:visible, button:visible:has-text('Recently deleted')").first().click(); await calm(600);
      const inTrash = await p.locator(".rd-row", { hasText: "Note 30" }).count();
      // (R) a deleted note opens full size where notes open (not inside the small Recently deleted window), to read, with
      // "In Recently deleted", Restore and Delete forever on its bar; nothing beside it moves; Back goes back to the list
      const around = () => p.evaluate(() => [".nb > .n-nav", ".nb > .n-list", ".nb-top"].map((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(",") : null; }).join(" "));
      const where = await p.evaluate(() => { const r = document.querySelector(".nb > .set-catch")?.getBoundingClientRect(); return r && { w: Math.round(r.width), h: Math.round(r.height) }; });
      const before = await around();
      await p.locator(".rd-row", { hasText: "Note 30" }).first().locator(".rd-t").click(); await calm(600);
      const pk = await p.evaluate(() => { const e = document.querySelector(".rd-peek"), r = e?.getBoundingClientRect(); return e && { w: Math.round(r.width), h: Math.round(r.height), bar: /In Recently deleted/.test(e.innerText), restore: !!e.querySelector(".rd-ph .btn:not(.ghost)")?.textContent.includes("Restore"), forever: /Delete forever/.test(e.innerText), edit: !!e.querySelector("[contenteditable=true], textarea, input"),
        // (review of 966e2f1) it reads as a note does: the title and the text at the note's own sizes
        type: (() => { const t = e.querySelector(".rd-title"), b = e.querySelector(".rd-view p"); const f = (x) => x && [getComputedStyle(x).fontSize, getComputedStyle(x).lineHeight]; return { title: f(t), text: f(b) }; })() }; });
      const after = await around();
      await p.keyboard.press("Escape"); await calm(400);
      const backToList = await p.locator(".rd-list").isVisible().catch(() => false) && !(await p.locator(".rd-peek").count());
      check(`${w}: a deleted note opens full size where notes open, read only, with Restore and Delete forever, and Back goes to the list`, !!pk && !!where && pk.w >= where.w - 4 && pk.h >= where.h - 4 && pk.bar && pk.restore && pk.forever && !pk.edit && before === after && backToList, { where, pk, "sidebar, list and top row the same": before === after, backToList });
      await p.locator(".rd-row", { hasText: "Note 30" }).first().locator("button", { hasText: "Restore" }).click().catch(missed()); await calm(700);
      await p.keyboard.press("Escape"); await calm(400);
      check(`${w}: a deleted note waits in Recently deleted and comes back`, inTrash > 0 && (await p.locator(".n-list .n-item", { hasText: "Note 30" }).count()) > 0, { inTrash });
      await p.locator(".n-list .n-item", { hasText: "Note 30" }).first().click().catch(missed()); await calm(800);
      const asNote = await p.evaluate(() => { const t = document.querySelector(".n-read textarea.nb-title"), b = document.querySelector(".n-read .nb-body p, .n-read .nb-plain .cm-line"); const f = (x) => x && [getComputedStyle(x).fontSize, getComputedStyle(x).lineHeight]; return { title: f(t), text: f(b) }; }); // (a rich note's paragraph or a Markdown note's line)
      check(`${w}: a deleted note reads at the sizes the note itself does (title and text)`, !!pk?.type?.title && JSON.stringify(pk.type) === JSON.stringify(asNote), { deleted: pk?.type, note: asNote });
    }
    await shot(p, `touch-desk-${w}`);
    await c.close();
  });

  // ---- (R) phone fixes: the page you left never stays on screen. The browser's "move ended" signal is switched off
  //      here on purpose (the Android WebView can skip it); each page must still be gone when its move ends ----
  for (const [w, h] of [[360, 640], [390, 844]]) await part(`the page left behind goes ${w}`, async () => {
    const tag = `${w}x${h}`;
    const { c, p } = await ctx({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    await p.evaluate(() => window.addEventListener("transitionend", (e) => e.stopImmediatePropagation(), true));
    await p.locator(".n-lhead [aria-label='More for this list'], .n-lhead .ib[aria-haspopup=menu]").last().tap({ timeout: 3000 }).catch(missed()); await calm(500);
    await p.locator(".ctx .seg button", { hasText: "Tiles" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(400);
    await p.keyboard.press("Escape"); await calm(400);
    // what still shows of the pages that aren't the page you're on
    const others = () => p.evaluate(() => [...document.querySelectorAll(".panes > .n-list, .panes > .n-read")].filter((e) => !e.classList.contains("m-push-top") || e.matches("[class*=leave]"))
      .map((e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return { pane: e.classList[0], shows: s.display !== "none" && s.visibility !== "hidden" && +s.opacity > 0.02 && r.width > 0 && r.right > 0 && r.left < innerWidth }; })
      .filter((x) => x.shows));
    // halfway through a move: when a note comes in over the list (or goes off it), the list stays still and solid and the
    // note's page carries its own ground, so nothing of the list shows through the note (R: only the note moves; layout
    // audit L-1). Any other page that leaves has mostly faded. 1 = what shows is right, 0 = not
    const midway = () => p.evaluate(() => new Promise((res) => { const t0 = performance.now();
      const look = () => {
        const note = document.querySelector(".panes > .n-read:is(.m-push-fwd-enter-active, .m-push-back-leave-active)");
        const e = note ? null : document.querySelector(".panes > [class*=m-push-fwd-leave]");
        if (note) return setTimeout(() => { const g = note.querySelector(":scope > .nb-peekground"), pg = note.querySelector(":scope > .nb-page") ?? note.querySelector(":scope > :not(.n-rbar):not(.nb-peekground):not(.nb-pull)");
          if (!g || !pg || getComputedStyle(g).display === "none") return res(0);
          const gr = g.getBoundingClientRect(), pr = pg.getBoundingClientRect(); res(Math.abs(gr.left - pr.left) <= 2 && gr.right >= innerWidth - 2 && +getComputedStyle(pg).opacity > 0.98 ? 1 : 0); }, 120);
        if (e) return setTimeout(() => { const page = e.querySelector(":scope > .nb-page, :scope > .nb-pullbody > .n-items, :scope > .nb-pullbody > .nb-tiles, :scope > .nb-pullbody > :not(.n-lhead)") ?? e; res(+getComputedStyle(page).opacity * +getComputedStyle(e).opacity <= 0.2 ? 1 : 0); }, 200);
        if (performance.now() - t0 > 1500) return res(1); requestAnimationFrame(look); };
      requestAnimationFrame(look); }));
    const steps = [];
    const go = async (name, act) => { const mid = midway(); await act(); const m = await mid; await calm(700); steps.push({ name, mid: Math.round(m * 100) / 100, left: await others() }); };
    await go("open a note from Tiles", () => p.locator(".nb-tile").first().tap({ timeout: 3000 }).catch(missed()));
    await go("back to Tiles", () => p.evaluate(() => window.notesBack?.()));
    await go("open a folder", async () => { await p.locator(".n-lhead .nb-side-btn").first().tap({ timeout: 3000 }).catch(missed()); await calm(600); await p.locator(".n-nav .n-box", { hasText: "Work" }).first().tap({ timeout: 3000 }).catch(missed()); });
    await go("open a note in the folder", () => p.locator(".nb-tile:not(.fold), .n-list .n-item").last().tap({ timeout: 3000 }).catch(missed()));
    await go("back to the folder", () => p.evaluate(() => window.notesBack?.()));
    await go("back to All notes", () => p.evaluate(() => window.notesBack?.()));
    check(`${tag}: after every page change only the new page shows`, steps.every((x) => !x.left.length), steps.filter((x) => x.left.length));
    check(`${tag}: halfway through a page change, a note moves whole on its own ground over the still list (nothing shows through it), and any other old page has mostly faded`, steps.every((x) => x.mid === 1), steps.map((x) => [x.name, x.mid]));
    // (R) swiping an open note to the right: its page follows the finger with the list under it; a short swipe springs
    // back, a long one goes back to the list
    {
      const cdp = await c.newCDPSession(p);
      const sw = async (to, n, ms) => { const tr = await p.locator(".panes > .n-read .nb-title").first().boundingBox().catch(() => null); const y = tr ? tr.y + tr.height / 2 : h * 0.3, x0 = w * 0.3;
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y }] });
        for (let i = 1; i <= n; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + ((to - x0) * i) / n, y }] }); await sleep(ms); }
        const mid = await p.evaluate(() => { const r = document.querySelector(".panes > .n-read > .nb-page") ?? document.querySelector(".panes > .n-read"), l = document.querySelector(".panes > .n-list"); return { read: Math.round(r.getBoundingClientRect().left), list: getComputedStyle(l).display !== "none" }; });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await calm(800);
        return { mid, note: await p.evaluate(() => getComputedStyle(document.querySelector(".panes > .n-read")).display !== "none") }; };
      await p.locator(".nb-tile:not(.fold), .n-list .n-item").first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
      const short = await sw(w * 0.45, 8, 30), long = await sw(w * 0.92, 10, 16);
      check(`${tag}: swiping a note follows the finger; a short swipe springs back, a long one goes back`, short.mid.read > 20 && short.mid.list && short.note && long.mid.read > w * 0.4 && !long.note, { short, long });
      // (R) the note bar has the same buttons on every note (decided by the screen's width, not by the note)
      const bars = [];
      for (const k of [0, 1, 2]) {
        await p.locator(".nb-tile:not(.fold), .n-list .n-item").nth(k).tap({ timeout: 3000 }).catch(missed()); await calm(800);
        bars.push(await p.evaluate(() => [...document.querySelectorAll(".panes > .n-read .n-rbar .ib")].filter((x) => x.offsetWidth).map((x) => [...x.classList].find((c) => c.startsWith("nb-") && c !== "nb-tool") ?? (x.getAttribute("aria-label") || "").split(" ")[0]).join(",")));
        await p.evaluate(() => window.notesBack?.() ?? history.back()); await calm(700);
      }
      check(`${tag}: the note bar has the same buttons on every note`, bars.length === 3 && bars.every((b) => b && b === bars[0]), bars);
      // (R) Open notes: a swipe follows the finger on every row (not only the open note's), and springs back
      for (const k of [3, 4]) { await p.locator(".nb-tile:not(.fold), .n-list .n-item").nth(k).tap({ timeout: 3000 }).catch(missed()); await calm(700); if (k === 3) { await p.evaluate(() => window.notesBack?.() ?? history.back()); await calm(600); } }
      await p.locator(".nb-recent:visible").first().tap({ timeout: 3000 }).catch(missed()); await calm(600);
      const rowsSeen = [];
      for (let r = 0; r < await p.locator(".on-row").count(); r++) {
        const bb = await p.locator(".on-row").nth(r).boundingBox(); const y = bb.y + bb.height / 2, x0 = bb.x + bb.width * 0.4;
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y }] });
        for (let i = 1; i <= 5; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + i * 10, y }] }); await sleep(30); }
        const mid = await p.evaluate((r) => Math.round(document.querySelectorAll(".on-row")[r].getBoundingClientRect().left), r);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await calm(400);
        const back = await p.evaluate((r) => Math.round(document.querySelectorAll(".on-row")[r].getBoundingClientRect().left), r);
        rowsSeen.push({ r, moved: mid - Math.round(bb.x), back: back - Math.round(bb.x) });
      }
      check(`${tag}: in Open notes a swipe follows the finger on every row and springs back`, rowsSeen.length >= 2 && rowsSeen.every((x) => x.moved > 20 && Math.abs(x.back) <= 1), rowsSeen);
      await p.keyboard.press("Escape"); await calm(400);
    }
    await c.close();
  });

  // ---- (review) the phone's note bar's edit time fits whatever the fonts draw: with a wider font (the font settings, or a
  // computer's own fallback fonts) the bar keeps more room for it (0.1.23: "Edited 59 min ago" cut at 372 in Mono) ----
  await part("edit time in a wide font", async () => {
    const out = {};
    for (const fnt of ["mono", "serif"]) for (const w of [360, 372, 390]) {
      const { c, p } = await ctx({ viewport: { width: w, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
      await p.evaluate((f) => { localStorage.setItem("notes:theme", JSON.stringify({ ...JSON.parse(localStorage.getItem("notes:theme") || "{}"), fnt: f })); }, fnt);
      await p.reload(); await p.waitForSelector(".n-list .n-item"); await calm(1000);
      await p.locator(".n-list .n-item", { hasText: "Outline test" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(1100);
      const r = await p.evaluate(() => { const s2 = document.querySelector(".n-rbar .nb-nwhere-s"); if (!s2) return ["no bar"]; const keep = s2.textContent, cut = []; for (const t of ["Edited 59 min ago", "Edited Yesterday"]) { s2.textContent = t; if (s2.scrollWidth > s2.clientWidth + 1) cut.push(t); } s2.textContent = keep; return cut; });
      if (r.length) out[`${fnt} ${w}`] = r;
      await c.close();
    }
    check("the phone's note bar keeps room for the longest edit time in the Mono and Serif fonts too (360, 372, 390)", !Object.keys(out).length, out);
  });

  // ---- (review) the phone's note bar: its place and edit time are never cut, with every button it can have ----
  for (const w of [340, 350, 359, 360, 371, 372, 390, 411, 430]) await part(`note bar, place and time ${w}`, async () => {
    const { c, p } = await ctx({ viewport: { width: w, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    for (const t of ["Long note", "Shopping list"]) { await p.locator(".n-list .n-item", { hasText: t }).first().tap({ timeout: 3000 }).catch(missed()); await calm(800); await p.evaluate(() => window.notesBack?.()); await calm(700); }
    await p.locator(".n-list .n-item", { hasText: "Outline test" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(1200);
    const bar = await p.evaluate(() => { const w = document.querySelector(".n-rbar .nb-nwhere"); return { cut: w ? [...w.children].some((x) => x.scrollWidth > x.clientWidth + 1) : true, text: w?.textContent.trim(), buttons: [...document.querySelectorAll(".n-rbar > .ib, .n-rbar > button")].filter((b) => b.getClientRects().length).map((b) => b.getAttribute("aria-label")?.split(" ")[0]) }; });
    check(`${w}: the note bar's place and edit time are never cut`, !bar.cut, bar);
    const longest = await p.evaluate(() => { const s2 = document.querySelector(".n-rbar .nb-nwhere-s"); if (!s2) return null; const keep = s2.textContent, out = {}; for (const t of ["Edited 22 min ago", "Edited Yesterday", "Waiting for the server"]) { s2.textContent = t; out[t] = s2.scrollWidth > s2.clientWidth + 1; } s2.textContent = keep; return out; });
    check(`${w}: the longest edit times fit on the note bar too`, longest && !Object.entries(longest).filter(([k]) => k !== "Waiting for the server").some(([, v]) => v), longest);
    await p.locator(".n-rbar [aria-label='More for this note']").tap({ timeout: 3000 }).catch(missed()); await calm(600);
    const items = await p.locator(".ctx [role=menuitem]").allTextContents();
    const lost = ["Outline", "Pin", "View", "Open notes"].filter((k) => !bar.buttons.some((b) => b && k.toLowerCase().startsWith(b.toLowerCase().slice(0, 4))) && !items.some((x) => x.includes(k) || (k === "Pin" && /Unpin/.test(x)) || (k === "View" && /^Edit/.test(x))));
    check(`${w}: a button that leaves the note bar is in its ⋮ menu`, !lost.length, { lost, buttons: bar.buttons });
    await c.close();
  });
  // ---- (R) phone fixes, more: sheets reach the bottom edge (under the phone's own buttons), Open notes closes notes ----
  await part("sheets reach the bottom", async () => {
    const { c, p } = await ctx({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    await p.evaluate(() => document.documentElement.style.setProperty("--nsb", "48px")); await calm(300);
    // (R) with the phone's first frame late, the sidebar and a menu sheet never show in their open place before they move
    {
      const cdp0 = await c.newCDPSession(p);
      const lf = await lateFrames(p, cdp0, 'document.querySelector(".n-lhead .nb-side-btn").click()', ".nb-drawer", ".nb-scrim");
      await p.keyboard.press("Escape"); await calm(900);
      const lm = await lateFrames(p, cdp0, 'document.querySelector(".n-lhead .ib[aria-haspopup=menu]").click()', ".ctx", null);
      await p.keyboard.press("Escape"); await calm(700);
      check("390: with the phone's first frame late, the sidebar (and its dim) and a menu sheet don't show in their open place before they slide in", lf.moved && !lf.early && lm.moved && !lm.early, { sidebar: lf, menu: lm });
    }
    // (R) on the phone too, folders open and close in place in the sidebar: no row drawn over another on any frame
    {
      await p.locator(".n-lhead .nb-side-btn").first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
      const fx = [];
      for (let i = 0; i < 2; i++) fx.push(await unfoldFrames(p, '.n-nav .nb-fold:not(.nb-tag) .nb-twist', `phone folders ${i ? "show" : "hide"}`)), await calm(250);
      check("390: folders open and close in place in the phone sidebar: no row drawn over another on any frame", fx.every((x) => !x.missing && !x.bad), fx);
      await p.keyboard.press("Escape"); await calm(700);
    }
    // (review) a tap right as the sidebar starts to close reaches the page under it
    {
      const cdp = await c.newCDPSession(p);
      await p.locator(".n-lhead .nb-side-btn").first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
      await p.locator(".n-nav .n-box", { hasText: "Health" }).first().tap({ timeout: 3000 }).catch(missed()); await sleep(80);
      const m = await p.locator(".n-lhead .ib[aria-haspopup=menu]").last().boundingBox();
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: m.x + m.width / 2, y: m.y + m.height / 2 }] }); await sleep(40);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await calm(700);
      check("390: a tap as the sidebar closes reaches the page (the list's menu opens)", (await p.locator(".ctx").count()) === 1);
      await p.keyboard.press("Escape"); await calm(500);
      await p.locator(".n-lhead .nb-side-btn").first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
      await p.locator(".n-nav .n-box", { hasText: "All notes" }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    }
    // open a note and come back, so a hidden note (and its formatting bar) is still there behind the list
    await p.locator(".n-list .n-item").first().tap({ timeout: 3000 }).catch(missed()); await calm(900);
    await p.evaluate(() => window.notesBack?.()); await calm(900);
    const sheetAt = () => p.evaluate(() => { const e = document.querySelector(".ctx, .set"); if (!e) return null; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return { bottom: Math.round(r.bottom), pad: parseFloat(s.paddingBottom), h: innerHeight }; });
    await p.locator(".n-lhead [aria-label='More for this list'], .n-lhead .ib[aria-haspopup=menu]").last().tap({ timeout: 3000 }).catch(missed()); await calm(600);
    const s1 = await sheetAt();
    check("390: a menu sheet runs to the bottom edge, its rows clear of the phone's buttons", s1 && s1.bottom >= s1.h - 1 && s1.pad >= 48, s1);
    await p.keyboard.press("Escape"); await calm(500);
    // Open notes: three notes opened, the button counts them, ✕ closes one, Close all closes the rest
    for (const k of [0, 1, 2]) { await p.locator(".n-list .n-item").nth(k).tap({ timeout: 3000 }).catch(missed()); await calm(800); if (k < 2) { await p.evaluate(() => window.notesBack?.()); await calm(800); } }
    const badge = await p.locator(".n-rbar .nb-recent-n").textContent().catch(() => null);
    check("390: the note bar's Open notes button counts the open notes (not a clock)", badge === "3" && (await p.locator(".n-rbar .nb-recent [aria-label], .n-rbar .nb-recent").first().getAttribute("aria-label"))?.startsWith("Open notes"), badge);
    await p.locator(".n-rbar .nb-recent").tap({ timeout: 3000 }).catch(missed()); await calm(600);
    const rows = await p.locator(".on-row").count();
    await p.locator(".on-row").nth(1).locator(".on-x").tap({ timeout: 3000 }).catch(missed()); await calm(600);
    const after = await p.locator(".on-row").count();
    const sh = await sheetAt();
    check("390: Open notes lists them, each with a close button that closes it", rows === 3 && after === 2, { rows, after });
    check("390: the Open notes sheet runs to the bottom edge", sh && sh.bottom >= sh.h - 1, sh);
    await p.locator(".on-notes button", { hasText: "Close all" }).tap({ timeout: 3000 }).catch(missed()); await calm(900);
    const back = await p.evaluate(() => ({ sheet: !!document.querySelector(".on-notes"), list: !!document.querySelector(".n-list.m-push-top, .panes > .n-list:not([style*='display: none'])"), notes: document.querySelectorAll(".n-list .n-item").length }));
    check("390: Close all closes them and shows the list (the notes stay)", !back.sheet && back.notes > 3, back);
    await c.close();
  });
  // ---- (R) a computer: the leftmost panel keeps one width in every view and never moves; the sidebar's folders scroll
  //      on their own, the foot stays put; rows end like they start; the Explorer's edge drags; Ctrl+W closes a tab ----
  await part("panels keep their width", async () => {
    const { c, p } = await ctx({ viewport: { width: 1440, height: 640 } });
    const view = async (k) => { await p.locator(".nb-viewseg:visible [role=radio]").nth(k).click(); await calm(700); };
    const w = (sel) => p.evaluate((sel) => { const e = document.querySelector(sel); return e && e.getClientRects().length ? Math.round(e.getBoundingClientRect().width) : 0; }, sel);
    await view(1); const panels = await w(".n-nav"), panelsList = await w(".n-list");
    // Panels → Tree, frame by frame: the leftmost panel's width and place never change
    await p.evaluate(() => { window.__nav = []; const t0 = performance.now(); const f = () => { const e = document.querySelector(".n-nav").getBoundingClientRect(); window.__nav.push([Math.round(e.left), Math.round(e.width)]); if (performance.now() - t0 < 600) requestAnimationFrame(f); }; requestAnimationFrame(f); });
    await p.locator(".nb-viewseg:visible [role=radio]").nth(0).click(); await calm(800);
    const frames = await p.evaluate(() => window.__nav);
    const tree = await w(".n-nav");
    check("1440: the leftmost panel is as wide in Tree as in Panels", tree === panels, { tree, panels });
    check("1440: switching Panels to Tree, the leftmost panel doesn't move or resize on any frame", new Set(frames.map((x) => x.join())).size === 1, [...new Set(frames.map((x) => x.join()))]);
    await view(2); const explorer = await w(".n-list");
    // (R) the sidebar's foot has no ground of its own, and nothing scrolls under it (it isn't inside what scrolls), in each view
    const footOk = [];
    for (const k of [0, 1, 2]) {
      await view(k);
      footOk.push(await p.evaluate(() => { const f = [...document.querySelectorAll(".nb-navend")].find((e) => e.getClientRects().length); if (!f) return "none";
        const bg = getComputedStyle(f).backgroundColor, clear = bg === "transparent" || /rgba\(.*,\s*0\)$/.test(bg);
        let inScroll = false; for (let n = f.parentElement; n && !n.classList.contains("nb"); n = n.parentElement) { const o = getComputedStyle(n).overflowY; if (o === "auto" || o === "scroll") inScroll = true; }
        return clear && !inScroll ? "ok" : { bg, inScroll }; }));
    }
    check("1440: the sidebar's foot has no background and nothing scrolls under it (Tree, Panels, Explorer)", footOk.every((x) => x === "ok"), footOk);
    await view(2);
    check("1440: Explorer is as wide as Panels' two columns", Math.abs(explorer - (panels + panelsList)) <= 2, { explorer, panels, panelsList });
    // the Explorer's edge drags
    const edge = await p.locator(".nb-resize:not(.nb-navsize)").boundingBox();
    if (edge) { await p.mouse.move(edge.x + edge.width / 2, edge.y + 200); await p.mouse.down(); await p.mouse.move(edge.x + edge.width / 2 + 80, edge.y + 200, { steps: 6 }); await p.mouse.up(); await calm(300); }
    const dragged = await w(".n-list");
    check("1440: the edge beside Explorer drags", dragged >= explorer + 70, { explorer, dragged });
    await p.locator(".nb-resize:not(.nb-navsize)").dblclick().catch(missed()); await calm(300);
    // Panels: the folders scroll in their own area, the foot stays put, and the list scrolls back up
    await view(1);
    const sc = await p.evaluate(() => { const s = document.querySelector(".n-nav .nb-navscroll"), f = document.querySelector(".n-nav .nb-navend"), n = document.querySelector(".n-nav"); if (!s || !f) return null;
      return { room: s.scrollHeight - s.clientHeight, inside: s.contains(f), footRight: Math.round(n.getBoundingClientRect().right - f.getBoundingClientRect().right), gap: Math.round(f.getBoundingClientRect().top - s.getBoundingClientRect().bottom) }; });
    check("1440: the sidebar's foot is outside the folders' scroll, full width, right under it", sc && !sc.inside && sc.footRight <= 1 && sc.gap >= -1 && sc.gap <= 1, sc);
    const nav = await p.locator(".n-nav .nb-navscroll").boundingBox(), foot = await p.locator(".n-nav .nb-navend").boundingBox();
    let ups = 0;
    for (let k = 0; k < 6; k++) {
      await p.mouse.move(nav.x + 80, nav.y + 60); await p.mouse.wheel(0, 2000); await sleep(150);
      await p.mouse.move(foot.x + 80, foot.y + 10); await p.mouse.wheel(0, -2000); await sleep(150);
      await p.mouse.move(nav.x + 80, nav.y + 60); await p.mouse.wheel(0, -2000); await sleep(200);
      if ((await p.evaluate(() => document.querySelector(".n-nav .nb-navscroll").scrollTop)) === 0) ups++;
    }
    check("1440: the sidebar scrolls down and always back up", ups === 6, { ups });
    // rows: the end mirrors the start; on hover the count stays and the ⋮ comes before it
    const row = p.locator(".n-nav .n-src.nb-fold", { hasText: "Recipes" }).first();
    await row.hover(); await calm(300);
    const rg = await row.evaluate((r) => { const b = r.getBoundingClientRect(), c = r.querySelector(".n-count"), m = r.querySelector(".n-more"), i = r.querySelector(".n-bi svg").getBoundingClientRect();
      const cv = c && getComputedStyle(c).visibility === "visible" && getComputedStyle(c).display !== "none" ? c.getBoundingClientRect() : null, mr = m.getBoundingClientRect();
      return { left: Math.round(i.left - b.left), count: !!cv, moreBeforeCount: cv ? mr.right <= cv.left + 1 : false }; });
    check("1440: on hover a row keeps its count, and the ⋮ sits before it", rg.count && rg.moreBeforeCount, rg);
    const ind = await p.evaluate(() => { const x = (t) => { const r = [...document.querySelectorAll(".n-nav .n-src.nb-fold")].find((e) => e.textContent.trim().startsWith(t)); return r ? Math.round(r.querySelector(".n-bi").getBoundingClientRect().left) : null; }; return { work: x("Work"), projects: x("Projects"), website: x("Website") }; });
    check("1440: folders inside folders still step in, level by level", ind.work != null && ind.projects > ind.work + 10 && ind.website > ind.projects + 10, ind);
    // a row with no arrow ends its count at the row's padding (as far from the edge as its icon starts)
    const ends = await p.evaluate(() => [...document.querySelectorAll(".n-nav .n-src.nb-fold:not(.sub)")].filter((r) => r.querySelector(".n-count") && !r.querySelector(":scope > .nb-twist")).slice(0, 4).map((r) => { const b = r.getBoundingClientRect(), i = r.querySelector(".n-bi svg").getBoundingClientRect(), c = r.querySelector(".n-count").getBoundingClientRect(); return [Math.round(i.left - b.left), Math.round(b.right - c.right)]; }));
    check("1440: a row with no arrow: its count ends as far from the edge as its icon starts", ends.length > 0 && ends.every(([l, r]) => Math.abs(l - r) <= 3), ends);
    // linked folders: after your own, under their heading, in Panels, the Tree and Explorer
    const order = async () => p.evaluate(() => [...document.querySelectorAll(".n-nav .nb-navsec, .n-nav .n-src.nb-fold:not(.sub), .nb-tree > li > .nb-trow, .nb-tree > li > .nb-linksec, .nb-tree > li > .nb-tnote.top, .nb-tiles > .nb-tsec, .nb-tiles > .nb-tile-w")].filter((e) => e.getClientRects().length)
      .map((e) => (e.matches(".nb-linksec") || /^linked folders/i.test(e.textContent.trim()) ? "LINKED" : e.matches(".nb-tsec") ? "#" + e.textContent.trim() : e.matches(".nb-navsec") ? "#" + e.textContent.trim() : e.matches(".nb-tnote") ? "note" : e.textContent.trim().replace(/\d+$/, "").replace(/\s.*$/, ""))));
    const linkedOk = (o) => { const h = o.indexOf("LINKED"); return h > 0 && o.slice(h + 1).includes("Recipes") && o.slice(0, h).includes("Recipes") && !o.slice(h + 1).some((x) => x === "note"); };
    const panelsOrder = await order();
    await view(0); const treeOrder = await order();
    await view(2); const xOrder = await order(); await view(1);
    check("1440: linked folders come after your own, under their heading (Panels, Tree, Explorer)", linkedOk(panelsOrder) && linkedOk(treeOrder) && linkedOk(xOrder), { panelsOrder: panelsOrder.slice(-6), treeOrder: treeOrder.slice(-6), xOrder: xOrder.slice(-6) });
    const handle = await p.evaluate(() => { const n = document.querySelector(".n-nav").getBoundingClientRect(), h = document.querySelector(".nb-navsize").getBoundingClientRect(); return { border: n.right - 0.5, mid: (h.left + h.right) / 2 }; });
    check("1440: the folders' edge handle sits on the border", Math.abs(handle.mid - handle.border) <= 1.5, handle);
    // (R) a folder (and tags) open in place: frames while each opens and closes, in Tree and Panels
    const fx = [];
    await view(0);
    for (let i = 0; i < 2; i++) fx.push(await unfoldFrames(p, '.nb-tree .nb-trow:has(.n-count) .nb-tfold', `Tree folder ${i ? "close" : "open"}`)), await calm(250);
    fx.push(await unfoldFrames(p, '.nb-tagfold', "Tree tags hide")); await calm(250); fx.push(await unfoldFrames(p, '.nb-tagfold', "Tree tags show")); await calm(250);
    await view(1);
    for (let i = 0; i < 2; i++) fx.push(await unfoldFrames(p, '.nb-fold:not(.nb-tag) .nb-twist', `Panels folders ${i ? "show" : "hide"}`)), await calm(250);
    for (let i = 0; i < 2; i++) fx.push(await unfoldFrames(p, '.nb-tag .nb-twist', `Panels tag ${i ? "close" : "open"}`)), await calm(250);
    check("1440: folders and tags open and close in place: no row drawn over another on any frame (Tree, Panels)", fx.every((x) => !x.missing && !x.bad), fx);
    const secA = await p.locator(".nb-tagsec").getAttribute("aria-expanded"); await p.locator(".nb-tagsec > span").first().click(); await calm(500);
    const secB = await p.locator(".nb-tagsec").getAttribute("aria-expanded"); await p.locator(".nb-tagsec").focus(); await p.keyboard.press("Enter"); await calm(500);
    const secC = await p.locator(".nb-tagsec").getAttribute("aria-expanded");
    check("1440: a click on a section's header label (or Enter) opens and closes the section", secA !== secB && secC === secA, { secA, secB, secC });
    // (R) a row's buttons (⋮, New note here, the arrow) have their icon in the exact middle; rows sit 8px from the edge
    const cen = [];
    for (const [k, rowSel] of [[0, ".nb-tree .nb-trow"], [1, ".n-nav .nb-fold:not(.nb-tag)"]]) {
      await view(k); await p.locator(rowSel).first().hover(); await calm(350);
      cen.push(await p.evaluate((rowSel) => { const r = document.querySelector(rowSel), sc = r.closest(".nb-navscroll").getBoundingClientRect(), rr = r.getBoundingClientRect();
        return { inset: Math.round(rr.left - sc.left), offs: [...r.querySelectorAll("button.ib")].filter((e) => e.getClientRects().length && e.querySelector("svg")).map((e) => { const b = e.getBoundingClientRect(), g = e.querySelector("svg").getBoundingClientRect(); return Math.max(Math.abs(g.left + g.width / 2 - b.left - b.width / 2), Math.abs(g.top + g.height / 2 - b.top - b.height / 2)); }) }; }, rowSel));
    }
    check("1440: a sidebar row's buttons have their icons in the middle (±0.5px), and rows sit 8px from the edge in Tree and Panels", cen.every((c) => c.inset === 8 && c.offs.length && c.offs.every((o) => o <= 0.5)), cen);
    // (R) the Tree has All notes as its first row; it opens Panels with all your notes; the folders' section is "Folders"
    // (R's decision 13, which replaced "Notes")
    await view(0);
    const treeTop = await p.evaluate(() => ({ first: document.querySelector(".nb-navscroll .n-box")?.textContent.trim(), sec: document.querySelector(".nb-navscroll .nb-navsec > span")?.textContent.trim() }));
    await p.locator(".nb-navscroll .n-box", { hasText: "All notes" }).first().click(); await calm(900);
    const afterAll = await p.evaluate(() => ({ panels: document.querySelector(".nb-viewseg [role=radio][aria-checked=true]")?.getAttribute("aria-label"), list: document.querySelector(".nb-lhead-d .nb-lname")?.textContent.trim(), sec: document.querySelector(".nb-navscroll .nb-navsec > span")?.textContent.trim() }));
    check("1440: the Tree starts with All notes, which opens Panels with all your notes; the folders' section says Folders in both", /^All notes/.test(treeTop.first ?? "") && treeTop.sec === "Folders" && /^Panels/.test(afterAll.panels ?? "") && afterAll.list === "All notes" && afterAll.sec === "Folders", { treeTop, afterAll });
    // (R) the top row: one height and one line in every view; the list header never squeezed; window buttons on its middle line
    const rowsAt = [];
    for (const k of [0, 1, 2]) { await view(k); rowsAt.push(await p.evaluate(() => { const g = (s) => [...document.querySelectorAll(s)].find((e) => e.getClientRects().length)?.getBoundingClientRect(); const t = g(".nb-top"), l = g(".nb-lhead-d"); return { top: t && [Math.round(t.top), Math.round(t.height)], lhead: l && [Math.round(l.top), Math.round(l.height)] }; })); }
    const wb = await p.evaluate(() => { const d = document.createElement("div"); d.className = "winbtns"; d.style.visibility = "hidden"; document.body.append(d); const r = d.getBoundingClientRect(); d.remove(); return { mid: r.top + r.height / 2 }; });
    check("1440: the top row is one height in every view, the list header too, and the window buttons sit on its middle line", rowsAt.every((x) => x.top?.join() === "0,48" && (!x.lhead || x.lhead.join() === "0,48")) && Math.abs(wb.mid - 24) <= 1, { rowsAt, wb });
    // (R) the first row's highlight keeps its space from the top row's line
    await view(1);
    const gapTop = await p.evaluate(() => { const sc = document.querySelector(".nb-navscroll").getBoundingClientRect(), first = document.querySelector(".nb-navscroll .n-box").getBoundingClientRect(); return Math.round(first.top - sc.top); });
    check("1440: the first row in the sidebar doesn't touch the top row (space above its highlight)", gapTop >= 4, { gapTop });
    // (R) tiles draw their whole shadow (nothing cuts it off at the corners)
    await view(2);
    const cv = await p.evaluate(() => { const w = document.querySelector(".nb-tile-w"); return w ? getComputedStyle(w).contentVisibility : "none"; });
    check("1440: tiles aren't cut off at their edges (their shadow shows whole)", cv !== "auto", { cv });
    // (R) Explorer: Up, Sort and a path; Alt+Left goes up; the header stays when the tiles scroll
    for (let i = 0; i < 6 && (await p.locator(".nb-lhead-d .nb-up").count()); i++) { await p.locator(".nb-lhead-d .nb-up").click(); await calm(500); }
    for (const n of ["Work", "Projects", "Website", "Launch"]) { await p.evaluate((n) => [...document.querySelectorAll(".nb-tile")].find((e) => e.querySelector(".nb-tile-n")?.textContent.trim() === n)?.click(), n); await calm(600); }
    const xh = await p.evaluate(() => ({ up: !!document.querySelector(".nb-lhead-d .nb-up")?.getClientRects().length, sort: !!document.querySelector(".nb-lhead-d .nb-sortbtn")?.getClientRects().length, cur: document.querySelector(".nb-lpath .cur")?.textContent.trim(), whole: (() => { const c = document.querySelector(".nb-lpath .cur"); return c && c.scrollWidth <= c.clientWidth + 1; })() }));
    await p.keyboard.press("Alt+ArrowLeft"); await calm(600);
    const afterUp = await p.evaluate(() => document.querySelector(".nb-lpath .cur")?.textContent.trim());
    await p.locator(".nb-lpath button.nb-lcrumb").first().click().catch(missed()); await calm(500); await p.keyboard.press("Escape").catch(missed());
    check("1440: Explorer shows Up, Sort and where you are, and Alt+Left goes up a level", xh.up && xh.sort && xh.cur === "Launch" && xh.whole && afterUp === "Website", { xh, afterUp });
    // (R) search: a button on the top row opens a wide panel; Esc closes it and gives the button its focus back
    await p.locator(".nb-top-searchbtn").click(); await calm(400);
    const sp = await p.evaluate(() => { const e = document.querySelector(".nb-spanel"); return e && { w: Math.round(e.getBoundingClientRect().width), focus: document.activeElement?.closest(".nb-spanel") != null }; });
    await p.keyboard.type("work"); await calm(300);
    const groups = await p.evaluate(() => [...document.querySelectorAll(".nb-spanel .nb-sres-h")].map((e) => e.textContent.split("·")[0].trim()));
    await p.keyboard.press("Escape"); await calm(300);
    const spGone = await p.evaluate(() => ({ open: !!document.querySelector(".nb-spanel"), focus: document.activeElement?.classList.contains("nb-top-searchbtn") }));
    check("1440: the search button opens a wide search panel (notes, folders, tags); Esc closes it back to the button", sp?.w === 640 && sp.focus && groups.includes("Notes") && groups.includes("Folders") && !spGone.open && spGone.focus, { sp, groups, spGone });
    // (R) Files opens in the note's column in every view (in Explorer it covered the sidebar)
    const filesAt = [];
    for (const k of [0, 1, 2]) { await view(k); await p.locator(".nb-navend:visible button[aria-label=Files]").first().click(); await calm(600);
      filesAt.push(await p.evaluate(() => { const f = document.querySelector(".fb")?.getBoundingClientRect(), r = document.querySelector(".n-read").getBoundingClientRect(); return f ? [Math.round(f.left - r.left), Math.round(f.width - r.width)] : null; }));
      await p.keyboard.press("Escape"); await calm(400); }
    check("1440: Files opens in the note's column in Tree, Panels and Explorer (never over the sidebar)", filesAt.every((x) => x && Math.abs(x[0]) <= 1 && Math.abs(x[1]) <= 1), filesAt);
    await view(1); await p.locator(".n-nav .n-box", { hasText: "All notes" }).first().click().catch(missed()); await calm(600);
    // (R) switching to a tab with no Outline: the Outline fades from where it stands, it doesn't jump left first (1920)
    {
      await p.setViewportSize({ width: 1920, height: 900 }); await calm(600);
      await p.locator(".n-list .n-item", { hasText: "Outline test" }).first().click({ modifiers: ["Control"] }); await calm(800);
      await p.locator(".n-list .n-item", { hasText: "Note 4" }).first().click({ modifiers: ["Control"] }); await calm(800);
      await p.locator(".nb-tab", { hasText: "Outline test" }).first().click(); await calm(800);
      const pr = p.evaluate(() => new Promise((res) => { const xs = []; const t0 = performance.now();
        const tick = () => { const o = document.querySelector(".nb-outline"); if (o && +getComputedStyle(o).opacity > 0.02) xs.push(o.getBoundingClientRect().left); if (performance.now() - t0 < 450) requestAnimationFrame(tick); else res(xs); };
        requestAnimationFrame(tick); }));
      await p.locator(".nb-tab", { hasText: "Note 4" }).first().click(); const xs = await pr;
      const range = xs.length ? Math.round(Math.max(...xs) - Math.min(...xs)) : 0;
      check("1920: switching to a tab with no Outline, the Outline leaves from where it stands (no jump)", xs.length > 0 && range <= 14, { range, frames: xs.length });
      await p.setViewportSize({ width: 1440, height: 640 }); await calm(600);
    }
    await p.locator(".n-list .n-item", { hasText: "Switched heads" }).first().click(); await calm(900);
    const ol = await p.evaluate(() => [...document.querySelectorAll(".nb-outline .nb-outline-i")].map((e) => e.textContent.trim()));
    check("1440: a note switched from Markdown to rich still has its Outline (headings in a quote too)", ol.join("|") === "Start|Middle part|In a quote", { ol });
    // Ctrl+W closes the note's tab; a #tag opened from the Tree turns it to Panels
    await p.locator(".n-list .n-item").first().click(); await calm(600);
    await p.locator(".n-list .n-item").nth(1).click({ modifiers: ["Control"] }); await calm(600);
    const tabs0 = await p.locator(".nb-tab").count();
    await p.keyboard.press("Control+w"); await calm(500);
    check("1440: Ctrl+W closes the note's tab", tabs0 >= 2 && (await p.locator(".nb-tab").count()) === tabs0 - 1, { tabs0, now: await p.locator(".nb-tab").count() }); // (R) every note has a tab, one too
    // (R) every click opens a tab; (review) with many tabs, + and ▾ stay in view and the open tab is always whole
    for (let i = 0; i < 9; i++) { await p.locator(".n-list .n-item").nth(i).click({ modifiers: ["Control"] }); await sleep(250); } // (review) opened quickly (on purpose: taps in quick succession)
    await calm(300);
    const many = await p.evaluate(() => { const t = document.querySelector(".nb-top .nb-tabs"), tr = t.getBoundingClientRect(), wr = t.parentElement.getBoundingClientRect();
      const inside = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= wr.left - 1 && r.right <= wr.right + 1; };
      const on = t.querySelector(".nb-tab.on")?.getBoundingClientRect();
      const cut = [...t.querySelectorAll(".nb-tab")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < tr.left - 1 || r.right > tr.right + 1); }).length;
      return { n: t.querySelectorAll(".nb-tab").length, plus: inside(document.querySelector(".nb-top .nb-tab-new")), list: inside(document.querySelector(".nb-top .nb-tab-list")), whole: !!on && on.left >= tr.left - 1 && on.right <= tr.right + 1, cut }; });
    check("1440: with many tabs opened quickly, + and ▾ stay in view, the open tab shows whole and no tab is cut", many.n >= 8 && many.plus && many.list && many.whole && many.cut === 0, many);
    await view(0);
    await p.evaluate(() => dispatchEvent(new CustomEvent("notes:open-tag", { detail: "ideas" }))); await calm(900);
    const tagged = await p.evaluate(() => ({ panels: document.querySelector(".nb-viewseg [role=radio]:nth-child(2)")?.getAttribute("aria-checked"), head: document.querySelector(".n-lhead")?.textContent ?? "" }));
    check("1440: a #tag opened from the Tree shows its notes in Panels", tagged.panels === "true" && /#ideas/.test(tagged.head), tagged);
    // (R) closing a tab: the closed one goes at once (never drawn over the others) and the rest slide to their place
    // together, each as one piece (0.1.17 drew the closed tab over its neighbour while it faded)
    await view(1); await p.locator(".n-nav .n-box", { hasText: "All notes" }).first().click(); await calm(600);
    for (let g = 0; g < 20 && (await p.locator(".nb-top .nb-tab:not(.nb-tab-leave-active) .nb-tab-x").count()); g++) { await p.evaluate(() => document.querySelector(".nb-top .nb-tab:not(.nb-tab-leave-active) .nb-tab-x")?.click()); await calm(250); }
    for (let i = 0; i < 3; i++) { await p.locator(".n-list .n-item").nth(i).click({ modifiers: ["Control"] }); await calm(300); }
    await calm(500);
    const shut = await p.evaluate(() => new Promise((res) => { const fr = []; const t0 = performance.now();
      const tick = () => { fr.push([...document.querySelectorAll(".nb-top .nb-tab")].filter((e) => e.getClientRects().length).map((e) => { const a = e.getBoundingClientRect(); const t = e.querySelector("bdi")?.getBoundingClientRect(); return { id: e.dataset.tab, x: a.left, r: a.right, tx: t ? t.left - a.left : 0, gone: e.classList.contains("nb-tab-leave-active"), o: +getComputedStyle(e).opacity }; }));
        if (performance.now() - t0 < 450) requestAnimationFrame(tick); else res(fr); };
      document.querySelectorAll(".nb-top .nb-tab .nb-tab-x")[0].click(); requestAnimationFrame(() => requestAnimationFrame(tick)); }));
    const over = shut.filter((f) => f.some((L) => L.gone && L.o > 0.05 && f.some((t) => !t.gone && Math.min(L.r, t.r) - Math.max(L.x, t.x) > 6))).length;
    const stay = shut.at(-1).filter((t) => !t.gone).map((t) => t.id);
    const path = stay.map((id) => shut.map((f) => f.find((t) => t.id === id && !t.gone)).filter(Boolean));
    const slid = path.filter((xs) => new Set(xs.map((t) => Math.round(t.x))).size > 2).length;
    const inner = Math.max(0, ...path.map((xs) => Math.max(...xs.map((t) => t.tx)) - Math.min(...xs.map((t) => t.tx))));
    check("1440: closing a tab, the closed one is never drawn over the others, and the rest slide over whole (title still in its tab)", over === 0 && slid === stay.length && inner <= 0.5, { over, slid, stay: stay.length, inner });
    // (R) the sidebar foot: one row of named icons (Files, Recently deleted, Theme, Settings) with space below its
    // highlight in every view; Theme is a small menu (Light, Dark, System)
    const feet = [];
    for (const v of [0, 1, 2]) { await view(v); await calm(500);
      const sel = v === 2 ? ".nb-xend" : ".n-nav > .nb-navend";
      await p.locator(`${sel} button`).last().hover(); await calm(250);
      feet.push(await p.evaluate((sel) => { const f = document.querySelector(sel); const bs = [...f.querySelectorAll("button")].filter((x) => x.getClientRects().length);
        return { names: bs.map((b) => b.getAttribute("aria-label")?.replace(/,.*$/, "")).join("|"), tips: bs.every((b) => b.dataset.tip), below: Math.round(innerHeight - bs.at(-1).getBoundingClientRect().bottom) }; }, sel)); }
    check("1440: the sidebar foot is one row of named icons with space below its highlight in Tree, Panels and Explorer", feet.every((f) => f.names === "Files|Recently deleted|Theme|Settings" && f.tips && f.below >= 4), feet);
    await view(1);
    await p.locator(".n-nav .nb-footbtn[aria-label=Theme]").click(); await calm(450);
    const tm = await p.evaluate(() => [...document.querySelectorAll("[role=menuitem]")].map((e) => e.textContent.trim()).join("|"));
    const before = await p.evaluate(() => document.documentElement.dataset.mode);
    await p.getByRole("menuitem", { name: before === "dark" ? "Light" : "Dark" }).click(); await calm(400);
    const after = await p.evaluate(() => document.documentElement.dataset.mode);
    // (audit C-16d) the same four choices and words as Settings › Appearance › Mode
    check("1440: the foot's Theme button offers Auto, Light, Dark and By the clock (as Settings does), and a pick changes the look", tm === "Auto|Light|Dark|By the clock" && after !== before, { tm, before, after });
    // (review) showing the sidebar never stands still part-way: in Tree, Panels and Explorer, every drawn frame from the
    // first move to the last moves it, in at least 8 steps, with no gap over 50ms between them (f114f7a's fixed timers
    // stalled it mid-slide on a real screen: 300ms at 4x CPU)
    const shows = [];
    // (review) hide it first and wait until it's really hidden (a click while the view switch is still settling can be
    // missed), then measure the show
    const sideOff = () => p.evaluate(() => document.querySelector(".nb.desk")?.classList.contains("side-off"));
    for (const v of [0, 1, 2]) { await view(v); await calm(400);
      for (let i = 0; i < 3 && !(await sideOff()); i++) { await p.evaluate(() => document.querySelector(".nb-top-side").click()); await calm(900); }
      shows.push(await p.evaluate(() => new Promise((res) => { const fr = []; const t0 = performance.now();
        const pos = () => [...document.querySelectorAll(".nb.desk > .n-nav, .nb.desk > .n-list")].filter((x) => x.getClientRects().length).map((x) => Math.round(x.getBoundingClientRect().right)).join(",") + "|" + Math.round(document.querySelector(".nb-top .nb-tab")?.getBoundingClientRect().left ?? 0);
        const tick = (now) => { fr.push([now - t0, pos()]); if (now - t0 < 1500) requestAnimationFrame(tick); else {
          const mv = fr.filter((f, i) => i && f[1] !== fr[i - 1][1]); const i0 = fr.indexOf(mv[0]), i1 = fr.indexOf(mv.at(-1));
          let gap = 0, still = 0; for (let i = 1; i < mv.length; i++) gap = Math.max(gap, mv[i][0] - mv[i - 1][0]); for (let i = i0 + 1; i <= i1; i++) if (fr[i][1] === fr[i - 1][1]) still++;
          res({ steps: mv.length, gap: Math.round(gap), still }); } };
        document.querySelector(".nb-top-side").click(); requestAnimationFrame(tick); }))); }
    check("1440: showing the sidebar moves every frame (8+ steps, no gap over 50ms, never standing still) in Tree, Panels and Explorer", shows.every((x) => x.steps >= 8 && x.gap <= 50 && x.still === 0), shows);
    await calm(600); for (let i = 0; i < 3 && (await sideOff()); i++) { await p.evaluate(() => document.querySelector(".nb-top-side").click()); await calm(900); }
    await view(1);
    // (review) after the sidebar has slid in, nothing in the list header, the note bar or the tabs changes any more:
    // they take their final layout before it moves (00597ab: with a wide list, the header went from two lines to one
    // 66ms after the slide, and the tabs refit)
    { const w = await ctx({ viewport: { width: 1440, height: 800 } });
      await w.p.evaluate(() => localStorage.setItem("notes:listw", "400")); await w.p.reload(); await w.p.waitForSelector(".nb"); await calm(1200);
      const after = [];
      for (const v of [0, 1, 2]) {
        await w.p.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await calm(500);
        if ((await w.p.locator(".nb-tab").count()) < 3) for (let i = 0; i < 3; i++) { await w.p.locator(".n-list .n-item").nth(i).click({ modifiers: ["Control"] }).catch(missed()); await calm(250); }
        await w.p.locator(".nb-viewseg:visible [role=radio]").nth(v).click(); await calm(700);
        await w.p.evaluate(() => document.querySelector(".nb-top-side").click()); await calm(900);
        after.push(await w.p.evaluate(() => new Promise((res) => { const fr = []; const t0 = performance.now();
          const sig = (sel) => { const e = document.querySelector(sel); if (!e) return "-"; const q = e.getBoundingClientRect(); return [Math.round(q.width), Math.round(q.height), ...[...e.querySelectorAll("h2, .nb-count, button")].slice(0, 6).map((c) => { const k = c.getBoundingClientRect(); return Math.round(k.left - q.left) + ":" + Math.round(k.top - q.top); })].join(","); };
          const tick = (now) => { fr.push({ pos: [...document.querySelectorAll(".nb.desk > .n-nav, .nb.desk > .n-list")].filter((x) => x.getClientRects().length).map((x) => Math.round(x.getBoundingClientRect().right)).join(","), s: [sig(".n-list .nb-lhead-d, .n-list .n-lhead"), sig(".n-read .n-rbar"), sig(".nb-top .nb-tabs")].join(" / ") });
            if (now - t0 < 1500) requestAnimationFrame(tick); else { const last = fr.map((f, i) => (i && f.pos !== fr[i - 1].pos ? i : -1)).filter((i) => i >= 0).at(-1) ?? 0; let n = 0; for (let i = last + 1; i < fr.length; i++) if (fr[i].s !== fr[i - 1].s) n++; res(n); } };
          document.querySelector(".nb-top-side").click(); requestAnimationFrame(tick); })));
      }
      check("1440 (wide list): nothing in the list header, the note bar or the tabs changes after the sidebar's slide ends (Tree, Panels, Explorer)", after.every((n) => n === 0), after);
      await w.c.close(); }
    // (R, review) the formatting bar stuck over the note's words: by pixels, the bar with a line of the note right under
    // it, then with the note's words hidden; inside the bar nothing may differ (0.1.17's glass and outline let the words
    // through; f114f7a's see-through bar still showed them faintly)
    const barDiff = async () => {
      const where = await p.evaluate(async () => { const pm = document.querySelector(".n-read .ProseMirror"), bar = document.querySelector(".n-read .nb-tools"); if (!pm || !bar) return null;
        let s = pm.parentElement; while (s && !(s.scrollHeight > s.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement; if (!s) return null;
        for (let i = 0; i < 90; i++) { s.scrollTop += 7; await new Promise((r) => requestAnimationFrame(r)); const br = bar.getBoundingClientRect();
          if ([...pm.querySelectorAll("p")].some((e) => { const q = e.getBoundingClientRect(); return q.top > br.top + 6 && q.bottom < br.bottom - 6; })) return { x: br.left + 16, y: br.top + 3, width: br.width - 32, height: br.height - 6 }; }
        return null; });
      if (!where) return null;
      await calm(250);
      const a1 = (await p.screenshot({ clip: where })).toString("base64");
      const hide = await p.addStyleTag({ content: ".n-read .ProseMirror, .n-read .ProseMirror * { color: transparent !important; caret-color: transparent !important; }" }); await calm(250);
      const b1 = (await p.screenshot({ clip: where })).toString("base64");
      await hide.evaluate((el) => el.remove());
      return p.evaluate(async ([a, b]) => { const px = async (d) => { const bin = atob(d), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const im = await createImageBitmap(new Blob([u], { type: "image/png" })); const cv = new OffscreenCanvas(im.width, im.height); const g = cv.getContext("2d"); g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height).data; };
        const A = await px(a), B = await px(b); let m = 0; for (let i = 0; i < A.length; i += 4) m = Math.max(m, Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2])); return m; }, [a1, b1]);
    };
    const bars = [];
    for (const surf of ["glass", "outline", "solid"]) {
      await p.evaluate((surf) => { document.documentElement.dataset.surf = surf; }, surf); await sleep(150);
      await p.locator(".n-list .n-item", { hasText: "Long note" }).first().click(); await calm(700);
      await p.locator(".n-read .ProseMirror").first().click({ position: { x: 20, y: 10 } }).catch(missed()); await calm(400);
      bars.push(await barDiff());
    }
    check("1440: the stuck formatting bar hides the words under it (by pixels) in glass, outline and solid looks", bars.every((d) => d != null && d <= 2), { bars });
    await c.close();
  });

  // ---- (R) a phone going between the list and a note: the top bar never moves, only the page under it (CPU 4x) ----
  await part("top bar stays, slow phone", async () => {
    const { c, p } = await ctx({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const watch = (ms) => p.evaluate((ms) => new Promise((res) => { const out = new Set(); let page = []; const t0 = performance.now();
      const step = () => { for (const e of document.querySelectorAll(".nb > .n-read > .n-rbar, .nb > .n-list > .nb-pullbody > .n-lhead")) { if (!e.getClientRects().length) continue; const r = e.getBoundingClientRect(); out.add(Math.round(r.left) + "," + Math.round(r.top)); }
        const pg = document.querySelector(".nb > .n-read > .nb-page"); if (pg) page.push(Math.round(pg.getBoundingClientRect().left));
        if (performance.now() - t0 < ms) requestAnimationFrame(step); else res({ bars: [...out], pageMoved: page.length ? Math.max(...page) - Math.min(...page) : 0 }); }; requestAnimationFrame(step); }), ms);
    let w = watch(1400); await sleep(30); await p.locator(".n-list .n-item", { hasText: "Long note" }).first().tap(); const open = await w;
    await calm(400);
    w = watch(1400); await sleep(30); await p.locator(".nb-backonly").first().tap(); const close = await w;
    check("390: opening and closing a note, the top bar stays put and only the page moves (CPU 4x)", open.bars.length === 1 && close.bars.length === 1 && open.pageMoved > 100 && close.pageMoved > 100, { open, close });
    await c.close();
  });
  // ---- (R "swiping an open note closed, the top bar still swipes; only the note should") the finger from the edge, as on
  // Android: the one top bar stays put the whole time (the note's fades as the list's comes in, in the same place), only
  // the note's page moves, the list is full width in every frame and after, and nothing of the list shows through the
  // note (0.1.20: the whole pane moved, bar and all; the list sat at half the screen for ~19 frames after; its tiles and
  // + buttons showed through the note) ----
  for (const W of [360, 390]) await part(`swipe a note closed ${W}`, async () => {
    const { c, p } = await ctx({ viewport: { width: W, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "dark" });
    const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const t = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: 500 }] });
    const frames = (ms) => p.evaluate((ms) => new Promise((res) => { const out = []; const t0 = performance.now();
      const step = () => {
        const bars = [...document.querySelectorAll(".nb > .n-read > .n-rbar, .nb > .n-list > .nb-pullbody > .n-lhead")].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden")
          .filter((e) => { let o = 1; for (let x = e; x && x !== document.body; x = x.parentElement) o *= +getComputedStyle(x).opacity; return o > 0.05; }).map((e) => Math.round(e.getBoundingClientRect().left));
        const lh = document.querySelector(".nb > .n-list > .nb-pullbody > .n-lhead"), pg = document.querySelector(".nb > .n-read > .nb-page"), rb = document.querySelector(".nb > .n-read > .n-rbar");
        const op = (e) => { if (getComputedStyle(e).visibility === "hidden") return 0; let o = 1; for (let x = e; x && x !== document.body; x = x.parentElement) o *= +getComputedStyle(x).opacity; return o; };
        const rt = rb?.getClientRects().length && getComputedStyle(rb.closest(".n-read")).visibility !== "hidden" ? rb.querySelector("b, span") ?? rb : null, lt = lh?.getClientRects().length ? lh.querySelector("b, h1, h2, span") ?? lh : null;
        out.push({ bars, lw: lh?.getClientRects().length ? Math.round(lh.getBoundingClientRect().width) : null, page: pg?.getClientRects().length ? Math.round(pg.getBoundingClientRect().left) : null, both: !!rt && !!lt && op(rt) > 0.12 && op(lt) > 0.12 });
        // (each frame, and with late frames every 8ms too: what the page would draw then)
        if (performance.now() - t0 < ms) (window.__raf ? setTimeout(step, 8) : requestAnimationFrame(step)); else res(out); }; requestAnimationFrame(step); }), ms);
    const swipe = async (dist) => { await t("touchStart", 6); for (let k = 1; k <= 12; k++) { await sleep(25); await t("touchMove", 6 + (dist * k) / 12); } await sleep(80); await t("touchEnd", 0); };
    const sum = (f) => { const pages = f.map((x) => x.page).filter((x) => x != null); return { places: [...new Set(f.flatMap((x) => x.bars))], narrow: f.filter((x) => x.lw != null && x.lw < W - 2).length, both: f.filter((x) => x.both).length, moved: pages.length ? Math.max(...pages) - Math.min(...pages) : 0 }; };
    await p.locator(".n-list :is(.n-item, .nb-tile:not(.fold))").first().tap(); await calm(1200);
    let f = frames(1700); await sleep(30); await swipe(W * 0.7); const full = sum(await f); await calm(600);
    const closed = await p.evaluate(() => !document.querySelector(".nb > .n-read")?.getClientRects().length);
    await p.locator(".n-list :is(.n-item, .nb-tile:not(.fold))").first().tap(); await calm(1200);
    f = frames(1200); await sleep(30); await swipe(W * 0.15); const back = sum(await f); await calm(500);
    const stillOpen = await p.evaluate(() => !!document.querySelector(".nb > .n-read")?.getClientRects().length);
    check(`${W}: swiping a note closed (CPU 4x), the top bar stays put and only the note's page moves`, full.places.length === 1 && full.places[0] === 0 && full.moved >= W - 2 && closed, { full, closed });
    check(`${W}: a short swipe springs the note back, the top bar staying put`, back.places.length === 1 && back.places[0] === 0 && stillOpen, { back, stillOpen });
    check(`${W}: the list is full width in every frame of the swipe and after it`, full.narrow === 0, { narrow: full.narrow });
    check(`${W}: the note's title is gone before the list's comes (never two titles at once)`, full.both === 0 && back.both === 0, { full: full.both, back: back.both });
    // (review) a slow phone: eight full swipes at CPU 6x, every frame, none ends with the list at half width or the bar off its place
    { const open = () => p.evaluate(() => !!document.querySelector(".nb > .n-read")?.getClientRects().length);
      if (await open()) { await p.locator(".nb > .n-read .nb-backonly").first().tap({ timeout: 3000 }).catch(missed()); await calm(900); }
      // and late frames, as a busy phone draws them: every frame comes 50ms after it's asked for (timers keep their time)
      await p.evaluate(() => { const raf = window.requestAnimationFrame.bind(window); window.__raf = raf; window.requestAnimationFrame = (cb) => setTimeout(() => raf(cb), 50); });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 }); let bad = 0;
      for (let i = 0; i < 8; i++) { await p.locator(".n-list :is(.n-item, .nb-tile:not(.fold))").first().tap(); await calm(2200);
        f = frames(2600); await sleep(30); await swipe(W * 0.7); const r = sum(await f); if (r.narrow || r.places.length !== 1 || r.places[0] !== 0) bad++;
        if (await p.evaluate(() => !!document.querySelector(".nb > .n-read")?.getClientRects().length)) { await p.locator(".nb > .n-read .nb-backonly").first().tap({ timeout: 3000 }).catch(missed()); await calm(1500); } }
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await p.evaluate(() => { if (window.__raf) window.requestAnimationFrame = window.__raf; });
      check(`${W}: eight full swipes on a slow phone (CPU 6x, late frames) never end with the list at half width`, bad === 0, { bad }); }
    // (review) the moving note looks as it does at rest: with its words and bar hidden, the screen in the note's area 20px
    // and half way into the swipe is the same as at rest (3d11a82: a flat ground, 14-24% of the pixels changed; 0.1.20:
    // the list showed through); the same check catches anything of the list or its + buttons showing through
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const hide = (on) => p.evaluate((on) => { document.getElementById("hide-words")?.remove(); if (on) { const st = document.createElement("style"); st.id = "hide-words"; st.textContent = ".nb > .n-read > :not(.nb-peekground) { visibility: hidden !important; }"; document.head.append(st); } }, on);
    const pix = (a, z) => p.evaluate(async ([a, z]) => { const load = async (b64) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const im = await createImageBitmap(new Blob([u], { type: "image/png" })); const cv = new OffscreenCanvas(im.width, im.height), x = cv.getContext("2d"); x.drawImage(im, 0, 0); return x.getImageData(0, 0, im.width, im.height).data; };
      const A = await load(a), B = await load(z); let off = 0, all = 0; for (let i = 0; i < A.length; i += 4) { all++; if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 30) off++; } return +(off / all * 100).toFixed(2); }, [a, z]);
    if (!(await p.evaluate(() => !!document.querySelector(".nb > .n-read")?.getClientRects().length))) { await p.locator(".n-list :is(.n-item, .nb-tile:not(.fold))").first().tap(); await calm(1500); }
    const top = await p.evaluate(() => Math.round(document.querySelector(".nb > .n-read > .n-rbar").getBoundingClientRect().bottom));
    const surf = {};
    for (const [name, d] of [["20px", 34], ["half", W * 0.5]]) {
      await t("touchStart", 6); for (let k = 1; k <= 8; k++) { await sleep(25); await t("touchMove", 6 + (d * k) / 8); } await calm(350);
      const edge = await p.evaluate(() => Math.round(document.querySelector(".nb > .n-read > .nb-page").getBoundingClientRect().left));
      const box = { x: edge + 12, y: top + 6, width: W - 18 - edge, height: 844 - 12 - top };
      await hide(true); await sleep(150); const mid = (await p.screenshot({ clip: box })).toString("base64");
      await t("touchEnd", 0); await hide(false); await calm(900);
      if (!(await p.evaluate(() => !!document.querySelector(".nb > .n-read")?.getClientRects().length))) { await p.locator(".n-list :is(.n-item, .nb-tile:not(.fold))").first().tap(); await calm(1500); }
      await hide(true); await sleep(200); const rest = (await p.screenshot({ clip: box })).toString("base64"); await hide(false);
      surf[name] = await pix(rest, mid);
    }
    check(`${W}: the note looks as it does at rest while the finger moves it (its ground, 20px and half way)`, surf["20px"] <= 0.5 && surf.half <= 0.5, surf);
    await c.close();
  });

  // ---- (R) More > Save as, a submenu inside a submenu: it opens, on a phone and a computer, and nothing breaks ----
  for (const phone of [true, false]) await part(`Save as submenu ${phone}`, async () => {
    const { c, p } = await ctx(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 860 } });
    const t = (l) => (phone ? l.tap() : l.click());
    const before = errs.length;
    await t(p.locator(".n-list .n-item", { hasText: "Outline test" }).first()); await calm(1200);
    await t(p.locator('[aria-label="More for this note"]:visible').first()); await calm(600);
    for (const step of [/^More for this note$/, /^More$/]) { const l = p.locator(".ctx button:visible", { hasText: step }); if (await l.count()) { await t(l.first()); await calm(600); } }
    await t(p.locator(".ctx button:visible", { hasText: /^Save as$/ }).first()); await calm(700);
    const items = await p.evaluate(() => [...document.querySelectorAll(".ctx button")].filter((x) => x.getClientRects().length).map((x) => x.textContent.trim()));
    const crash = await p.locator(".crash").count();
    check(`${phone ? 390 : 1440}: More > Save as opens its choices (Word, Markdown, PDF) and nothing breaks`, items.some((x) => /^Word/.test(x)) && !crash && errs.length === before, { items: items.slice(0, 12), crash, errs: errs.slice(before) });
    errs.length = before;
    await c.close();
  });

  // ---- (R) folder tiles: a tile beside a taller one (a two-line name) keeps its name and count together ----
  for (const phone of [true, false]) await part(`folder tiles ${phone}`, async () => {
    const { c, p } = await ctx(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 860 } });
    if (phone) { await p.locator('.n-lhead [aria-label^="View, sort"]').tap(); await calm(400); await p.locator(".ctx button", { hasText: /^Tiles$/ }).first().tap(); await calm(900); }
    else { await p.locator(".nb-viewseg:visible [role=radio]").nth(2).click(); await calm(1000); }
    const gaps = await p.evaluate(() => [...document.querySelectorAll(".nb-tile.fold")].filter((t) => t.getClientRects().length).map((t) => { const n = t.querySelector(".nb-tile-n"), m = n?.nextElementSibling; return n && m ? Math.round(m.getBoundingClientRect().top - n.getBoundingClientRect().bottom) : null; }).filter((x) => x != null));
    check(`${phone ? 390 : 1440}: every folder tile has the same gap between its name and its count`, gaps.length >= 3 && Math.max(...gaps) - Math.min(...gaps) <= 1, { gaps });
    await c.close();
  });

  // ---- (R) a dialog's picker (a folder's Move to…): wholly in view and nothing over it; a phone: a bottom sheet ----
  for (const phone of [true, false]) await part(`picker in a dialog ${phone}`, async () => {
    const { c, p } = await ctx(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 860 } });
    if (phone) {
      await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap(); await calm(800);
      const r = await p.locator(".n-nav .n-src.nb-fold", { hasText: "Travel" }).first().boundingBox(); const cdp = await c.newCDPSession(p);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: r.x + 60, y: r.y + r.height / 2 }] }); await sleep(750); /* (on purpose: a long press, held this long) */ await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await calm(600);
      await p.locator(".ctx button", { hasText: /^Move to/ }).first().tap(); await calm(800);
      await p.locator(".ask-catch .pf, .ask .pf").first().tap(); await calm(900);
    } else {
      await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await calm(400);
      await p.locator(".n-nav .n-src.nb-fold", { hasText: "Travel" }).first().hover(); await calm(250);
      await p.locator('.n-nav [aria-label="More for Travel"]').first().click(); await calm(500);
      await p.locator(".ctx button", { hasText: /^Move to/ }).first().click(); await calm(800);
      await p.locator(".ask-catch .pf, .ask .pf").first().click(); await calm(700);
    }
    const r = await p.evaluate(() => { const f = document.querySelector(".fp"); if (!f) return { open: false }; const q = f.getBoundingClientRect();
      const rows = [...f.querySelectorAll(".fp-opt")].filter((o) => { const b = o.getBoundingClientRect(); return b.bottom > q.top && b.top < q.bottom; });
      const covered = rows.filter((o) => { const b = o.getBoundingClientRect(); const y = Math.min(Math.max(b.top + b.height / 2, q.top + 2), q.bottom - 2); return !f.contains(document.elementFromPoint(b.left + b.width / 2, y)); }).length;
      return { open: true, sheet: f.classList.contains("fp-sheet"), inView: q.top >= 0 && q.left >= 0 && q.bottom <= innerHeight + 0.5 && q.right <= innerWidth + 0.5, rows: rows.length, covered }; });
    check(`${phone ? 390 : 1440}: a dialog's picker is wholly in view with nothing over it${phone ? ", as a bottom sheet" : ""}`, r.open && r.inView && r.rows > 2 && !r.covered && (!phone || r.sheet), r);
    await c.close();
  });

  // ---- 0.1.22 (R "why did you choose to make the top bar fade out?"): opening a note, Back and the swipe to close, every
  // frame (CPU 4x, and 6x with late frames): the top bar shown is solid, it and every button in it at full opacity, one
  // bar at a time and never none (0.1.21: the bars crossfaded, ~100 to 420 faded frames in three of each) ----
  for (const W of [360, 390]) for (const [rate, late] of [[4, false], [6, true]]) await part(`top bar, every frame ${W} ${rate}`, async () => {
    const { c, p } = await ctx({ viewport: { width: W, height: 844 }, isMobile: true, hasTouch: true });
    const cdp = await c.newCDPSession(p);
    if (late) await p.evaluate(() => { const r = window.requestAnimationFrame.bind(window); let n = 0; window.requestAnimationFrame = (cb) => (++n % 3 === 0 ? setTimeout(() => r(cb), 50) : r(cb)); });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    const t = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: 500 }] });
    const watch = () => p.evaluate(() => new Promise((res) => { const out = [], t0 = performance.now();
      const op = (e) => { let o = 1; for (let x = e; x && x !== document.documentElement; x = x.parentElement) o *= +getComputedStyle(x).opacity; return o; };
      const bar = (e) => { if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); if (r.right <= 2 || r.left >= innerWidth - 2 || r.bottom <= 0) return null;
        const bs = [...e.querySelectorAll("button")].filter((x) => x.getClientRects().length && getComputedStyle(x).visibility !== "hidden"); return bs.length ? Math.min(op(e), ...bs.map(op)) : null; };
      const step = () => { out.push([bar(document.querySelector(".nb > .n-read > .n-rbar")), bar(document.querySelector(".nb > .n-list > .nb-pullbody > .n-lhead"))]);
        if (performance.now() - t0 < 1700) setTimeout(step, 8); else res(out); }; step(); }));
    const tally = { fade: 0, two: 0, none: 0 };
    const judge = (f) => { for (const [a, l] of f) { if ((a != null && a < 0.98) || (l != null && l < 0.98)) tally.fade++; if (a != null && l != null && a > 0.05 && l > 0.05) tally.two++; if ((a ?? 0) < 0.05 && (l ?? 0) < 0.05) tally.none++; } };
    const item = () => p.locator(".n-list :is(.n-item, .nb-tile:not(.fold))").first();
    for (let i = 0; i < 2; i++) {
      let f = watch(); await sleep(20); await item().tap(); judge(await f); await calm(500);
      f = watch(); await sleep(20); await p.locator(".n-rbar .nb-backonly").first().tap(); judge(await f); await calm(500);
      await item().tap(); await sleep(1200 * rate / 2);
      f = watch(); await sleep(30); await t("touchStart", 6); for (let k = 1; k <= 12; k++) { await sleep(20); await t("touchMove", 6 + (W * 0.7 * k) / 12); } await sleep(40); await t("touchEnd", 0);
      judge(await f); await calm(700);
      if (await p.evaluate(() => !!document.querySelector(".nb > .n-read")?.getClientRects().length)) { await p.locator(".n-rbar .nb-backonly").first().tap().catch(missed()); await calm(900); }
    }
    check(`${W}: CPU ${rate}x${late ? ", late frames" : ""}: opening a note, Back and the swipe to close, the top bar is solid in every frame, one at a time`, !tally.fade && !tally.two && !tally.none, tally);
    await c.close();
  });

  // ---- 0.1.22 (R "the open notes button should always show in the top bar"): every list page and in a note, in the same
  // place and size; with none open it still shows, and says so (0.1.21: only in a note) ----
  for (const W of [360, 390]) await part(`Open notes button ${W}`, async () => {
    const { c, p } = await ctx({ viewport: { width: W, height: 844 }, isMobile: true, hasTouch: true });
    const at = () => p.evaluate(() => [...document.querySelectorAll(".nb .nb-recent")].filter((e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return r.width > 0 && s.visibility !== "hidden" && r.top >= 0 && r.top < 120 && r.left < innerWidth && r.right > 0; })
      .map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}x${Math.round(r.height)}`; }));
    const seen = {};
    seen.all = await at();
    await p.locator(".nb-recent:visible").first().tap({ timeout: 2000 }).catch(missed()); await calm(800);
    const empty = await p.evaluate(() => document.querySelector(".on-notes .on-empty")?.textContent.replace(/\s+/g, " ").trim() ?? null);
    await p.keyboard.press("Escape"); await calm(700);
    await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap(); await calm(800);
    await p.locator(".n-nav .n-src.nb-fold").first().tap(); await calm(900); seen.folder = await at();
    await p.locator(".nb-listmore[aria-label^='Search notes']").first().tap(); await calm(600); await p.keyboard.type("a"); await calm(700); seen.search = await at();
    await p.locator(".nb-listmore[aria-label^='Search notes']").first().tap(); await calm(600);
    await p.locator(".n-list :is(.n-item, .nb-tile:not(.fold))").first().tap(); await calm(1200); seen.note = await at();
    const places = new Set(Object.values(seen).map((v) => v.join("|")));
    check(`${W}: the open-notes button is in the top bar on every list page and in a note, in one place and size`, Object.values(seen).every((v) => v.length === 1) && places.size === 1, seen);
    check(`${W}: with no notes open, the open-notes button still shows and its list says so`, seen.all.length === 1 && /No open notes/.test(empty ?? ""), { empty });
    await c.close();
  });

  // ---- 0.1.22 (R "during transition it has a different background colour"): a Settings page sliding in or out on a phone
  // is solid, in the sheet's own colour, in every frame (0.1.21: the menus' see-through material over a see-through sheet) ----
  for (const mode of ["light", "dark"]) await part(`Settings page sliding ${mode}`, async () => {
    const { c, p } = await ctx({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: mode });
    await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap(); await calm(800);
    await p.locator(".n-nav button", { hasText: "Settings" }).first().tap(); await calm(1100);
    const bad = [];
    for (const row of ["Notes", "Security", "Appearance", "Account", "Backup", "About"]) for (const back of [false, true]) {
      const f = p.evaluate((sel) => new Promise((res) => { const seen = new Set(), t0 = performance.now(), sheet = getComputedStyle(document.querySelector(".set.set-wide")).backgroundColor;
        const step = () => { const e = document.querySelector(".set " + sel); if (e) { const s = getComputedStyle(e); seen.add(s.backgroundColor + (s.opacity === "1" ? "" : " at " + s.opacity)); }
          if (performance.now() - t0 < 800) setTimeout(step, 8); else res({ sheet, seen: [...seen] }); }; step(); }), back ? ".set-pop-leave-active" : ".set-push-enter-active");
      await sleep(20); if (back) await p.locator(".set-back").first().tap(); else await p.locator(".set-row", { hasText: row }).first().tap();
      const r = await f; if (!r.seen.length || r.seen.some((x) => x !== r.sheet) || /\/ 0\.|rgba/.test(r.sheet)) bad.push(`${back ? "back from" : "open"} ${row}: ${r.seen.join(", ")} on ${r.sheet}`);
      await calm(700);
    }
    check(`390 ${mode}: every Settings page slides in and out solid, in the sheet's own colour`, !bad.length, bad);
    await c.close();
  });

  // ---- 0.1.22 (R "only the icon should spin"): pull down to refresh on a list and in a note, every frame: the disc and its
  // shadow never turn, the icon inside does (0.1.21: the disc turned in every frame) ----
  for (const rate of [1, 4]) await part(`pull to refresh ${rate}`, async () => {
    const { c, p } = await ctx({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const cdp = await c.newCDPSession(p); if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    const t = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 195, y }] });
    const res = {};
    for (const where of ["list", "note"]) {
      if (where === "note") { await p.locator(".n-list :is(.n-item, .nb-tile:not(.fold))").first().tap(); await calm(1200); }
      const f = p.evaluate((sel) => new Promise((res) => { const out = [], t0 = performance.now();
        const ang = (s) => { const m = s.transform && s.transform !== "none" ? new DOMMatrix(s.transform) : null; return (m ? Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI) : 0) + (s.rotate && s.rotate !== "none" ? parseFloat(s.rotate) : 0); };
        const step = () => { const d = document.querySelector(sel); if (d && +getComputedStyle(d).opacity > 0.05) out.push([ang(getComputedStyle(d)) % 360, ang(getComputedStyle(d.querySelector(".icon")))]);
          if (performance.now() - t0 < 2400) setTimeout(step, 8); else res(out); }; step(); }), where === "list" ? ".nb .nb-pull:not(.nb-pull-note)" : ".nb .nb-pull-note");
      await sleep(40); await t("touchStart", 160); for (let k = 1; k <= 24; k++) { await sleep(18); await t("touchMove", 160 + k * 7); } await sleep(60); await t("touchEnd", 0);
      const fr = await f; res[where] = { frames: fr.length, discTurned: fr.filter((x) => x[0] !== 0).length, iconAngles: new Set(fr.map((x) => x[1])).size };
      await calm(2600);
    }
    check(`390 CPU ${rate}x: pulling to refresh, only the icon turns (the disc and its shadow stay still), on a list and in a note`,
      res.list.frames > 0 && res.note.frames > 0 && !res.list.discTurned && !res.note.discTurned && res.list.iconAngles > 1 && res.note.iconAngles > 1, res);
    await c.close();
  });

  // ---- 0.1.22 (review) a phone: Open notes lists every open note on a list page, the one you just left too, after Back
  // and after a swipe to close; the count on the button matches the list everywhere (6e0dc74: the note just left was
  // missing, the button said nothing and the list "No open notes") ----
  for (const W of [360, 390]) await part(`Open notes lists ${W}`, async () => {
    const { c, p } = await ctx({ viewport: { width: W, height: 844 }, isMobile: true, hasTouch: true });
    const cdp = await c.newCDPSession(p);
    const t = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: 500 }] });
    const items = () => p.locator(".n-list :is(.n-item, .nb-tile:not(.fold))");
    const look = async () => { const badge = await p.evaluate(() => { const b = [...document.querySelectorAll(".nb .nb-recent")].find((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().top < 120);
        return b ? (b.querySelector(".nb-recent-n")?.textContent.trim() ?? "0") : null; });
      await p.locator(".nb-recent:visible").first().tap({ timeout: 2000 }).catch(missed()); await calm(800);
      const rows = await p.locator(".on-notes .on-row").count(); await p.keyboard.press("Escape"); await calm(700); return { badge, rows }; };
    const seen = {};
    await items().nth(0).tap(); await calm(1200);
    await p.locator(".n-rbar .nb-backonly").first().tap(); await calm(1000); seen.afterBack = await look();
    await items().nth(1).tap(); await calm(1200); seen.inSecond = await look();
    await t("touchStart", 6); for (let k = 1; k <= 12; k++) { await sleep(20); await t("touchMove", 6 + (W * 0.7 * k) / 12); } await sleep(40); await t("touchEnd", 0); await calm(1200);
    seen.afterSwipe = await look();
    check(`${W}: Open notes lists the note you just left (after Back and after a swipe), and the button's count matches`,
      seen.afterBack.badge === "1" && seen.afterBack.rows === 1 && seen.inSecond.badge === "2" && seen.inSecond.rows === 2 && seen.afterSwipe.badge === "2" && seen.afterSwipe.rows === 2, seen);
    await c.close();
  });

  // ---- 0.1.23 (R "spelling popup is always open after opening it. It should close when clicking outside the popup, same as
  // every popup"): on a phone, rich and Markdown notes, the corrections close on a tap outside, Back, a finger scrolling,
  // typing, the sidebar, another menu, and leaving the note; they stay when the keyboard comes up (0.1.22: Back left
  // them over the list) ----
  await part("spelling popup closes", async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const tiny = (r) => r.fulfill({ status: 200, contentType: "text/plain",
      body: /index\.aff/.test(r.request().url()) ? "SET UTF-8\nTRY esianrtolcdugmphbyfvkwzxjq\n" : "6\nhello\nsample\ntext\nwords\nline\nnote\n" });
    await c.route("**/api/dictionary?**", tiny); await c.route("https://cdn.jsdelivr.net/npm/**", tiny);
    const p = await c.newPage(); p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => errs.push(`spelling close: ${e.message}`));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb");
    await p.evaluate(() => localStorage.setItem("notes:spelling", JSON.stringify({ on: true, langs: ["en-US"], words: [] })));
    await p.reload(); await p.waitForSelector(".nb"); await calm(1200);
    const cdp = await c.newCDPSession(p);
    const open = () => p.locator(".ctx", { hasText: "to your words" }).isVisible().catch(() => false);
    const res = {};
    for (const kind of ["rich", "Markdown"]) {
      const title = kind === "rich" ? "Long note" : "Shopping list";
      const toNote = async () => { if (await p.locator(".nb > .n-read").isVisible().catch(() => false) && (await p.locator(".nb > .n-read .nb-title").inputValue().catch(() => "")) === title) return; await p.locator(".n-list .n-item", { hasText: title }).first().tap({ timeout: 3000 }).catch(missed()); await calm(900); };
      await toNote();
      if (kind === "rich") { await p.locator(".n-read .nb-body p").first().tap({ timeout: 3000 }).catch(missed()); await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.type("helo sample", { delay: 15 }); }
      else { await p.locator(".n-read .nb-plain .cm-content").tap({ timeout: 3000 }).catch(missed()); await p.keyboard.press("Control+End"); await p.keyboard.type("\nhelo sample\n", { delay: 15 }); }
      await p.locator(kind === "rich" ? ".nb-body" : ".n-read .nb-plain .cm-content").evaluate((e) => e.blur()); await calm(1800);
      const word = kind === "rich" ? p.locator(".nb-body .nb-miss", { hasText: "helo" }).first() : p.locator(".nb-plain mark.nb-miss", { hasText: "helo" }).first();
      // (BP-18) waits for the marked word and then for the corrections to show, not for a time. A word just typed in isn't
      // marked while the caret is in it (lib/spellMarks.js): after the typing step the caret moves on (rich) or the note is
      // left (Markdown), as a person does, where the fixed waits used to tap the old mark just before it went
      const pop = async () => { await toNote();
        if (!(await word.count())) { if (kind === "rich") { await p.keyboard.press("ArrowDown"); await calm(600); } else { await p.locator(".n-read .nb-plain .cm-content").evaluate((e) => e.blur()); await calm(1800); } }
        for (let t = 0; t < 3; t++) {
          await word.waitFor({ state: "visible", timeout: 4000 }).then(() => word.scrollIntoViewIfNeeded(), () => null); await calm(300);
          const bb = await word.boundingBox().catch(() => null); if (!bb) continue;
          await word.tap().catch(missed()); // (a Markdown note's red lines are on its own letters now, as a rich note's)
          // (audit C-22) a phone's corrections come in the bottom sheet
          if (await p.locator(".ctx", { hasText: "to your words" }).waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) { await calm(300); return open(); }
        }
        return false; };
      const r = {};
      if (await pop()) { await p.touchscreen.tap(195, 150); await calm(500); r["tap outside"] = !(await open()); } else r["tap outside"] = "didn't open";
      if (await pop()) { await p.evaluate(() => window.notesBack?.()); await calm(700); r["Back"] = !(await open()); r["Back closes the popup first, the note stays"] = await p.locator(".nb > .n-read").isVisible().catch(() => false); } else r["Back"] = "didn't open";
      if (await pop()) { await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 300 }] }); for (let k = 1; k <= 5; k++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 200, y: 300 - k * 30 }] }); await calm(16); } await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await calm(500); r["a finger scrolling"] = !(await open()); } else r["a finger scrolling"] = "didn't open";
      if (await pop()) { await p.keyboard.type("x"); await calm(400); r["typing"] = !(await open()); await p.keyboard.press("Backspace"); } else r["typing"] = "didn't open";
      if (await pop()) { await p.setViewportSize({ width: 390, height: 470 }); await calm(800); r["stays when the keyboard comes up"] = await open(); await p.setViewportSize({ width: 390, height: 844 }); await calm(500); await p.touchscreen.tap(195, 150); await calm(500); } else r["stays when the keyboard comes up"] = "didn't open";
      if (await pop()) { await p.evaluate(() => window.notesBack?.()); await calm(500); await p.evaluate(() => window.notesBack?.()); await calm(900); r["leaving the note"] = !(await open()); } else r["leaving the note"] = "didn't open";
      res[kind] = r;
      for (let g = 0; g < 3 && (await p.locator(".nb > .n-read").isVisible().catch(() => false)); g++) { await p.evaluate(() => window.notesBack?.()); await calm(1200); }
    }
    const bad = Object.fromEntries(Object.entries(res).map(([k, r]) => [k, Object.fromEntries(Object.entries(r).filter(([, v]) => v !== true))]).filter(([, r]) => Object.keys(r).length));
    check("390: the spelling corrections close on a tap outside, Back, scrolling, typing and leaving the note, and stay when the keyboard comes up (rich and Markdown)", !Object.keys(bad).length, bad);
    await c.close();
  });

  // (0.1.23, layout audit L-1) a phone going back from a note: the list under it is simply there, full width and solid;
  // no row fades out and in again after it shows (0.1.22: every row, every time). Back button and a swipe, CPU 4x
  await part("back from a note, the list", async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const p = await c.newPage(); p.on("pageerror", (e) => errs.push("back blink: " + e.message));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1200);
    const cdp = await c.newCDPSession(p); const res = {};
    for (const how of ["Back", "swipe"]) {
      await p.locator(".n-list .n-item").nth(1).tap(); await calm(1200);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      const rec = p.evaluate(() => new Promise((res) => { const fr = [], t0 = performance.now();
        const eff = (e) => { let o = 1; for (let x = e; x && !x.classList?.contains("nb"); x = x.parentElement) o *= +getComputedStyle(x).opacity; return o; };
        const lx = (e) => Math.round(e.getBoundingClientRect().left);
        const step = () => { const items = [...document.querySelectorAll(".nb > .n-list .n-item")].filter((e) => e.getClientRects().length).slice(0, 8); fr.push(items.map((e) => [eff(e), lx(e)]));
          if (performance.now() - t0 < 2000) requestAnimationFrame(step); else res(fr); };
        requestAnimationFrame(step); }));
      if (how === "Back") await p.locator('.n-rbar [aria-label="Back"]:visible, .n-rbar .nb-backonly:visible').first().tap();
      else { await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 4, y: 400 }] }); for (let x = 4; x <= 330; x += 18) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: 400 }] }); await sleep(16); } await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
      const fr = await rec; await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await calm(800);
      // every frame the list shows in: each row fully there and in its own place (no fade, no slide)
      const shown = fr.filter((f) => f.length), end = shown.at(-1) ?? [];
      const bad = shown.filter((f) => f.some(([o, x], i) => o < 0.99 || Math.abs(x - (end[i]?.[1] ?? x)) > 1)).length;
      if (bad || !shown.length) res[how] = { frames: shown.length, "rows faded or moved in": bad };
    }
    check("390, CPU 4x: going back from a note (Back and a swipe), the list under it is there, solid and still, in every frame (no fade in, out and in again)", !Object.keys(res).length, res);
    await c.close();
  });

  // (R 0.1.23) a phone's top bar: the buttons the list's bar and the note's bar both have are in the same place, and the
  // bar changes when the note starts to move, not when it stops
  await part("top bar buttons in place", async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const p = await c.newPage(); p.on("pageerror", (e) => errs.push("bar: " + e.message));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1200);
    const where = () => p.evaluate(() => { const bar = [...document.querySelectorAll(".nb > .n-read > .n-rbar, .nb > .n-list > .nb-pullbody > .n-lhead")].find((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden");
      if (!bar) return null; const r = (s) => { const e = bar.querySelector(s); if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
      const b = bar.getBoundingClientRect(); return { which: bar.classList.contains("n-rbar") ? "note" : "list", h: Math.round(b.height), folders: r(".nb-side-btn"), open: r(".nb-recent"), more: (() => { const bs = [...bar.querySelectorAll("button")].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden"); const e = bs.at(-1); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; })() }; });
    const list = await where(); await p.locator(".n-list .n-item").nth(1).tap(); await calm(1200); const read = await where();
    const same = list && read && ["h", "folders", "open", "more"].every((k) => JSON.stringify(list[k]) === JSON.stringify(read[k]));
    // the bar's change: within the first frames after the tap on Back
    const rec = p.evaluate(() => new Promise((res) => { const fr = [], t0 = performance.now();
      const step = () => { const rb = document.querySelector(".nb > .n-read > .n-rbar"), pg = document.querySelector(".nb > .n-read > .nb-page");
        fr.push([!rb || !rb.getClientRects().length || getComputedStyle(rb).visibility === "hidden" ? "list" : "note", pg && pg.getClientRects().length ? Math.round(pg.getBoundingClientRect().left) : null]);
        if (performance.now() - t0 < 900) requestAnimationFrame(step); else res(fr); };
      requestAnimationFrame(step); }));
    await p.locator('.n-rbar [aria-label="Back"]:visible, .n-rbar .nb-backonly:visible').first().tap();
    const fr = await rec, at = fr.findIndex((f) => f[0] === "list"), x0 = fr[0]?.[1], moved = fr.findIndex((f) => f[1] !== x0);
    check("390: the list's top bar and a note's have the shared buttons in the same place, and the bar changes as the note starts to go back (within a frame of it)", same && at >= 0 && moved >= 0 && at <= moved + 1, { list, read, "bar changed at frame": at, "note began to move at frame": moved });
    await c.close();
  });

  // (R 0.1.23 "same as every popup") the "/" list in a note: Back and a tap outside close it, not the note under it
  await part("\"/\" list closes by itself", async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const p = await c.newPage(); p.on("pageerror", (e) => errs.push("slash: " + e.message));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1200);
    const res = {};
    for (const how of ["Back", "a tap outside"]) {
      await p.locator(".n-list .n-item", { hasText: "Long note" }).first().tap(); await calm(1000);
      await p.locator(".n-read .ProseMirror p").first().tap(); await calm(400); await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.type("/"); await calm(600);
      const opened = await p.locator(".nb-slash:visible").count();
      if (how === "Back") await p.evaluate(() => window.notesBack?.()); else await p.touchscreen.tap(20, 90);
      await calm(600);
      const r = { opened: !!opened, closed: !(await p.locator(".nb-slash:visible").count()), "note still open": await p.locator(".nb > .n-read").isVisible() };
      if (!r.opened || !r.closed || !r["note still open"]) res[how] = r;
      await p.keyboard.press("Backspace"); await p.keyboard.press("Backspace");
      for (let g = 0; g < 3 && (await p.locator(".nb > .n-read").isVisible().catch(() => false)); g++) { await p.evaluate(() => window.notesBack?.()); await calm(1000); }
    }
    check("390: the \"/\" list in a note closes on Back and on a tap outside, and the note stays open", !Object.keys(res).length, res);
    await c.close();
  });

  // (audit L-2 / E-2) a Hebrew list, checklist and table read right to left: bullets, boxes and the first column on the right
  await part("right-to-left lists", async () => {
    const id = uid(), body = `<ul><li><p>البند الأول</p></li></ul><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>مهمة</p></li></ul><table><tbody><tr><th><p>عمود</p></th><th><p>ثانية</p></th></tr></tbody></table><p>صف</p><p></p>`;
    await fetch(URL + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id, title: "اتجاه", body, type: "rich", folder: null, pinned: false, at: Date.now(), created: Date.now() }, base: 0 }) });
    const res = {};
    for (const [w, phone] of [[390, true], [1440, false]]) {
      const c = await b.newContext(phone ? { viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: w, height: 900 } });
      const p = await c.newPage(); p.on("pageerror", (e) => errs.push("rtl: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1000);
      const row = p.locator(".n-list .n-item", { hasText: "اتجاه" }).first(); if (phone) await row.tap(); else await row.click(); await calm(1300);
      const bad = await p.evaluate(() => { const ed = document.querySelector(".n-read .ProseMirror"); if (!ed) return ["no note"]; const er = ed.getBoundingClientRect(), mid = er.left + er.width / 2, out = [];
        for (const li of ed.querySelectorAll("li")) if (getComputedStyle(li).direction !== "rtl") out.push("a list item is left to right");
        const box = ed.querySelector("li > label input"); if (box && box.getBoundingClientRect().left < mid) out.push("the box is on the left");
        const th = ed.querySelector("th"); if (th && th.getBoundingClientRect().left + th.getBoundingClientRect().width / 2 < mid) out.push("the first column is on the left");
        const last = [...ed.querySelectorAll(":scope > p")].at(-1); if (last && !last.textContent && getComputedStyle(last).direction !== "rtl") out.push("the empty last line is left to right");
        return out; });
      if (bad.length) res[w] = bad;
      await c.close();
    }
    check("a Hebrew list, checklist, table and empty last line read right to left (phone 390, computer 1440)", !Object.keys(res).length, res);
  });

  // (audit F-1) a new note: what's typed right after Enter in the title goes into the note, not the title
  await part("Enter in the title", async () => {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage(); p.on("pageerror", (e) => errs.push("title enter: " + e.message));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await calm(1000);
    const t = "Enter test " + Date.now() % 10000;
    await p.locator(".nb-top .nb-newbtn").first().click(); await calm(400);
    await p.keyboard.type(t); await p.keyboard.press("Enter"); await p.keyboard.type("Body words"); await calm(2500);
    const got = await p.evaluate(() => ({ title: document.querySelector(".n-read .nb-title")?.value, body: document.querySelector(".n-read .ProseMirror")?.textContent }));
    check("computer: letters typed right after Enter in a new note's title go into the note", got.title === t && got.body?.startsWith("Body words"), got);
    await c.close();
  });

  // (audit N-8, A-1, A-2) a dialog keeps the keyboard inside it and gives the focus back to its button when it closes
  await part("dialog keeps the keyboard", async () => {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await calm(1000);
    const btn = p.locator("button[aria-label^='Settings']:visible").first(); await btn.focus(); await p.keyboard.press("Enter"); await calm(900);
    let out = 0; for (let i = 0; i < 30; i++) { await p.keyboard.press("Tab"); if (!(await p.evaluate(() => !!document.activeElement?.closest(".set")))) out++; }
    await p.keyboard.press("Escape"); await calm(700);
    const back = await p.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);
    check("computer: Tab stays inside Settings, and Esc gives the focus back to the Settings button", out === 0 && /^Settings/.test(back ?? ""), { "Tabs that left it": out, "focus after Esc": back });
    await c.close();
  });

  // (audit L-15, P-H4) deleting a note: the rows below close the gap in even steps, starting at once; a search's first key
  // doesn't stall the list
  await part("deleting a note, rows close", async () => {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
    for (let i = (await p.locator(".n-items > li").count()); i < 8; i++) { await p.locator(".nb-newbtn button", { hasText: "New note" }).first().click(); await calm(700); await p.locator(".nb-title").fill(`Gap row ${i}`); await calm(400); }
    // measured as speed (px per 60 Hz frame, from each frame's own time), so a busy computer that drops frames doesn't
    // read as a jump; a try with a stall over 150ms (the computer, not Notes) is taken again, up to three times
    let res = null;
    for (let tr = 0; tr < 3; tr++) {
      const target = p.locator(".n-items > li", { has: p.locator(".n-item") }).nth(4);
      await target.evaluate((e) => (e.dataset.gapTarget = "1")); await target.click({ button: "right" }); await calm(700);
      await p.evaluate(() => { const all = [...document.querySelector(".n-items").children], at = all.findIndex((e) => e.dataset.gapTarget); const rows = all.slice(at + 1, at + 4); window.__f = []; const t0 = performance.now();
        const tick = (ts) => { window.__f.push([rows[0].getBoundingClientRect().top, ts]); if (performance.now() - t0 < 1200) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }); // (review) each frame timed by its own frame clock, not when the page got round to reading it
      await p.getByRole("menuitem", { name: /^(Delete|Unlink) note/ }).click(); await calm(1500);
      const f = await p.evaluate(() => window.__f);
      const first = f.findIndex((x) => Math.abs(x[0] - f[0][0]) > 0.5), lastMove = f.findLastIndex((x, i) => i && Math.abs(x[0] - f[i - 1][0]) > 0.5);
      let speed = 0, stall = 0, moving = 0;
      for (let i = Math.max(first, 1); first > 0 && i <= lastMove; i++) { const dt = f[i][1] - f[i - 1][1], st = Math.abs(f[i][0] - f[i - 1][0]); if (st > 0.5) moving++; stall = Math.max(stall, dt); speed = Math.max(speed, (st * 16.7) / Math.max(dt, 16.7)); }
      const startMs = first > 0 ? f[first][1] - f[0][1] : null;
      res = { travel: Math.round(Math.abs(f[0][0] - f.at(-1)[0])), "biggest step per 60Hz frame": Math.round(speed), "frames moving": moving, "starts after ms": startMs && Math.round(startMs), "longest frame ms": Math.round(stall), try: tr + 1 };
      if (stall < 150) break;
      await p.keyboard.press("Escape").catch(missed()); await calm(600);
    }
    check("1440: deleting a note, the rows below close the gap in even steps (no one-frame jump) and start at once", res.travel > 40 && res["biggest step per 60Hz frame"] <= 24 && res["frames moving"] >= 3 && res["starts after ms"] != null && res["starts after ms"] < 400, res);
    await c.close();
  });

  // (audit L-5) a phone's search: the field never shows over a row as it opens, and the first letter typed doesn't make
  // the rows jump (the places to search come in with the field), on a slow phone too
  await part("a phone's search", async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1500);
    const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const watch = () => p.evaluate(() => new Promise((res) => { const out = [], t0 = performance.now();
      const tick = () => { const f = document.querySelector(".nb > .n-list .n-search"), row = document.querySelector(".nb > .n-list .n-items > li"), fr = f?.getBoundingClientRect(), rr = row?.getBoundingClientRect();
        let o = 1; for (let e = f; e && e !== document.body; e = e.parentElement) o *= +getComputedStyle(e).opacity;
        out.push({ ft: fr ? Math.round(fr.bottom) : null, fo: f ? o : 0, rt: rr ? Math.round(rr.top) : null });
        if (performance.now() - t0 < 1200) requestAnimationFrame(tick); else res(out); }; requestAnimationFrame(tick); }));
    const w1 = watch(); await sleep(20); await p.locator("[aria-label^='Search notes']").first().tap(); const f1 = await w1; await calm(300);
    const w2 = watch(); await sleep(20); await p.keyboard.type("e"); const f2 = await w2;
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const step = (f) => { let m = 0; for (let i = 1; i < f.length; i++) if (f[i].rt != null && f[i - 1].rt != null) m = Math.max(m, Math.abs(f[i].rt - f[i - 1].rt)); return m; };
    const over = f1.filter((x) => x.fo > 0.05 && x.ft != null && x.rt != null && x.ft > x.rt + 2).length;
    check("390, 4x slower: opening the search never shows the field over a row, and the first letter doesn't make the rows jump", !over && step(f2) <= 12, { "frames with the field over a row": over, "rows' biggest step on the first letter": step(f2) });
    await c.close();
  });

  // (audit L-6) a phone: picking a folder in the sidebar. The sidebar slides away in every frame, as smoothly as a plain
  // close (the new list is drawn under it first), the title is never blank, and the folder's rows are all there after
  await part("picking a folder in the sidebar", async () => {
    const c = await b.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1500);
    await p.locator(".nb > .n-list .nb-side-btn[aria-label='Folders']").first().tap(); await calm(900);
    const want = await p.locator(".n-nav button", { hasText: "Work" }).first().evaluate((e) => parseInt(e.textContent.replace(/\D+/g, " ").trim().split(" ").pop(), 10));
    const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    const rec = p.evaluate(() => new Promise((res) => { const out = [], t0 = performance.now();
      const tick = () => { const n = document.querySelector(".n-nav.nb-drawer"); const vis = n && getComputedStyle(n).display !== "none";
        const hs = [...document.querySelectorAll(".nb .n-ltitle h2")].filter((e) => { const r = e.getBoundingClientRect(); let q = 1; for (let k = e; k && k !== document.body; k = k.parentElement) { const cs = getComputedStyle(k); q *= +cs.opacity; if (cs.visibility === "hidden" || cs.display === "none") q = 0; } return q > 0.3 && r.right > 0 && r.left < innerWidth && r.top < 120; });
        out.push({ t: performance.now() - t0, x: vis ? n.getBoundingClientRect().right : null, h: hs.map((e) => e.textContent.trim()).join("+") });
        if (performance.now() - t0 < 2200) requestAnimationFrame(tick); else res(out); }; requestAnimationFrame(tick); }));
    await sleep(30); await p.locator(".n-nav button", { hasText: "Work" }).first().tap(); const f = await rec;
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await calm(600);
    const start = f.findIndex((x, i) => i && x.x != null && f[0].x != null && x.x < f[0].x - 1), end = f.findIndex((x, i) => i > start && (x.x == null || x.x <= 1));
    const moving = start < 0 ? 0 : (end < 0 ? f.length : end) - start;
    let gap = 0; for (let i = Math.max(start, 1); i <= (end < 0 ? f.length - 1 : end); i++) gap = Math.max(gap, f[i].t - f[i - 1].t);
    const blank = f.filter((x) => !x.h).length, last = f.at(-1).h;
    const rows = await p.locator(".nb > .n-list .n-items > li:not(.nb-sechead)").count();
    check("360, 6x slower: picking a folder in the sidebar slides it away in every frame, the title is never blank, and all the folder's notes show", moving >= 7 && gap <= 28 && !blank && last === "Work" && rows >= want, { "frames while it slides": moving, "biggest gap ms": Math.round(gap), "frames with no title": blank, title: last, rows, want });
    await c.close();
  });

  // (audit L-12) the Details panel slides in and out in one piece: the note beside it changes width once, not in every
  // frame, and its page glides (no big step), on a slow computer too
  await part("Details panel slides", async () => {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
    await p.evaluate(() => localStorage.setItem("notes:details", "0"));
    await p.locator(".n-items .n-item").nth(2).click(); await calm(1000);
    const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const res = {};
    for (const step of ["open", "close"]) {
      const fr = p.evaluate(() => new Promise((res) => { const out = [], t0 = performance.now();
        const tick = () => { const r = document.querySelector(".nb > .n-read")?.getBoundingClientRect(), t = document.querySelector(".nb > .n-read .nb-title")?.getBoundingClientRect();
          out.push([r ? Math.round(r.width) : null, t ? Math.round(t.left) : null]); if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else res(out); }; requestAnimationFrame(tick); }));
      await sleep(30); await p.keyboard.press("Control+."); const f = await fr; await calm(600);
      let tj = 0; for (let i = 1; i < f.length; i++) if (f[i][1] != null && f[i - 1][1] != null) tj = Math.max(tj, Math.abs(f[i][1] - f[i - 1][1]));
      res[step] = { "frames the note changed width": f.filter((x, i) => i && x[0] !== f[i - 1][0]).length, "biggest title step": tj };
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    check("1440, 4x slower: the Details panel slides in and out while the note changes width once and its page glides", ["open", "close"].every((k) => res[k]["frames the note changed width"] === 1 && res[k]["biggest title step"] <= 12), res);
    await c.close();
  });

  // (audit L-13) Tree: closing a folder mirrors opening it, the rows below moving up in even steps, also on a slow computer
  await part("Tree closes evenly", async () => {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
    await p.locator(".nb-viewseg:visible [role=radio]").nth(0).click(); await calm(900);
    const row = p.locator(".nb-tree .nb-trow:has(.n-count)", { hasText: /^\s*Work/ }).first(), tw = row.locator(".nb-tfold");
    if (((await row.getAttribute("aria-expanded")) ?? (await tw.getAttribute("aria-expanded"))) !== "true") { await tw.click(); await calm(900); }
    const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const res = {};
    for (const step of ["close", "open"]) {
      await p.evaluate(() => { const last = [...document.querySelectorAll(".nb-tree > *")].at(-1); window.__f = []; const t0 = performance.now();
        const tick = () => { window.__f.push(Math.round(last.getBoundingClientRect().top)); if (performance.now() - t0 < 1400) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      await tw.click(); await calm(6000);
      const f = await p.evaluate(() => window.__f); let st = 0; for (let i = 1; i < f.length; i++) st = Math.max(st, Math.abs(f[i] - f[i - 1]));
      res[step] = { travel: Math.abs(f[0] - f.at(-1)), "biggest step": st };
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    check("1440, 4x slower: closing a Tree folder moves the rows below in even steps, as opening does", res.close.travel > 60 && res.close["biggest step"] <= res.close.travel * 0.45 && res.open["biggest step"] <= res.open.travel * 0.45, res);
    await c.close();
  });

  // (audit N-3, N-4) phone: Back from Pinned and with the search open stays in Notes
  await part("Back from Pinned and search", async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1000);
    const res = {};
    await p.locator(".n-lhead .nb-side-btn").first().tap(); await calm(700);
    const pin = p.locator(".n-nav .n-box", { hasText: "Pinned" }).first();
    if (await pin.count()) { await pin.tap(); await calm(900); await p.evaluate(() => window.notesBack?.()); await calm(900);
      res.pinned = { title: await p.locator(".n-lhead h2").first().textContent().catch(() => null), inApp: await p.locator(".nb").isVisible() }; }
    await p.locator(".n-lhead [aria-label^='Search notes'], .n-lhead [aria-label='Search']").first().tap().catch(missed()); await calm(600);
    const searchOpened = await p.locator(".nb > .n-list input:visible").count();
    await p.evaluate(() => window.notesBack?.()); await calm(800);
    res.search = { opened: searchOpened, inApp: await p.locator(".nb").isVisible(), searchOpen: await p.locator(".nb > .n-list input:visible").count() };
    const ok = res.pinned?.inApp && /All notes/.test(res.pinned?.title ?? "") && res.search.opened > 0 && res.search.inApp && !res.search.searchOpen;
    check("390: Back from Pinned goes to All notes, and Back closes the search, staying in Notes", !!ok, res);
    await c.close();
  });

  // (R) closing a tab on a computer: the others start sliding over on the next frame, quick, each as one piece (same width,
  // same title), none drawn over another; + and ▾ sit right after the last tab and slide with the tabs; and it's all
  // done then: nothing changes later when the pointer leaves the row. (0.1.23 held the row until the pointer left)
  for (const W of [1024, 1440, 1920]) for (const rate of [1, 4]) await part(`closing a tab ${W} ${rate}`, async () => {
    const c = await b.newContext({ viewport: { width: W, height: 860 } });
    const p = await c.newPage(); p.on("pageerror", (e) => errs.push(`tabs ${W}: ` + e.message));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1200);
    await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click().catch(missed()); await calm(700);
    const rows = p.locator(".n-list .n-item"); const n = Math.min(9, await rows.count());
    for (let i = 0; i < n; i++) { await rows.nth(i).click({ modifiers: ["Control"] }); await sleep(200); }
    await calm(900);
    const cdp = await c.newCDPSession(p);
    const res = {};
    for (const which of ["first", "middle", "last"]) {
      const ids = await p.$$eval(".nb-top .nb-tab[data-tab]", (es) => es.filter((e) => e.getClientRects().length && getComputedStyle(e).display !== "none").map((e) => e.dataset.tab));
      if (ids.length < 2 || (which === "middle" && ids.length < 3)) continue;
      const target = which === "first" ? ids[0] : which === "last" ? ids[ids.length - 1] : ids[1];
      const xb = await p.locator(`.nb-top .nb-tab[data-tab="${target}"] .nb-tab-x`).boundingBox(), tb = await p.locator(`.nb-top .nb-tab[data-tab="${target}"]`).boundingBox();
      await p.mouse.move(xb.x + xb.width / 2, xb.y + xb.height / 2); await calm(400);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      // every frame from before the click until well after it (by the page's own clock), and when the click came
      await p.evaluate(([target, rate]) => { window.__up = 0; window.__fr = []; addEventListener("pointerup", () => (window.__up = performance.now()), { capture: true, once: true });
        const r = (e) => { if (!e || !e.getClientRects().length || getComputedStyle(e).display === "none") return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right)]; };
        const t0 = performance.now(), step = (ts) => { const sr = document.querySelector(".nb-top .nb-tabwrap")?.getBoundingClientRect();
          // (a tab still wholly past the row's edge, sliding in from there, isn't seen: the row hides it)
          window.__fr.push({ ts, tabs: [...document.querySelectorAll(".nb-top .nb-tab[data-tab]")].filter((e) => e.dataset.tab !== target && r(e) && +getComputedStyle(e).opacity > 0.05 && !(sr && (e.getBoundingClientRect().right <= sr.left + 1 || e.getBoundingClientRect().left >= sr.right - 1))).map((e) => { const b = e.getBoundingClientRect();
            return { id: e.dataset.tab, w: Math.round(b.width), x: Math.round(b.left), r: Math.round(b.right), title: e.querySelector(".nb-tab-b")?.textContent.trim(), tx: Math.round((e.querySelector(".nb-tab-b")?.getBoundingClientRect().left ?? b.left) - b.left), cut: sr ? Math.round(b.right - sr.right) > 1 : false }; }),
            plus: r(document.querySelector(".nb-top .nb-tab-new")) });
          if (performance.now() - t0 < 1300 * rate) requestAnimationFrame(step); }; requestAnimationFrame(step); }, [target, rate]);
      await sleep(80); await p.mouse.down(); await p.mouse.up();
      // the slide's own length (short and quick: at most 200 ms), read from the moves the tabs and + were given
      const slides = await p.evaluate(() => [...document.querySelectorAll(".nb-top .nb-tab[data-tab], .nb-top .nb-tab-new, .nb-top .nb-tab-list")].flatMap((e) => e.getAnimations().map((a) => a.effect.getTiming())).filter((t) => !t.delay).map((t) => +t.duration));
      await sleep(1400 * rate);
      const { up, all } = await p.evaluate(() => ({ up: window.__up, all: window.__fr }));
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      const f0 = all.filter((f) => f.ts < up).at(-1) ?? all[0], after = all.filter((f) => f.ts >= up), bad = {};
      const add = (k) => (bad[k] = (bad[k] ?? 0) + 1);
      if (!up || !after.length) { res[which] = "the click wasn't seen"; continue; }
      const before = Object.fromEntries(f0.tabs.map((t) => [t.id, t]));
      const moved = f0.tabs.filter((t) => t.x > tb.x).map((t) => t.id);
      // the first frame drawn after the click (the app's own work done) already has the tabs on their way
      const firstMove = moved.length ? after.findIndex((f) => f.tabs.some((t) => before[t.id] && Math.abs(t.x - before[t.id].x) > 1)) : 0;
      const firstChange = after.findIndex((f) => JSON.stringify(f.tabs.map((t) => [t.id, t.x])) !== JSON.stringify(f0.tabs.map((t) => [t.id, t.x])));
      // (with tabs waiting in ▾ to the left, the one before it comes back into the place instead and the others stay put:
      // then it must show there at once)
      const back = moved.length ? after.findIndex((f) => f.tabs.some((t) => !before[t.id] && Math.abs(t.x - tb.x) <= 2)) : -1;
      const stayed = after.every((f) => f.tabs.every((t) => !before[t.id] || Math.abs(t.x - before[t.id].x) <= 1));
      // (the screen starts the slide on its first drawn frame: read in the page, that's the second frame after the tabs change
      // at the latest. Started by the page at the click, a slow computer's long first frame swallowed half the slide)
      if (moved.length && !(stayed && back >= 0 && back <= 2) && (firstMove < 0 || firstMove > Math.max(0, firstChange) + 2)) add("the tabs didn't start sliding on the next frame");
      if (stayed && back > 2) add("a tab coming back into the place showed late");
      for (const f of after) {
        for (const t of f.tabs) {
          if (before[t.id]) { if (Math.abs(t.w - before[t.id].w) > 1) add("a tab's width changed"); if (t.title !== before[t.id].title || t.tx !== before[t.id].tx) add("a tab's title moved in its tab"); }
          if (t.cut) add("a tab cut off");
        }
        const v = f.tabs; for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) if (Math.min(v[i].r, v[j].r) - Math.max(v[i].x, v[j].x) > 1) add("two tabs drawn over each other");
        const lastR = Math.max(...f.tabs.map((t) => t.r)); if (f.plus && f.plus[0] < lastR - 1) add("+ drawn over a tab");
      }
      const end = after.at(-1), lastR = end.tabs.length ? Math.max(...end.tabs.map((t) => t.r)) : null;
      if (end.plus && lastR != null && Math.abs(end.plus[0] - lastR) > 6) add(`+ isn't right after the last tab (${end.plus[0] - lastR}px)`);
      if (slides.some((d) => d > 200)) add(`a slide longer than 200 ms (${Math.max(...slides)} ms)`);
      // and nothing waits for the pointer to leave the row
      const was = JSON.stringify(end.tabs.map((t) => [t.id, t.x])) + JSON.stringify(end.plus);
      await p.mouse.move(W - 200, 600); await calm(900);
      const now = await p.evaluate(() => JSON.stringify([...document.querySelectorAll(".nb-top .nb-tab[data-tab]")].filter((e) => e.getClientRects().length && getComputedStyle(e).display !== "none" && +getComputedStyle(e).opacity > 0.05).map((e) => [e.dataset.tab, Math.round(e.getBoundingClientRect().left)])) + JSON.stringify((() => { const e = document.querySelector(".nb-top .nb-tab-new"); const b = e?.getBoundingClientRect(); return e && e.getClientRects().length ? [Math.round(b.left), Math.round(b.right)] : null; })()));
      if (now !== was) add("the row changed again when the pointer left it");
      if (Object.keys(bad).length) res[which] = bad;
    }
    check(`${W} ${rate}x: closing the first, a middle or the last tab, the others slide over on the next frame as whole pieces and + follows the last tab, all done at once`, !Object.keys(res).length, res);
    await c.close();
  });

  // (review 0.1.23, 2b) phone Back: the list's bar shows in the frame the note starts to slide, never before, and there's
  // always one bar
  await part("phone Back, one bar", async () => {
    const res = [];
    for (const [W, rate] of [[360, 1], [390, 4], [390, 6]]) {
      const c = await b.newContext({ viewport: { width: W, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push(`back bar ${W}: ` + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
      await p.locator(".n-items .n-item").nth(2).tap(); await calm(1400);
      const cdp = await c.newCDPSession(p); if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      const fr = p.evaluate(() => new Promise((res) => { const out = []; const read = document.querySelector(".nb > .n-read"), body = read?.querySelector(":scope > .nb-page");
        const vis = (e) => !!e && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && +getComputedStyle(e).opacity > 0.05;
        const tick = () => { out.push({ x: body && body.isConnected ? Math.round(body.getBoundingClientRect().left) : null, list: vis(document.querySelector(".nb > .n-list .n-lhead")), note: vis(read?.querySelector(":scope > .n-rbar")) });
          if (out.length < 40) requestAnimationFrame(tick); else res(out); }; requestAnimationFrame(tick); }));
      await sleep(30); await p.evaluate(() => window.notesBack?.());
      const f = await fr; if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      const move = f.findIndex((v) => v.x == null || Math.abs(v.x - f[0].x) > 0.5), swap = f.findIndex((v) => v.list);
      res.push({ W, rate, "frames the list's bar came early": move - swap, "frames with no bar": f.slice(1, Math.max(move, swap) + 4).filter((v) => !v.list && !v.note).length });
      await c.close();
    }
    check("phone Back: the list's bar shows in the frame the note starts to slide (360 and 390, 1x/4x/6x), always one bar", res.every((r) => r["frames the list's bar came early"] <= 0 && !r["frames with no bar"]), res);
  });

  // (review 0.1.23, 3b; R: every popup the same) the "/" list closes on a scroll you make (wheel, finger), right after a
  // key too; a scroll the page makes (the caret) moves it with its line; it stays while typing;
  // Escape closes the spelling popup on a computer
  await part("\"/\" list and scrolling", async () => {
    const tiny = (r) => r.fulfill({ status: 200, contentType: "text/plain", body: /index\.aff/.test(r.request().url()) ? "SET UTF-8\nTRY esianrtolcdugmphbyfvkwzxjq\n" : "6\nhello\nsample\ntext\nwords\nline\nnote\n" });
    const out = {};
    for (const [name, vp] of [["1440", { viewport: { width: 1440, height: 900 } }], ["390", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]]) {
      const c = await b.newContext(vp); await c.route("**/api/dictionary?**", tiny); await c.route("https://cdn.jsdelivr.net/npm/**", tiny);
      const p = await c.newPage(); p.on("pageerror", (e) => errs.push(`slash scroll ${name}: ` + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb");
      await p.evaluate(() => localStorage.setItem("notes:spelling", JSON.stringify({ on: true, langs: ["en-US"], words: [] })));
      await p.reload(); await p.waitForSelector(".n-items > li"); await calm(1200);
      const nn = p.locator(".nb-newbtn button", { hasText: "New note" }).first();
      if (await nn.count() && await nn.isVisible()) await nn.click(); else await p.locator("[aria-label^='New note']:visible").first().click();
      await calm(900); await p.locator(".nb-title").fill("Scroll test"); await p.locator(".nb-body").click(); await sleep(200);
      for (let i = 0; i < 30; i++) { await p.keyboard.type(`line ${i}`); await p.keyboard.press("Enter"); }
      const at = () => p.evaluate(() => { const s = document.querySelector(".nb-slash"), sel = getSelection(), r = sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null; return s ? { gap: Math.round(s.getBoundingClientRect().top - (r?.bottom ?? 0)) } : null; });
      const scroll = (dy) => p.evaluate((dy) => { let e = document.querySelector(".nb-body"); while (e && !(e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; (e ?? document.scrollingElement).scrollBy(0, dy); }, dy);
      for (let i = 0; i < 12; i++) await p.keyboard.press("ArrowUp"); await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.type("/"); await calm(500);
      const a0 = await at(); await scroll(-60); await calm(400); const a1 = await at();
      // (a scroll the page makes itself, as the caret does, moves it with its line; once the line is gone it closes)
      out[`${name} scroll by the page`] = !a0 ? "didn't open" : !a1 ? "closed" : Math.abs(a1.gap - a0.gap) <= 8 ? "on its line" : `${Math.abs(a1.gap - a0.gap)}px off its line`;
      await scroll(-900); await calm(400); out[`${name} line out of sight`] = (await at()) ? "still open" : "closed";
      // (review) a turn of the wheel (or a finger) right after a key closes it too: what closes it is the scroll you make
      await p.keyboard.press("Escape"); await sleep(200); await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.type("/"); await calm(250);
      const b0 = await at(); const mid = await p.locator(".nb-body").boundingBox();
      if (name === "1440") { await p.keyboard.press("ArrowDown"); await p.mouse.move(mid.x + mid.width / 2, mid.y + 120); await p.mouse.wheel(0, -120); }
      else { const cdp = await c.newCDPSession(p); await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 400 }] }); for (let k = 1; k <= 4; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 200, y: 400 + k * 30 }] }); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
      await calm(400);
      out[`${name} wheel or finger right after a key`] = !b0 ? "didn't open" : (await at()) ? "still open" : "closed";
      await p.keyboard.press("Escape"); await sleep(200); await p.keyboard.press("End"); await p.keyboard.press("Enter"); await p.keyboard.type("/", { delay: 30 }); await calm(500);
      await p.keyboard.type("he", { delay: 60 }); await calm(400);
      out[`${name} typing`] = (await at()) ? "stays open" : "closed";
      if (name === "1440") {
        await p.keyboard.press("Escape"); await sleep(200);
        await p.keyboard.press("Control+End"); await p.keyboard.press("Enter"); await p.keyboard.type("helo sample"); await sleep(200);
        await p.locator(".nb-body").evaluate((e) => e.blur()); await calm(1800);
        const w = p.locator(".nb-body .nb-miss", { hasText: "helo" }).first(); await w.scrollIntoViewIfNeeded().catch(() => {}); await w.click().catch(missed()); await calm(900);
        const opened = await p.locator(".nb-spellpop").isVisible().catch(() => false); await p.keyboard.press("Escape"); await calm(500);
        out["1440 spelling, Escape"] = !opened ? "didn't open" : (await p.locator(".nb-spellpop").isVisible().catch(() => false)) ? "stays" : "closes";
      }
      await c.close();
    }
    check("the \"/\" list closes on a scroll you make (wheel, finger, even right after a key), follows its line on the page's own scroll, and stays while typing; Escape closes the spelling popup (computer)",
      out["1440 scroll by the page"] === "on its line" && out["390 scroll by the page"] === "on its line" && out["1440 line out of sight"] === "closed" && out["390 line out of sight"] === "closed" && out["1440 wheel or finger right after a key"] === "closed" && out["390 wheel or finger right after a key"] === "closed" && out["1440 typing"] === "stays open" && out["390 typing"] === "stays open" && out["1440 spelling, Escape"] === "closes", out);
  });

  // ---- (ui1 send-back, reviewer 3) each of these failed on 2771819 ----
  await part("review of ui1", async () => {
    const api = (p, body, method = "PUT") => fetch(URL + p, body ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}).then((r) => r.json());
    // 1. a row with the Markdown badge is as tall as it would be without it, and the badge's text is 12px
    for (const W of [390, 1440]) {
      const c = await b.newContext({ viewport: { width: W, height: 900 }, isMobile: W < 500, hasTouch: W < 500 }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("badge row: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      const r = await p.evaluate(() => { const li = [...document.querySelectorAll(".nb > .n-list .n-items > li")].find((e) => e.querySelector(".nb-mark-t")); if (!li) return null;
        const bt = li.querySelector(".nb-mark-t"), mk = bt.closest(".nb-mark") ?? bt, h1 = li.getBoundingClientRect().height; mk.style.display = "none"; const h0 = li.getBoundingClientRect().height; mk.style.display = "";
        return { with: Math.round(h1 * 10) / 10, without: Math.round(h0 * 10) / 10, size: parseFloat(getComputedStyle(bt).fontSize) }; });
      check(`${W}: a row with the Markdown badge keeps the row's height (badge text 12px)`, r && Math.abs(r.with - r.without) < 0.5 && r.size >= 12, r);
      await c.close();
    }
    // 2. ticking a Markdown note's boxes in View, in any order and more than once: each tap ticks the line tapped (on
    // the server too), never another line
    for (const W of [1440, 390]) {
      const id = uid(), T = "Tick " + id.slice(0, 6);
      await api("api/notebook/note", { note: { id, title: T, body: "- [ ] Milk\n- [ ] Bread\n- [ ] Eggs", type: "plain", at: Date.now(), created: Date.now(), pinned: true }, base: null });
      const c = await b.newContext({ viewport: { width: W, height: 900 }, isMobile: W < 500, hasTouch: W < 500 }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("md tick: " + e.message)); await p.addInitScript(() => localStorage.setItem("notes:viewing", "1"));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      await p.locator(".n-items .n-item", { hasText: T }).first().click(); await calm(1200);
      const want = { Milk: false, Bread: false, Eggs: false }, log = []; let bad = 0;
      for (const s of ["Milk", "Eggs", "Milk", "Bread", "Bread", "Eggs"]) {
        const li = p.locator(".n-read .nb-body li[data-checked]").filter({ has: p.locator(`input[aria-label$="for ${s}"]`) }).first();
        const was = (await li.getAttribute("data-checked").catch(() => null)) === "true";
        await li.locator("input").click({ force: true, timeout: 3000 }).catch(() => log.push("no " + s)); await calm(900);
        const body = (await api("api/notebook/read", { ids: [id] }, "POST")).notes?.[0]?.body ?? "";
        want[s] = !was;
        const on = (t) => /\[x\]/i.test(body.split("\n").find((l) => l.endsWith(" " + t)) ?? "");
        const ok = Object.entries(want).every(([k, v]) => on(k) === v); if (!ok) bad++;
        log.push(`${s}${ok ? "" : "!"}`);
      }
      check(`${W}: ticking a Markdown note's boxes in View ticks the line tapped, every time (Milk, Eggs, Milk, Bread, Bread, Eggs)`, !bad, log);
      await c.close();
    }
    // 3. a phone: clearing the list's search, the rows that come back glide the whole way; none jumps in one frame
    for (const RATE of [1, 4]) {
      const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("search clear: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      await p.locator("[aria-label^='Search notes']").first().tap(); await calm(500); await p.keyboard.type("no", { delay: 60 }); await calm(900);
      const cdp = await c.newCDPSession(p); if (RATE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: RATE });
      const rec = p.evaluate(() => new Promise((res) => { const out = new Map(), t0 = performance.now();
        // (review) keyed by the row itself, not its title: two notes can share a title
        const tick = () => { for (const li of document.querySelectorAll(".nb > .n-list .n-items > li")) { if (!li.querySelector(".n-title")) continue; if (!out.has(li)) out.set(li, [li.querySelector(".n-title").textContent.trim(), []]); out.get(li)[1].push(li.getBoundingClientRect().top); }
          if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else res([...out.values()]); }; requestAnimationFrame(tick); }));
      await sleep(30); await p.keyboard.press("Backspace"); await sleep(70); await p.keyboard.press("Backspace");
      const rows = await rec; if (RATE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      let worst = { step: 0 };
      for (const [t, ys] of rows) { const vis = ys.filter((y) => y < 844); if (vis.length < 2) continue; for (let i = 1; i < ys.length; i++) { const st = Math.abs(ys[i] - ys[i - 1]), prev = i > 1 ? Math.abs(ys[i - 1] - ys[i - 2]) : 0;
        if (ys[i - 1] < 844 && st > 150 && st > 2.5 * prev && st > worst.step) worst = { t, step: Math.round(st), prev: Math.round(prev), at: i }; } }
      check(`390 ${RATE}x: clearing the search, no row jumps in one frame (they glide)`, worst.step === 0, worst);
      await c.close();
    }
    // 4. the list's header: the name whole when there's room, cut only when there's none; the buttons always inside
    // and clickable, at every width from 760 to 1920
    {
      const LONG = "A very long folder name for the header";
      await api("api/notebook/folder", { id: uid(), name: LONG, parent: null });
      const bad = {};
      for (const view of ["panel", "browse"]) for (const W of [760, 800, 900, 1024, 1279, 1440, 1920]) for (const where of ["all", "long"]) {
        const c = await b.newContext({ viewport: { width: W, height: 800 } }); const p = await c.newPage();
        p.on("pageerror", (e) => errs.push("list head: " + e.message)); await p.addInitScript((v) => localStorage.setItem("notes:view", v), view);
        await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await calm(1000);
        if (where === "long") { const lf = p.locator(".n-nav button:visible, .nb-tile:visible, .n-box:visible", { hasText: LONG }).first(); if (await lf.count()) await lf.click().catch(missed()); await calm(800); }
        const r = await p.evaluate(() => {
          const h = document.querySelector(".nb-lhead-d"); if (!h) return null;
          const pane = h.getBoundingClientRect(), name = h.querySelector(".nb-lname"), cnt = h.querySelector(".nb-count"), nr = name?.getBoundingClientRect();
          const cut = name ? name.scrollWidth > name.clientWidth + 1 || [...name.querySelectorAll(".nb-lcrumb")].some((e) => e.scrollWidth > e.clientWidth + 1) : null;
          const btns = [...h.querySelectorAll("button.ib, .nb-sortbtn")].filter((e) => e.getClientRects().length && !e.closest(".nb-lname"));
          const outside = btns.filter((e) => { const q = e.getBoundingClientRect(), top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return q.right > pane.right + 1 || q.left < pane.left - 1 || !(e === top || e.contains(top)); }).length;
          const first = btns.map((e) => e.getBoundingClientRect().left).sort((a, c) => a - c)[0];
          const free = nr && first != null ? Math.round(first - Math.max(nr.right, cnt && cnt.getClientRects().length ? cnt.getBoundingClientRect().right : 0)) : null;
          return { w: nr ? Math.round(nr.width) : 0, cut, free, outside };
        });
        const why = !r ? "no header" : [r.w < 24 && "name gone", r.cut && r.free > 12 && `cut with ${r.free}px free`, r.outside && "buttons outside"].filter(Boolean).join(", ");
        if (why) bad[`${view} ${W} ${where}`] = why;
        await c.close();
      }
      check("the list's header from 760 to 1920 (Panels and Explorer, All notes and a long folder): the name is whole or cut only when there's no room, and every button is inside and clickable", !Object.keys(bad).length, bad);
    }
    // ---- (R's decisions, ui3) ----
    // 16b on a phone: a deleted note opens as a page of its own over everything (as a note does), read only, with
    // Restore and Delete forever on its bar, and Back goes back to the Recently deleted list. 16: no count on the
    // Recently deleted button in the sidebar's foot (R), on a computer or a phone; the foot's buttons stay where they were
    {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("ui3 trash: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      await p.locator(".n-items .n-item").nth(5).click({ button: "right" }); await calm(400); await p.locator(".ctx button", { hasText: /^Delete/ }).first().click(); await calm(700);
      const ans = p.locator(".ask .btn", { hasText: /Delete/ }); if (await ans.count()) { await ans.first().click(); await calm(500); }
      await calm(1500);
      const secHover = (q) => q.evaluate(() => { const nav = [...document.querySelectorAll(".n-nav")].find((e) => e.getClientRects().length); const e = nav?.querySelector(".nb-secrow"); if (!e) return null; const r = e.getBoundingClientRect(), bc = getComputedStyle(e, "::before"), lab = e.querySelector("span").getBoundingClientRect(), mid = lab.top + lab.height / 2;
        const top = bc.content === "none" || bc.content === "normal" ? r.top : r.top + parseFloat(bc.top), h = bc.content === "none" || bc.content === "normal" ? r.height : r.height - parseFloat(bc.top) - parseFloat(bc.bottom);
        const rowH = Math.round([...nav.querySelectorAll(".n-box")].find((x) => x.getClientRects().length)?.getBoundingClientRect().height ?? 0); return { above: Math.round(mid - top), below: Math.round(top + h - mid), h: Math.round(h), rowH }; });
      const secOk = (x) => !!x && Math.abs(x.above - x.below) <= 1 && Math.abs(x.h - x.rowH) <= 1;
      const sec = await secHover(p);
      check("1440: a sidebar section header's hover box hugs its row (same space above and below the label, as tall as a row's)", secOk(sec), sec);
      const foot = await p.evaluate(() => { const bs = [...document.querySelectorAll(".n-nav .nb-footbtn")].filter((e) => e.getClientRects().length); const xs = bs.map((e) => Math.round(e.getBoundingClientRect().left)); const gaps = xs.slice(1).map((x, i) => x - xs[i]);
        return { buttons: bs.length, badge: [...document.querySelectorAll(".nb-footbadge, .nb-footbtn [class*=badge]")].filter((e) => e.getClientRects().length).length, label: bs.find((e) => /Recently deleted/.test(e.getAttribute("aria-label") ?? ""))?.getAttribute("aria-label"), even: new Set(gaps).size <= 1 }; });
      check("1440: the Recently deleted button in the sidebar's foot shows no count, with something in it, and the foot's buttons stay evenly spaced", foot.buttons >= 4 && foot.badge === 0 && foot.label === "Recently deleted" && foot.even, foot);
      await c.close();
      for (const W of [360, 390]) {
        const c2 = await b.newContext({ viewport: { width: W, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }); const q = await c2.newPage();
        q.on("pageerror", (e) => errs.push("ui3 trash phone: " + e.message));
        await q.goto(URL + "?e2e"); await q.waitForSelector(".nb .n-item"); await calm(1100);
        // (R, decision 10) only New note floats on a phone; New folder is in the list's ⋮ menu
        const floats = await q.evaluate(() => [...document.querySelectorAll(".nb-fab, .nb-fab2")].filter((e) => e.getClientRects().length).map((e) => e.getAttribute("aria-label")));
        await q.locator(".nb-listmore[aria-haspopup=menu]").first().tap(); await calm(500);
        const inMenu = await q.locator(".ctx [role^=menuitem]", { hasText: /^New folder/ }).count(); await q.keyboard.press("Escape"); await calm(400);
        if (await q.locator(".ctx").count()) { await q.evaluate(() => window.notesBack?.()); await calm(400); }
        check(`${W}: only New note floats; New folder is in the list's ⋮ menu`, floats.length === 1 && floats[0] === "New note" && inMenu >= 1, { floats, "New folder in ⋮": inMenu });
        await q.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap(); await calm(800);
        const psec = await secHover(q); check(`${W}: a sidebar section header's hover box hugs its row, as tall as a row's`, secOk(psec), psec);
        if (W === 390) { // (R) the phone's one search is for notes and folders: its name says so, and a folder's name finds the folder
          await q.touchscreen.tap(W - 15, 400); await calm(800);
          await q.locator(".nb-listmore[aria-label^='Search notes']").first().tap({ timeout: 5000 }).catch(missed()); await calm(600); await q.keyboard.type("Work", { delay: 30 }); await calm(800);
          const ps = { placeholder: await q.locator(".nb-psearch input").getAttribute("placeholder"), folder: await q.locator(".n-list .nb-subrow", { hasText: "Work" }).count() };
          check("390: the phone's search is Search notes, folders and tags, and finds a folder by its name", ps.placeholder === "Search notes, folders and tags" && ps.folder >= 1, ps);
          await q.locator(".nb-listmore[aria-label^='Search notes']").first().tap({ timeout: 5000 }).catch(missed()); await calm(600);
          await q.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap({ timeout: 5000 }).catch(missed()); await calm(800);
        }
        const phBadge = await q.evaluate(() => [...document.querySelectorAll(".nb-drawer .nb-footbadge, .nb-drawer [class*=badge]")].filter((e) => e.getClientRects().length && /^\s*\d/.test(e.textContent)).length);
        await q.locator("button:visible", { hasText: "Recently deleted" }).first().tap(); await calm(900);
        await q.locator(".rd-row .rd-t").first().tap(); await calm(900);
        const pk = await q.evaluate(() => { const e = document.querySelector(".rd-peek"), r = e?.getBoundingClientRect(); const bg = e && getComputedStyle(e).backgroundColor; return e && { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), solid: !/rgba\(.*, 0(\.\d+)?\)$/.test(bg), bar: /In Recently deleted/.test(e.innerText), restore: /Restore/.test(e.innerText), forever: !!e.querySelector("[aria-label], .btn") && [...e.querySelectorAll(".rd-ph .btn")].some((b) => /Delete forever/.test(b.textContent)), edit: !!e.querySelector("[contenteditable=true], textarea, input"), over: document.elementFromPoint(innerWidth / 2, innerHeight - 20)?.closest(".rd-peek") === e }; });
        // the page slides in as one solid piece: every frame of the way back out keeps its own ground, and it leaves the list as it was
        await q.evaluate(() => { window.__rf = []; const t0 = performance.now(); const tick = () => { const x = document.querySelector(".rd-peek"); if (x) window.__rf.push([Math.round(x.getBoundingClientRect().x), getComputedStyle(x).backgroundColor, getComputedStyle(x).opacity]); if (performance.now() - t0 < 700) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
        await q.locator(".rd-peek .nb-back").tap(); await calm(900);
        const fr = await q.evaluate(() => window.__rf);
        const backToList = await q.locator(".rd-list").isVisible().catch(() => false) && !(await q.locator(".rd-peek").count());
        const xs = fr.map((f) => f[0]); let step = 0; for (let i = 1; i < xs.length; i++) step = Math.max(step, xs[i] - xs[i - 1]);
        check(`${W}: a deleted note opens as a page of its own over everything, read only, with Restore and Delete forever; Back slides it away as one solid piece to the list`, !!pk && pk.x === 0 && pk.y === 0 && pk.w === W && pk.h === 800 && pk.solid && pk.bar && pk.restore && pk.forever && !pk.edit && pk.over && fr.every((f) => f[2] === "1" && f[1] === fr[0][1]) && xs.at(-1) > xs[0] && backToList && phBadge === 0, { pk, frames: fr.length, step, backToList, "count on the button": phBadge });
        await c2.close();
      }
    }
    // (R "the folder should just slide up and close") a folder closes and opens in one move: its rows never fade, they
    // slide up under the folder's own row (or down out of it), cut off at its edge so none shows above it, while the
    // rows below move from the first frames (0.1.25 faded them out first, and the rows below waited ~180 ms)
    for (const [W, ph, rate] of [[1440, false, 1], [1440, false, 4], [390, true, 1], [360, true, 4]]) {
      const c = await b.newContext({ viewport: { width: W, height: ph ? 800 : 900 }, isMobile: ph, hasTouch: ph }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("ui3 fold: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      if (!ph) { await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await calm(800); } else { await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap(); await calm(900); }
      const cdp = await c.newCDPSession(p), res = {};
      for (const dir of ["close", "open"]) {
        const key = await p.evaluate(() => [...document.querySelectorAll(".n-nav [data-k]")].find((e) => e.getClientRects().length && e.querySelector(".nb-twist") && /^Work/.test(e.textContent.trim()))?.dataset.k);
        if (!key) { res[dir] = "no folder with folders in it"; continue; }
        await cdp.send("Emulation.setCPUThrottlingRate", { rate });
        const rec = p.evaluate(([key, rate]) => new Promise((res) => { const f = []; let t1 = 0, t0 = performance.now(); addEventListener("pointerup", () => (t1 = performance.now()), { capture: true, once: true });
          const tick = (ts) => { const nav = [...document.querySelectorAll(".n-nav")].find((e) => e.getClientRects().length); const all = [...nav.querySelectorAll("[data-k]")]; const at = all.findIndex((e) => e.dataset.k === key), head = all[at];
            const l = +(head?.style.getPropertyValue("--lvl") || 0), kids = []; for (let i = at + 1; at >= 0 && i < all.length && +(all[i].style.getPropertyValue("--lvl") || 0) > l; i++) kids.push(all[i]);
            const edge = head?.getBoundingClientRect().bottom ?? 0; let above = 0, minO = 1;
            for (const k of kids) { const r = k.getBoundingClientRect(), m = /inset\(([\d.]+)px/.exec(getComputedStyle(k).clipPath), ct = m ? +m[1] : 0; if (r.top + ct < edge - 1 && ct < r.height - 0.5) above = Math.max(above, Math.round(edge - (r.top + ct))); let o = 1; for (let e = k; e && e !== nav; e = e.parentElement) o *= +getComputedStyle(e).opacity; minO = Math.min(minO, o); }
            const nx = all.slice(at + 1).find((e) => !kids.includes(e)); f.push({ t: t1 ? ts - t1 : -1, above, minO, ny: nx ? Math.round(nx.getBoundingClientRect().top) : null });
            if (performance.now() - t0 < 1000 * rate) requestAnimationFrame(tick); else res(f); }; requestAnimationFrame(tick); }), [key, rate]);
        await sleep(40); const tw = p.locator(`.n-nav [data-k="${key}"] .nb-twist`).first(); if (ph) await tw.tap(); else await tw.click();
        const f = (await rec).filter((x) => x.t >= 0); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await calm(500);
        const ys = f.map((x) => x.ny), go = ys.findIndex((y) => y !== ys[0]);
        res[dir] = { "rows below start moving, frame": go, "least opacity of its rows": Math.round(Math.min(...f.map((x) => x.minO)) * 100) / 100, "most shown above the folder, px": Math.max(...f.map((x) => x.above)) };
      }
      check(`${W} ${rate}x: a folder closes and opens in one slide, its rows never fading, never shown above the folder, the rows below moving at once`, Object.values(res).every((r) => typeof r === "object" && r["least opacity of its rows"] === 1 && r["most shown above the folder, px"] === 0 && r["rows below start moving, frame"] >= 0 && r["rows below start moving, frame"] <= 3), res);
      await c.close();
    }
    // (R "the sidebar adjusts but shows") switching the sidebar's view, every pair both ways: its content never goes blank
    // (0.1.25 faded it all out and back in, Explorer to Tree and the rest), its left edge and the view switch don't move
    for (const rate of [1, 4]) {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("ui3 views: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      const cdp = await c.newCDPSession(p), V = ["Tree", "Panels", "Explorer"], go = (i) => p.locator(".nb-viewseg:visible [role=radio]").nth(i).click(), bad = {};
      for (const [a, z] of [[2, 0], [0, 2], [1, 0], [0, 1], [1, 2], [2, 1]]) {
        await go(a); await calm(900);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate });
        const rec = p.evaluate((rate) => new Promise((res) => { const f = [], t0 = performance.now();
          const tick = () => { const panes = [...document.querySelectorAll(".nb > :is(.n-nav, .n-list)")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().width > 4 && !e.classList.contains("gone"));
            let shown = 0; for (const pn of panes) for (const t of pn.querySelectorAll(".n-item, .nb-tile, .nb-xtile, .n-box")) { const r = t.getBoundingClientRect(); if (r.width < 2 || r.bottom < 60 || r.top > innerHeight) continue; let o = 1; for (let e = t; e && e !== document.body; e = e.parentElement) o *= +getComputedStyle(e).opacity; shown = Math.max(shown, o); }
            const vs = document.querySelector(".nb-viewseg:not([hidden])")?.getBoundingClientRect();
            f.push({ left: panes[0] ? Math.round(panes[0].getBoundingClientRect().left) : null, shown: Math.round(shown * 100), vs: vs && Math.round(vs.left) + "," + Math.round(vs.top) });
            if (performance.now() - t0 < 900 * rate) requestAnimationFrame(tick); else res(f); }; requestAnimationFrame(tick); }), rate);
        await sleep(30); await go(z); const f = await rec;
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        const least = Math.min(...f.map((x) => x.shown));
        if (least < 95 || new Set(f.map((x) => x.left)).size > 1 || new Set(f.map((x) => x.vs)).size > 1) bad[`${V[a]} to ${V[z]}`] = { "least content shown, %": least, "left edges": [...new Set(f.map((x) => x.left))], "view switch still": new Set(f.map((x) => x.vs)).size === 1 };
      }
      check(`1440 ${rate}x: switching the sidebar's view (every pair, both ways), it stays in view: its content never fades out, and its left edge and the view switch don't move`, !Object.keys(bad).length, bad);
      await c.close();
    }
    // (review of ui3) closing the open tab on a full row of tabs
    {
      const res = {};
      for (const rate of [1, 4]) for (const N of [6, 12]) {
        const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage(); const cdp = await c.newCDPSession(p);
        p.on("pageerror", (e) => errs.push(`tab full ${N}: ` + e.message));
        await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
        const rows = p.locator(".n-items .n-item"); const n = Math.min(N, await rows.count());
        for (let i = 0; i < n; i++) { await rows.nth(i).dblclick().catch(missed()); await calm(250); }
        await calm(600);
        const info = await p.evaluate(() => ({ shown: document.querySelectorAll(".nb-top .nb-tab:not(.tab-off)").length, all: document.querySelectorAll(".nb-top .nb-tab").length }));
        await cdp.send("Emulation.setCPUThrottlingRate", { rate });
        await p.evaluate(() => { window.__t = []; const t0 = performance.now(); const strip = document.querySelector(".nb-top .nb-tabs").getBoundingClientRect();
          const f = (ts) => { const m = {}; for (const e of document.querySelectorAll(".nb-top .nb-tab[data-tab]")) { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); if (!e.getClientRects().length || cs.display === "none" || e.classList.contains("nb-tab-leave-active")) continue; m[e.dataset.tab.slice(0, 4)] = [Math.round(r.left), +(+cs.opacity).toFixed(2)]; }
            const add = document.querySelector(".nb-top .nb-tab-new")?.getBoundingClientRect(); const lefty = Object.values(m).some((v) => v[0] < strip.left - 2); const any = lefty && document.querySelector(".nb-top .nb-tab")?.getBoundingClientRect(); const hit = any && document.elementFromPoint(strip.left - 12, any.top + any.height / 2); // (only when a tab is past the row's left: a hit test in every frame slowed a 4x page itself)
            window.__t.push([Math.round(ts), m, add && Math.round(add.left), !!hit?.closest?.(".nb-tab")]); if (performance.now() - t0 < 1200) requestAnimationFrame(f); }; window.__strip = [Math.round(strip.left), Math.round(strip.right)]; requestAnimationFrame(f); });
        await sleep(60); await p.keyboard.press("Control+w"); await sleep(1300); // on purpose: reading the frames
        const fr = await p.evaluate(() => window.__t), strip = await p.evaluate(() => window.__strip); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        // per tab: its biggest step in one frame (by the frame's own time), and frames where a drawn tab is left of the strip
        const steps = {}, raw = {}; let outside = 0, gaps = 0, held = 0;
        for (let i = 1; i < fr.length; i++) { const dt = Math.max(16.7, fr[i][0] - fr[i - 1][0]); for (const [k, v] of Object.entries(fr[i][1])) { const was = fr[i - 1][1][k]; if (was && was[1] > 0 && v[1] > 0) { steps[k] = Math.max(steps[k] ?? 0, Math.round(Math.abs(v[0] - was[0]) * 16.7 / dt)); raw[k] = Math.max(raw[k] ?? 0, Math.abs(v[0] - was[0])); } } if (fr[i][3]) outside++; }
        // the longest a frame was held while a tab moved
        for (let i = 1; i < fr.length; i++) { const mv = Object.entries(fr[i][1]).some(([k, v]) => fr[i - 1][1][k] && fr[i - 1][1][k][0] !== v[0]); if (mv) held = Math.max(held, fr[i][0] - fr[i - 1][0]); }
        // the row's left: empty (nothing drawn within 30px of the strip's left) once tabs had been there
        for (const f of fr.slice(3)) { const xs = Object.values(f[1]).filter((v) => v[1] > 0.5).map((v) => v[0]); if (xs.length && Math.min(...xs) > strip[0] + 30) gaps++; }
        res[`${rate}x ${N}`] = { ...info, "biggest tab step per frame": Math.max(0, ...Object.values(steps)), "biggest step between two drawn frames": Math.max(0, ...Object.values(raw)), "frames with the row's start empty": gaps, "longest frame while tabs move, ms": held, "frames a tab shows left of the row": outside, frames: fr.length };
        await c.close();
      }
      // (review of ui3) closing the open tab on a full row (6 and 12 tabs, some waiting in ▾), 1x and 4x: the tabs glide as one
      // piece, no big step and no frame held while they move (55aa0dc: a 66ms frame and a 118-170px step when the next note
      // opened mid-slide), the tab
      // back from ▾ slides in with them (the row's start not left empty), and nothing is drawn left of the row
      // (review of 2090345: the next note opens at once, as in 0.1.26; on a 4x computer drawing it holds a frame for 50-130ms,
      // which the slide, run by the screen, carries through: there no step between two drawn frames over 130px)
      check("1440, 6 and 12 tabs, 1x and 4x: closing the open tab on a full row, the tabs glide as one piece (no step over 60px a 60Hz frame, no frame held over 50ms while they move; on a 4x computer, while the next note draws, no step over 130px), the one back from ▾ slides in with them, nothing shows left of the row", Object.entries(res).every(([k, r]) => r["biggest tab step per frame"] <= 60 && (k.startsWith("4x") ? r["biggest step between two drawn frames"] <= 130 : r["longest frame while tabs move, ms"] <= 50) && r["frames with the row's start empty"] <= 1 && r["frames a tab shows left of the row"] === 0), res);
    }
    // (review of ui3) the find box and the note's title
    {
      const longId = uid();
      await fetch(URL + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id: longId, title: "A rather long title for a note about the garden and the plans for spring", body: "First line of the note.\nSecond line.", type: "plain", folder: null, pinned: false, at: Date.now(), created: Date.now() }, base: 0 }) });
      const res = {};
      for (const [W, H, ph, name] of [[1024, 768, false, "Long note"], [1440, 900, false, "A rather long title"], [1440, 900, false, "Long note"], [390, 844, true, "Long note"], [360, 760, true, "A rather long title"]]) {
        const c = await b.newContext(ph ? { viewport: { width: W, height: H }, isMobile: true, hasTouch: true } : { viewport: { width: W, height: H } }); const p = await c.newPage(); const cdp = await c.newCDPSession(p);
        p.on("pageerror", (e) => errs.push(`find room ${W}: ` + e.message));
        await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
        const row = p.locator(".n-items .n-item", { hasText: name }).first(); if (ph) await row.tap().catch(missed()); else await row.click().catch(missed()); await calm(1000);
        const run = async (rate) => {
          await cdp.send("Emulation.setCPUThrottlingRate", { rate });
          await p.evaluate(() => { window.__fr = []; const t0 = performance.now(); const f = (ts) => { const t = document.querySelector(".nb > .n-read .nb-title"), bx = document.querySelector(".nb-findbar"), btns = [...document.querySelectorAll(".n-rbar > .ib")].map((e) => Math.round(e.getBoundingClientRect().left)).join(","); const tr = t?.getBoundingClientRect(), br = bx?.getBoundingClientRect();
            window.__fr.push([ts, tr ? Math.round(tr.top) : null, br ? [Math.round(br.top), Math.round(br.bottom), Math.round(br.left), Math.round(br.right)] : null, btns]); if (performance.now() - t0 < 1200) requestAnimationFrame(f); }; requestAnimationFrame(f); });
          const fb = p.locator(".nb-findbtn:visible").first(); if (ph) await fb.tap().catch(missed()); else await fb.click().catch(missed()); await sleep(1250); // on purpose: reading the frames
          const open = await p.evaluate(() => window.__fr);
          const end = open.at(-1), title = await p.evaluate(() => { const ta = document.querySelector(".nb > .n-read .nb-title"); const r = ta.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.right)]; });
          await p.evaluate(() => { window.__fr = []; const t0 = performance.now(); const f = (ts) => { const t = document.querySelector(".nb > .n-read .nb-title"); window.__fr.push([ts, Math.round(t.getBoundingClientRect().top)]); if (performance.now() - t0 < 900) requestAnimationFrame(f); }; requestAnimationFrame(f); });
          if (ph) await p.locator(".nb-findbar button[aria-label='Close find']").tap().catch(missed()); else await p.keyboard.press("Escape"); await sleep(950); // on purpose: reading the frames
          const close = await p.evaluate(() => window.__fr); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
          const step = (fr) => { let m = 0; for (let i = 1; i < fr.length; i++) if (fr[i][1] != null && fr[i - 1][1] != null) m = Math.max(m, Math.abs(fr[i][1] - fr[i - 1][1]) * 16.7 / Math.max(16.7, fr[i][0] - fr[i - 1][0])); return Math.round(m); };
          return { "title from→to": [open[0][1], end[1]], box: end[2], under: !!end[2] && title[1] > end[2][0] && title[0] < end[2][1] - 0, "biggest step open": step(open), "back to": close.at(-1)[1], "biggest step close": step(close), "bar buttons still": new Set(open.map((f) => f[3])).size === 1 };
        };
        res[`${W} ${name.slice(0, 12)}`] = { "1x": await run(1), "4x": await run(4) };
        await c.close();
      }
      // the title is never under the box, the note glides there and back (no step over 20px a frame), the bar's buttons don't
      // move; where the title's words don't reach the box (a short title at 1440) the note doesn't move at all
      const ok = Object.entries(res).every(([k, r]) => ["1x", "4x"].every((x) => { const v = r[x], short = k === "1440 Long note";
        return v["bar buttons still"] && v["back to"] === v["title from→to"][0] && v["biggest step open"] <= 20 && v["biggest step close"] <= 20 && (short ? v["title from→to"][1] === v["title from→to"][0] : !v.under && v["title from→to"][1] >= v.box[1]); }));
      check("1024, 1440, 390, 360 at 1x and 4x: the find box never covers the note's title: the note glides down from under it and back when it closes, the bar's buttons still; a short title out of its way doesn't move", ok, res);
    }
    // (review of ui3) the gap above a section header (Tags) is outside the row: the pointer there tints nothing, a click
    // there toggles nothing; the header's words and every row around it stay where they were. A checklist's count in a
    // right-to-left row reads "1 of 2" (it read "of 2 1"). The find button's picture isn't the search button's
    {
      const id = uid();
      await fetch(URL + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id, title: "قائمة المشتريات", body: "- [x] خبز\n- [ ] حليب", type: "plain", folder: null, pinned: false, at: Date.now(), created: Date.now() }, base: 0 }) });
      const out = {};
      for (const [W, ph] of [[1440, false], [390, true]]) {
        const c = await b.newContext(ph ? { viewport: { width: W, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: W, height: 900 } }); const p = await c.newPage();
        p.on("pageerror", (e) => errs.push(`ui3 send-back ${W}: ` + e.message));
        await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
        const count = await p.evaluate(() => { const row = [...document.querySelectorAll(".n-items .n-item")].find((e) => e.textContent.includes("قائمة المشتريات")); const t = row?.querySelector(".n-prog bdi, .n-prog"); if (!t) return null;
          const tw = document.createTreeWalker(t, NodeFilter.SHOW_TEXT); let n, xs = {}; while ((n = tw.nextNode())) for (let i = 0; i < n.data.length; i++) if (/[0-9]/.test(n.data[i])) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); xs[n.data[i] + i] = Math.round(r.getBoundingClientRect().left); }
          return { text: t.textContent.trim(), xs }; });
        if (ph) { await p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap().catch(missed()); await calm(900); }
        await p.evaluate(() => document.querySelector(".nb .n-nav .nb-tagsec")?.scrollIntoView({ block: "center" })); await calm(400);
        const geo = await p.evaluate(() => { const sec = document.querySelector(".nb .n-nav .nb-tagsec"); const r = sec.getBoundingClientRect(), lab = sec.querySelector("span")?.getBoundingClientRect();
          return { top: Math.round(r.top), label: lab && Math.round(lab.top), kids: [...sec.parentElement.children].filter((e) => e !== sec).map((e) => Math.round(e.getBoundingClientRect().top)).join(","), x: Math.round(r.left + 40) }; });
        // (the old row reached 10px up, 9px on a phone: 2px into that gap, wherever the row's box now starts)
        const y = geo.label - (ph ? 16 : 11);
        await p.mouse.move(geo.x, y); await calm(300);
        const tint = await p.evaluate(() => getComputedStyle(document.querySelector(".nb .nb-tagsec"), "::before").backgroundColor);
        const was = await p.evaluate(() => document.querySelector(".nb .nb-tagsec").getAttribute("aria-expanded"));
        await p.mouse.click(geo.x, y - 1); await calm(400);
        const now = await p.evaluate(() => document.querySelector(".nb .nb-tagsec").getAttribute("aria-expanded"));
        out[W] = { count, geo, "tint 2px into the gap": tint, "a click in the gap toggled": was !== now };
        await c.close();
      }
      const clear = (t) => /rgba\(0, 0, 0, 0\)|transparent/.test(t);
      check("1440 and 390: the gap above the Tags header is outside it: no tint and no toggle there", Object.values(out).every((o) => clear(o["tint 2px into the gap"]) && !o["a click in the gap toggled"]), out);
      // (the words stay where they were: the row's box now starts at the words' own padding, 9px above them on a computer
      // and 14px on a phone, where it reached 19 and 23px up)
      check("1440 and 390: the Tags header's box starts just above its words (the gap above is outside it)", out[1440].geo.label - out[1440].geo.top <= 10 && out[390].geo.label - out[390].geo.top <= 15, Object.fromEntries(Object.entries(out).map(([k, o]) => [k, o.geo])));
      check("a checklist's count in a right-to-left row reads 1 of 2, left to right", Object.values(out).every((o) => o.count && o.count.text === "1 of 2" && Object.values(o.count.xs)[0] < Object.values(o.count.xs)[1]), Object.fromEntries(Object.entries(out).map(([k, o]) => [k, o.count])));
      const icons = await (async () => { const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage(); await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1000);
        await p.locator(".n-items .n-item", { hasText: "Long note" }).first().click().catch(missed()); await calm(800);
        const r = await p.evaluate(() => ({ find: document.querySelector(".nb-findbtn svg path")?.getAttribute("d"), search: document.querySelector(".nb-top-searchbtn svg path")?.getAttribute("d"), label: document.querySelector(".nb-top-searchbtn")?.getAttribute("aria-label") })); await c.close(); return r; })();
      check("1440: the find button's picture is unlike the search button's and has no minus (it read as zoom out); the search says notes, folders and tags", !!icons.find && icons.find !== icons.search && !/h5"?$/.test(icons.find) && !icons.find.includes("M8 10.5h5") && icons.label === "Search notes, folders and tags", icons);
    }
    // (R, decision 7) a picture from another site isn't fetched by itself: its place shows a clear picture-shaped box
    // (where it's from, Tap to show), and a tap fetches and shows it; nothing else on the page moves for it
    for (const [W, ph] of [[1440, false], [390, true]]) {
      const c = await b.newContext({ viewport: { width: W, height: ph ? 844 : 900 }, isMobile: ph, hasTouch: ph }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("ui3 outside picture: " + e.message));
      let asked = 0; await p.route("https://pictures.example.org/**", (r) => { asked++; r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#8ac"/></svg>' }); });
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(900);
      const now = Date.now();
      await p.request.put(URL + "api/notebook/note", { data: { note: { id: crypto.randomUUID(), title: "Web picture " + W, body: '<p>Before</p><p><img src="https://pictures.example.org/a.svg" alt="A web picture"></p><p>After</p>', type: "rich", folder: null, pinned: false, at: now + 90000, created: now }, base: null } });
      await p.reload(); await p.waitForSelector(".nb .n-item"); await calm(900);
      const row = p.locator(".n-items .n-item", { hasText: "Web picture " + W }).first(); if (ph) await row.tap(); else await row.click(); await calm(1200);
      const box = await p.evaluate(() => { const b = document.querySelector(".nb-pic-ask"); if (!b) return null; const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), text: b.innerText.replace(/\s+/g, " ").trim() }; });
      const before = asked;
      const after = await p.evaluate(() => { const ps = [...document.querySelectorAll(".nb-body p")].map((e) => Math.round(e.getBoundingClientRect().top)); return ps; });
      if (ph) await p.locator(".nb-pic-ask").first().tap().catch(missed()); else await p.locator(".nb-pic-ask").first().click().catch(missed());
      await calm(900);
      const shown = await p.evaluate(() => { const i = document.querySelector(".nb-pic img"); return !!i && i.complete && i.naturalWidth > 0 && getComputedStyle(i).display !== "none"; });
      check(`${W}: a picture from another site waits in a clear box (where it's from, Tap to show) and isn't fetched until tapped`, !!box && box.w >= 200 && box.h >= 100 && /pictures\.example\.org/.test(box.text) && /Tap to show/.test(box.text) && before === 0 && asked >= 1 && shown, { box, "fetched before the tap": before, "fetched after": asked, shown, paragraphs: after.length });
      await c.close();
    }
    // (R, decisions 12 and 13) where you are starts at the folder (the server shows only once a second one is added; a
    // note in no folder starts at All notes); the sidebar's heading over the folders says Folders, and Settings' section
    // for them Notes and folders
    {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("ui3 crumbs: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1000);
      await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await calm(600);
      const crumbs = () => p.evaluate(() => [...document.querySelectorAll(".nb-here .nb-here-b")].filter((e) => e.getClientRects().length).map((e) => e.textContent.trim()));
      await p.locator(".n-nav .n-src.nb-fold", { hasText: "Health" }).first().click().catch(missed()); await calm(600);
      await p.locator(".n-items .n-item").first().click(); await calm(700); const inFolder = await crumbs();
      await p.locator(".n-nav .n-box", { hasText: "All notes" }).first().click(); await calm(600);
      await p.locator(".n-items .n-item", { hasText: "Shopping list" }).first().click(); await calm(700); const noFolder = await crumbs();
      const head = await p.locator(".n-nav .nb-navsec:not(.nb-tagsec):not(.nb-linksec) > span").first().textContent();
      await p.keyboard.press("Control+Comma"); await calm(700);
      const setRow = await p.locator(".set-nav, .set-side, .set").first().innerText().catch(() => "");
      await p.keyboard.press("Escape"); await calm(400);
      check("1440: where you are starts at the folder (no server), a note in no folder at All notes; the sidebar says Folders and Settings Notes and folders",
        inFolder.length >= 2 && inFolder[0] === "Health" && !/server/i.test(inFolder.join(" ")) && noFolder[0] === "All notes" && head.trim() === "Folders" && /Notes and folders/.test(setRow), { inFolder, noFolder, head, settings: /Notes and folders/.test(setRow) });
      await c.close();
    }
    // (R, decision 11) a Markdown note in the normal font: its marks dimmed, headings strong, code tinted, and the lines of
    // a code block (between ``` marks) in a code font, each as tall as a text line; Arabic lines read right to left; a key
    // shows before the next frame, also in a 1500-line note on a 4x computer (ui3's painted box: all one font, 65-97ms a key)
    {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage(); const cdp = await c.newCDPSession(p);
      p.on("pageerror", (e) => errs.push("ui3 markdown look: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(900);
      const now = Date.now(), body = "# Heading **bold**\n\nText with `code` and a [link](https://example.org) and #tag.\n\n- item\n> a quote long enough to wrap onto a second line of the note when the window is like this one, with more words\n\n```\nconst x = 1;\n\nlet y = 2;\n```\nمرحبا and text";
      const long = Array.from({ length: 1500 }, (_, i) => i % 50 === 0 ? `## Part ${i}` : i % 7 === 0 ? "```" : `Line ${i} with **some** words and \`code\` in it`).join("\n");
      for (const [title, text] of [["Look check", body], ["Long markdown", long]]) await p.request.put(URL + "api/notebook/note", { data: { note: { id: crypto.randomUUID(), title, body: text, type: "plain", folder: null, pinned: false, at: now + 60000, created: now }, base: null } });
      await p.reload(); await p.waitForSelector(".nb .n-item"); await calm(900);
      await p.locator(".n-items .n-item", { hasText: "Look check" }).first().click(); await calm(1200);
      const r = await p.evaluate(() => { const h = document.querySelector(".n-read .nb-plain"); if (!h) return null;
        const L = [...h.querySelectorAll(".cm-line")], byText = (t) => L.find((l) => l.textContent.startsWith(t));
        if (!L.length) return null; // (the old box: no editor lines)
        const mono = (e) => !!e && /mono|Menlo|Consolas|Courier/i.test(getComputedStyle(e).fontFamily), hgt = (e) => e && Math.round(parseFloat(getComputedStyle(e).lineHeight));
        const col = (q) => { const e = h.querySelector(q); return e && getComputedStyle(e).color; };
        const code = [byText("```"), byText("const x"), L[L.indexOf(byText("const x")) + 1], byText("let y")];
        return { "code lines in a code font": code.map(mono), "text lines in the note's font": [byText("# Heading"), byText("Text with"), byText("- item"), byText("مرحبا")].map((e) => !!e && !mono(e)),
          "line heights (text, code)": [hgt(byText("Text with")), hgt(byText("const x"))], "mark dimmed": col(".md-m") !== getComputedStyle(byText("Text with")).color,
          "heading strong": !!h.querySelector(".md-h") && getComputedStyle(h.querySelector(".md-h")).webkitTextStrokeWidth !== "0px", "inline code tinted": !!h.querySelector(".md-c") && getComputedStyle(h.querySelector(".md-c")).backgroundColor !== "rgba(0, 0, 0, 0)",
          // (it starts at the right, as the box's own lines did: each line reads its own way)
          "Arabic line right to left": (() => { const l = byText("مرحبا"), t = document.createRange(); t.selectNodeContents(l); const a = t.getBoundingClientRect(), b = l.getBoundingClientRect(); return b.right - a.right < 4 && a.left - b.left > 40; })() };
      });
      // a key lands where the cursor is and shows before the next frame (here, and in the long note at 4x)
      const key = async (rate) => { await cdp.send("Emulation.setCPUThrottlingRate", { rate }); const ms = [];
        for (const ch of "abcdefgh") { ms.push(await p.evaluate((ch) => new Promise((res) => { const t0 = performance.now(), ed = document.querySelector(".n-read .cm-content");
          if (!ed) return res(9999);
          // (the key's letter drawn in the line the cursor is in, then the frame after it)
          const line = () => getSelection().focusNode?.parentElement?.closest?.(".cm-line")?.textContent ?? "";
          const look = () => { if (line().endsWith(window.__w + ch)) { window.__w += ch; requestAnimationFrame(() => res(Math.round(performance.now() - t0))); } else if (performance.now() - t0 > 2000) res(9999); else requestAnimationFrame(look); };
          document.execCommand("insertText", false, ch); look(); }), ch)); }
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); ms.sort((x, y) => x - y); return ms[Math.floor(ms.length / 2)]; };
      await p.locator(".n-read .cm-content").click({ position: { x: 40, y: 10 }, timeout: 3000 }).catch(missed()); await p.keyboard.press("Control+End"); await p.keyboard.type(" q"); await p.evaluate(() => { window.__w = " q"; });
      const here = await key(1);
      const typed = await p.evaluate(() => !!document.querySelector(".n-read .cm-content")?.textContent.endsWith("and text qabcdefgh"));
      await p.locator(".n-items .n-item", { hasText: "Long markdown" }).first().click(); await calm(1500);
      await p.locator(".n-read .cm-content").click({ position: { x: 40, y: 10 }, timeout: 3000 }).catch(missed()); await p.keyboard.press("End"); await p.keyboard.type(" q"); await p.evaluate(() => { window.__w = " q"; });
      const longKey = await key(4);
      check("1440: a Markdown note reads in the normal font (marks dimmed, headings strong, code tinted); a code block's lines, fences too, in a code font and as tall as a text line; Arabic lines right to left; a key shows before the next frame, in a 1500-line note on a 4x computer within 100ms (the painted box before it, run beside: 65-97ms; this editor 56-83ms)",
        !!r && r["code lines in a code font"].every(Boolean) && r["text lines in the note's font"].every(Boolean) && Math.abs(r["line heights (text, code)"][0] - r["line heights (text, code)"][1]) <= 1 && r["mark dimmed"] && r["heading strong"] && r["inline code tinted"] && r["Arabic line right to left"] && typed && here <= 34 && longKey <= 100,
        { ...r, typed, "median ms a key, here": here, "median ms a key, 1500 lines at 4x": longKey });
      await c.close();
    }
    // (R, decision 9) a preview tab, as in VS Code: a single click in the list reuses one tab, its title in italics; a
    // double click on a note opens it fully (a tab of its own); editing the previewed note keeps its tab; Ctrl+click is
    // a tab of its own. The row of tabs keeps its layout
    {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("ui3 preview tab: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      const tabsNow = () => p.evaluate(() => [...document.querySelectorAll(".nb-top .nb-tab[data-tab]")].filter((e) => (e.getClientRects().length || e.classList.contains("tab-off")) && !e.classList.contains("nb-tab-leave-active")).map((e) => ({ t: e.querySelector(".nb-tab-b").textContent.trim(), it: getComputedStyle(e.querySelector(".nb-tab-b bdi")).fontStyle === "italic" })));
      // (each row picked by its name, read at the start: an edited note moves to the top of the list)
      // (names that appear once in the list, so each pick is one note, and none that's locked)
      const names = await p.evaluate(() => { const all = [...document.querySelectorAll(".n-items .n-item .n-title")].map((e) => e.textContent.trim()); return all.filter((n) => n && !/^Locked note$/.test(n) && all.indexOf(n) === all.lastIndexOf(n)); });
      const row = (i) => p.locator(".n-items .n-item").filter({ has: p.locator(".n-title", { hasText: new RegExp(`^\\s*${names[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) }) }).first(), name = async (i) => names[i];
      const seen = {};
      await row(2).click(); await calm(500); seen.one = await tabsNow();
      await row(3).click(); await calm(500); seen.two = await tabsNow(); const n3 = await name(3);
      await row(4).dblclick(); await calm(600); seen.full = await tabsNow(); const n4 = await name(4);
      await row(5).click(); await calm(500); seen.again = await tabsNow();
      await p.locator(".n-read :is(.nb-body, .nb-plain .cm-content)").first().click().catch(missed()); await p.keyboard.type(" kept", { delay: 20 }); await calm(1600); seen.edited = await tabsNow();
      await row(6).click({ modifiers: ["Control"] }); await calm(500); seen.ctrl = await tabsNow();
      await row(7).click(); await calm(500); seen.after = await tabsNow();
      const ok = seen.one.length === 1 && seen.one[0].it && seen.two.length === 1 && seen.two[0].it && seen.two[0].t === n3
        && seen.full.length === 1 && !seen.full[0].it && seen.full[0].t === n4
        && seen.again.length === 2 && seen.again[1].it && seen.edited.length === 2 && !seen.edited[1].it
        && seen.ctrl.length === 3 && !seen.ctrl[2].it && seen.after.length === 4 && seen.after.filter((x) => x.it).length === 1;
      check("1440: a single click in the list opens the note in one preview tab (italic) that the next click reuses; a double click, an edit or Ctrl+click makes a tab of its own", ok, seen);
      await c.close();
    }
    // (R) a tab the pointer rests on is tinted like a list row (the open tab keeps its colour) and nothing on the bar moves
    {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      for (let i = 0; i < 3; i++) { await p.locator(".n-items .n-item").nth(i + 1).click({ modifiers: ["Control"] }); await sleep(200); }
      await calm(700);
      const bar = () => p.evaluate(() => JSON.stringify([...document.querySelectorAll(".nb-top .nb-tab, .nb-top .nb-tab-new, .nb-top .nb-tab-list, .nb-top-side, .nb-viewseg")].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })));
      const off = await p.locator(".nb-top .nb-tab:not(.on)").first(); const b0 = await bar();
      const bg0 = await off.evaluate((e) => getComputedStyle(e).backgroundColor); await off.hover(); await calm(300);
      const hv = await off.evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, x: getComputedStyle(e.querySelector(".nb-tab-x")).opacity }));
      const row = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--hover").trim());
      const on = await p.locator(".nb-top .nb-tab.on").first().evaluate((e) => getComputedStyle(e).backgroundColor); const b1 = await bar();
      check("1440: a tab the pointer rests on is tinted (not like the open one), its ✕ shows, and nothing on the tab bar moves", hv.bg !== bg0 && hv.bg !== on && hv.x === "1" && b0 === b1, { before: bg0, hover: hv.bg, open: on, "hover colour": row, "✕": hv.x, "bar the same": b0 === b1 });
      await c.close();
    }
    // (R) the tabs follow the sidebar's slide live (hiding and showing it) and the sidebar's width while it's dragged: the
    // tabs shown change while the row's room changes, never after it has stopped (0.1.25: 300 ms after, 1.3 s at 4x)
    for (const rate of [1, 4]) {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("ui3 tabs live: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      for (let i = 0; i < 7; i++) { await p.locator(".n-items .n-item").nth(i + 1).click({ modifiers: ["Control"] }); await sleep(200); }
      await calm(900);
      const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      const rec = () => p.evaluate((rate) => new Promise((res) => { const f = [], t0 = performance.now(); const tick = (ts) => { const wrap = document.querySelector(".nb-top .nb-tabwrap").getBoundingClientRect();
        const tabs = [...document.querySelectorAll(".nb-top .nb-tab[data-tab]:not(.tab-off)")].filter((e) => e.getClientRects().length); const nw = document.querySelector(".nb-top .nb-tab-new")?.getBoundingClientRect(), last = tabs.at(-1)?.getBoundingClientRect();
        f.push({ ts, room: Math.round(wrap.width), n: tabs.length, past: last ? Math.round(last.right - wrap.right) : 0, plusGap: nw && last ? Math.round(nw.left - last.right) : 0 }); if (performance.now() - t0 < 1400 * rate) requestAnimationFrame(tick); else res(f); }; requestAnimationFrame(tick); }), rate);
      const out = {};
      for (const what of ["hide", "show"]) {
        const r = rec(); await sleep(60); await p.locator(".nb-top-side").click(); const f = await r;
        const roomEnd = f.findLastIndex((x, i) => i && x.room !== f[i - 1].room), nEnd = f.findLastIndex((x, i) => i && x.n !== f[i - 1].n);
        out[what] = { "tabs shown": [...new Set(f.map((x) => x.n))].join("→"), "frames the tabs changed after the room stopped": Math.max(0, nEnd - roomEnd - 1), "most a tab ran past the row": Math.max(...f.map((x) => x.past)), "+ gap at the end": f.at(-1).plusGap };
        await calm(500);
      }
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      check(`1440 ${rate}x: the tabs follow the sidebar's slide live, hiding and showing it, with + right after the last tab`, Object.values(out).every((o) => o["frames the tabs changed after the room stopped"] === 0 && o["most a tab ran past the row"] <= 1 && /→/.test(o["tabs shown"]) && Math.abs(o["+ gap at the end"]) <= 6), out);
      await c.close();
    }
    {
    const JSZip = require(require.resolve("jszip", { paths: [process.cwd(), __dirname] })); // (the repo's own, wherever this file is run from)
    // ---- (R, decision 18) Duplicate, Export as Markdown files, sort direction, rename in place ----
    {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("ui3 18: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(900);
      const work = { id: crypto.randomUUID(), name: "Sorting " + Math.random().toString(36).slice(2, 6) };
      await p.request.put(URL + "api/notebook/folder", { data: { id: work.id, name: work.name, parent: null } });
      const now = Date.now(), ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
      for (const [i, t] of ["Order alpha", "Order beta", "Order gamma"].entries())
        await p.request.put(URL + "api/notebook/note", { data: { note: { id: ids[i], title: t, body: `<p>${t} words</p>${i === 0 ? `<p><a href="#note=${ids[1]}">to beta</a></p>` : ""}`, type: "rich", folder: work.id, pinned: false, at: now - (3 - i) * 60_000, created: now - (3 - i) * 60_000 }, base: null } });
      await p.reload(); await p.waitForSelector(".nb .n-item"); await calm(900);
      await p.locator(".n-nav .n-box", { hasText: work.name }).first().click({ timeout: 3000 }).catch(missed()); await calm(900);
      const order = () => p.evaluate(() => [...document.querySelectorAll(".n-items .n-item .n-title")].map((e) => e.textContent.trim()).filter((t) => /^Order /.test(t)));
      // sort direction
      const o1 = await order();
      await p.locator(".nb-lhead-d .nb-sortbtn").click({ timeout: 3000 }).catch(missed()); await calm(400);
      const items = await p.evaluate(() => [...document.querySelectorAll(".ctx [role=menuitem]")].map((e) => e.textContent.trim()));
      await p.locator(".ctx [role=menuitem]", { hasText: "Oldest first" }).first().click({ timeout: 2000 }).catch(missed()); await calm(700);
      const o2 = await order();
      await p.locator(".nb-lhead-d .nb-sortbtn").click({ timeout: 3000 }).catch(missed()); await calm(400);
      await p.locator(".ctx [role=menuitem]", { hasText: /^Name$/ }).first().click({ timeout: 2000 }).catch(missed()); await calm(600);
      await p.locator(".nb-lhead-d .nb-sortbtn").click({ timeout: 3000 }).catch(missed()); await calm(400);
      const items2 = await p.evaluate(() => [...document.querySelectorAll(".ctx [role=menuitem]")].map((e) => e.textContent.trim()));
      await p.keyboard.press("Escape"); await calm(300);
      const o3 = await order();
      check(`1440: the order can go either way: Newest or Oldest first (A to Z or Z to A by name), pinned notes still on top`, o1.join() === "Order gamma,Order beta,Order alpha" && o2.join() === "Order alpha,Order beta,Order gamma" && items.includes("Oldest first") && items2.includes("Z to A") && o3.join() === "Order gamma,Order beta,Order alpha", { o1, o2, o3, items, items2 });
      // back to the usual order for the rest
      await p.locator(".nb-lhead-d .nb-sortbtn").click({ timeout: 3000 }).catch(missed()); await calm(300); await p.locator(".ctx [role=menuitem]", { hasText: "A to Z" }).first().click({ timeout: 2000 }).catch(missed()); await calm(300);
      await p.locator(".nb-lhead-d .nb-sortbtn").click({ timeout: 3000 }).catch(missed()); await calm(300); await p.locator(".ctx [role=menuitem]", { hasText: "Last edited" }).first().click({ timeout: 2000 }).catch(missed()); await calm(500);

      // rename in place: the open folder's name, clicked; the box sits over the name; nothing else moves
      const look = () => p.evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)].join(","); };
        return { name: r(".nb-lhead-d .nb-lname"), add: r(".nb-lhead-d .nb-ladd"), fold: r(".nb-lhead-d .nb-lfold"), sort: r(".nb-lhead-d .nb-sortbtn"), first: r(".n-items .n-item"), side: r(".n-nav .n-box.on"), tabs: r(".nb-top .nb-tabwrap") }; });
      const before = await look();
      const nameBox = await p.evaluate(() => { const e = document.querySelector(".nb-lhead-d .nb-lname"); const b = e.getBoundingClientRect(), cs = getComputedStyle(e); return { l: b.left, cy: b.top + b.height / 2, fs: cs.fontSize, fw: cs.fontWeight }; });
      await p.locator(".nb-lhead-d .nb-lname").click({ timeout: 3000 }).catch(missed()); await calm(400);
      const inp = await p.evaluate(() => { const i = document.querySelector(".nb-rename"); if (!i) return null; const b = i.getBoundingClientRect(), cs = getComputedStyle(i); return { l: b.left + 5, cy: b.top + b.height / 2, fs: cs.fontSize, fw: cs.fontWeight, v: i.value, sel: i.selectionEnd - i.selectionStart, focus: document.activeElement === i }; });
      const during = await look();
      await p.keyboard.press("Escape"); await calm(300);
      const keptName = (await (await p.request.get(URL + "api/notebook")).json()).folders.find((f) => f.id === work.id)?.name;
      await p.locator(".nb-lhead-d .nb-lname").click({ timeout: 3000 }).catch(missed()); await calm(300);
      await p.keyboard.type(work.name + " renamed"); await p.keyboard.press("Enter"); await calm(900);
      const after = await look();
      const sideName = await p.evaluate(() => document.querySelector(".n-nav .n-box.on .n-bn")?.textContent.trim());
      const head = await p.evaluate(() => document.querySelector(".nb-lhead-d .nb-lname")?.textContent.trim());
      const same = (a, z) => Object.keys(a).filter((k) => k !== "name").every((k) => a[k] === z[k]);
      check(`1440: a click on the open folder's name edits it in place (box over the name, same font, all selected); Esc keeps the old name, Enter the new; nothing around moves`,
        !!inp && Math.abs(inp.l - nameBox.l) <= 1.5 && Math.abs(inp.cy - nameBox.cy) <= 1.5 && inp.fs === nameBox.fs && inp.fw === nameBox.fw && inp.v === work.name && inp.sel === work.name.length && inp.focus
        && keptName === work.name && sideName === work.name + " renamed" && head === work.name + " renamed" && same(before, during) && same(before, after), { inp, nameBox, keptName, sideName, head, before, during, after });
      // a note, by Rename in its menu and by F2: the box over its name in the row
      const row = p.locator(".n-items .n-item", { hasText: "Order beta" }).first();
      await row.click({ button: "right", timeout: 3000 }).catch(missed()); await calm(400);
      await p.locator(".ctx [role=menuitem]", { hasText: /^Rename/ }).first().click({ timeout: 2000 }).catch(missed()); await calm(400);
      const nIn = await p.evaluate(() => { const i = document.querySelector(".nb-rename"), t = [...document.querySelectorAll(".n-items .n-item .n-title bdi")].find((e) => e.textContent.trim() === "Order beta"); if (!i || !t) return null; const a = i.getBoundingClientRect(), z = t.getBoundingClientRect(); return { dx: Math.round(a.left + 5 - z.left), dy: Math.round(a.top + a.height / 2 - (z.top + z.height / 2)), v: i.value }; });
      await p.keyboard.press("Control+A"); await p.keyboard.type("Order beta two"); await p.keyboard.press("Enter"); await calm(700);
      const renamed = await p.evaluate(() => [...document.querySelectorAll(".n-items .n-item .n-title")].some((e) => e.textContent.trim() === "Order beta two"));
      await p.locator(".n-items .n-item", { hasText: "Order gamma" }).first().focus({ timeout: 3000 }).catch(missed()); await p.keyboard.press("F2"); await calm(300);
      const f2 = await p.evaluate(() => document.querySelector(".nb-rename")?.value);
      await p.keyboard.press("Escape"); await calm(200);
      check(`1440: a note renamed in place from its menu (box over its name in the row), and F2 on a row does the same`, !!nIn && Math.abs(nIn.dx) <= 2 && Math.abs(nIn.dy) <= 2 && nIn.v === "Order beta" && renamed && f2 === "Order gamma", { nIn, renamed, f2 });

      // Duplicate: same words, "(copy)", same folder, opened in a tab of its own
      await p.locator(".n-items .n-item").filter({ has: p.locator(".n-title", { hasText: /^\s*Order alpha\s*$/ }) }).first().click({ button: "right", timeout: 3000 }).catch(missed()); await calm(400);
      await p.locator(".ctx [role=menuitem]", { hasText: "Duplicate" }).first().click({ timeout: 2000 }).catch(missed()); await calm(1200);
      let copy = null;
      // (the server's own copy, as another device would read it)
      const onServer = async () => { const ids = (await (await p.request.get(URL + "api/notebook")).json()).notes.map((n) => n.id); return (await (await p.request.post(URL + "api/notebook/read", { data: { ids } })).json()).notes ?? []; };
      for (let i = 0; i < 30 && !copy; i++) { copy = (await onServer()).find((n) => n.title === "Order alpha (copy)" && n.folder === work.id); if (!copy) await calm(200); }
      const opened = await p.evaluate(() => document.querySelector(".nb-title")?.value);
      const tabs = await p.evaluate(() => [...document.querySelectorAll(".nb-top .nb-tab:not(.tab-off)")].map((e) => e.textContent.trim()));
      check(`1440: Duplicate makes "(copy)" with the same words in the same folder and opens it in a tab of its own`, !!copy && copy.folder === work.id && /Order alpha words/.test(copy.body ?? "") && opened === "Order alpha (copy)" && tabs.some((t) => /Order alpha \(copy\)/.test(t)), { work: work.id, copy: copy && { folder: copy.folder, body: (copy.body ?? "").slice(0, 80) }, opened, tabs });

      // Export as Markdown files: a .zip, folders as folders, a link between notes leads to the other file
      await p.keyboard.press("Control+Comma"); await calm(800);
      await p.locator(".set button", { hasText: /^Backup/ }).first().click({ timeout: 3000 }).catch(missed()); await calm(700);
      const dl = p.waitForEvent("download", { timeout: 15000 }).catch(() => null);
      await p.locator(".set button", { hasText: "Export as Markdown files" }).first().click({ timeout: 3000 }).catch(missed());
      const d = await dl; let names = [], alpha = "", said;
      if (d) { const zip = await JSZip.loadAsync(require("fs").readFileSync(await d.path())); names = Object.keys(zip.files); const a = names.find((n) => /Order alpha\.md$/.test(n)); alpha = a ? await zip.file(a).async("string") : ""; }
      await calm(400); said = await p.evaluate(() => [...document.querySelectorAll(".set [role=status]")].map((e) => e.textContent.trim()).join(" | "));
      check(`1440: Export as Markdown files saves a .zip: each note a .md file in its folder's folder, starting with its name, and a link to another note leads to that file`,
        !!d && /\.zip$/.test(d.suggestedFilename()) && names.some((n) => n === work.name + " renamed/Order alpha.md") && alpha.startsWith("# Order alpha\n") && /\]\(Order%20beta%20two\.md\)/.test(alpha) && /Saved \d+ notes as Markdown files/.test(said), { file: d?.suggestedFilename(), names: names.filter((n) => n.startsWith(work.name)), alpha: alpha.slice(0, 200), said });
      // back to the folder's old name, for the checks after this
      await p.evaluate(() => document.querySelector(".set-catch")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      await c.close();
    }
    // a phone: the open folder's name in the top bar, tapped, is edited in place too
    {
      const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("ui3 18 phone: " + e.message));
      const pf = "Trips " + Math.random().toString(36).slice(2, 6);
      await p.request.put(URL + "api/notebook/folder", { data: { id: crypto.randomUUID(), name: pf, parent: null } });
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(900);
      await p.locator(".nb-side-btn:visible").first().tap().catch(missed()); await calm(700);
      await p.locator(".n-nav .n-box", { hasText: pf }).first().tap().catch(missed()); await calm(1000);
      const h = await p.evaluate((pf) => { const e = [...document.querySelectorAll("[data-rn^='f:']")].find((x) => x.getClientRects().length && x.textContent.trim() === pf && !x.closest(".n-nav")); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, cy: b.top + b.height / 2, fs: getComputedStyle(e).fontSize }; }, pf);
      if (h) await p.locator("h2.nb-canrn", { hasText: pf }).first().tap().catch(missed()); await calm(400);
      const inp = await p.evaluate(() => { const i = document.querySelector(".nb-rename"); if (!i) return null; const b = i.getBoundingClientRect(); return { l: b.left + 5, cy: b.top + b.height / 2, fs: getComputedStyle(i).fontSize, v: i.value, r: b.right }; });
      await p.locator(".nb-rename").fill(pf + " 2", { timeout: 3000 }).catch(missed()); await p.locator(".nb-rename").press("Enter", { timeout: 3000 }).catch(missed()); await calm(700);
      const now = await p.evaluate(() => [...document.querySelectorAll("h2.nb-canrn")].find((e) => e.getClientRects().length)?.textContent.trim());
      check("390: tapping the open folder's name in the top bar edits it in place, in its own place and size, inside the screen", !!h && !!inp && Math.abs(inp.l - h.l) <= 1.5 && Math.abs(inp.cy - h.cy) <= 1.5 && inp.fs === h.fs && inp.r <= 390 && now === pf + " 2", { h, inp, now });
      await c.close();
    }
    }
    // 5. a confirm over a window that keeps Tab inside it (Recently deleted > Empty): Tab and Shift+Tab go round the
    // confirm's own buttons, and Escape gives the focus back to the window
    {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("tab trap: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      await p.locator(".n-items .n-item").nth(3).click({ button: "right" }); await calm(400); await p.locator(".ctx button", { hasText: /^Delete/ }).first().click(); await calm(700);
      const ans = p.locator(".ask .btn", { hasText: /Delete/ }); if (await ans.count()) { await ans.first().click(); await calm(500); }
      await p.locator("[data-tip='Recently deleted']:visible").first().click(); await calm(800);
      await p.locator(".rd-foot button").click(); await calm(600);
      const at = () => p.evaluate(() => { const a = document.activeElement; return (a?.closest(".ask") ? "ask:" : "out:") + a?.textContent?.trim().slice(0, 10); });
      const seq = [await at()];
      for (let i = 0; i < 4; i++) { await p.keyboard.press("Tab"); await sleep(120); seq.push(await at()); }
      for (let i = 0; i < 2; i++) { await p.keyboard.press("Shift+Tab"); await sleep(120); seq.push(await at()); }
      await p.keyboard.press("Escape"); await calm(400);
      const back = await p.evaluate(() => !document.querySelector(".ask") && !!document.activeElement?.closest(".rd, [role=dialog]"));
      const inAsk = seq.every((x) => x.startsWith("ask:")), both = seq.every((x, i) => !i || x !== seq[i - 1]); // each Tab moves on (2771819: stuck on Cancel)
      check("Tab in a confirm over Recently deleted goes round the confirm's buttons both ways, and Escape gives the focus back to the window", inAsk && both && back, { seq, back });
      await c.close();
    }
    // 8. the Details panel closing: it keeps its look (its piece of wallpaper, texture and tint go with it) and nothing
    // of the note shows through it, light and dark
    for (const theme of [{ mode: "light" }, { mode: "dark", bg: "diagonal", tex: "grid" }]) {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("details close: " + e.message)); await p.addInitScript((t) => localStorage.setItem("notes:theme", JSON.stringify(t)), theme);
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1100);
      await p.locator(".n-items .n-item", { hasText: "Long note" }).first().click(); await calm(900);
      await p.locator(".nb-detbtn:visible").first().click().catch(missed()); await calm(700);
      const rect = await p.locator(".nb-detpanel").boundingBox().catch(() => null);
      let rest = null, mid = null;
      if (rect) {
        const clip = { x: Math.round(rect.x + 24), y: Math.round(rect.y + rect.height - 70), width: 200, height: 50 }; // an empty stretch at its foot
        rest = await p.screenshot({ clip });
        const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        await p.locator(".nb-detbtn:visible").first().click().catch(missed()); await sleep(60);
        const r2 = await p.evaluate(() => { const e = document.querySelector(".nb-detpanel"); if (!e) return null; for (const a of document.getAnimations()) a.pause(); const q = e.getBoundingClientRect(); return { x: q.x, layers: e.querySelectorAll(":scope > .nb-under, :scope > .lp-tex").length }; });
        if (r2) mid = { ...r2, px: await p.screenshot({ clip: { ...clip, x: Math.round(clip.x + (r2.x - rect.x)) } }) };
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      }
      let diff = null;
      if (rest && mid?.px) diff = await p.evaluate(async ([a, z]) => { const load = (s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = "data:image/png;base64," + s; });
        const [A, Z] = await Promise.all([load(a), load(z)]); const cv = new OffscreenCanvas(A.width, A.height), g = cv.getContext("2d");
        g.drawImage(A, 0, 0); const da = g.getImageData(0, 0, A.width, A.height).data; g.drawImage(Z, 0, 0); const dz = g.getImageData(0, 0, A.width, A.height).data;
        let m = 0; for (let i = 0; i < da.length; i += 4) m += Math.abs(da[i] - dz[i]) + Math.abs(da[i + 1] - dz[i + 1]) + Math.abs(da[i + 2] - dz[i + 2]); return Math.round(m / (da.length / 4) * 10) / 10; }, [rest.toString("base64"), mid.px.toString("base64")]);
      check(`Details closing (${theme.mode}): the panel keeps its look while it slides (wallpaper, texture and tint go with it; the note doesn't show through)`, mid && diff != null && diff <= 10, { moving: !!mid, layers: mid?.layers, diff });
      await c.close();
    }
  });
  await part("review of ui1, second", async () => {
    // (review of b8c5cb7, 966e2f1) closing the open tab on a full row, wherever it sits: the closed tab is gone in the first
    // frame after the key; the others wait where they were while the next note draws, then glide from the start: between
    // two drawn frames no tab and not + moves more than a normal glide step, and no tab moves more than one tab's width in
    // all (at most one tab comes back from ▾ per close); + never turns back. (966e2f1 kept the closed tab on screen while the
    // note drew, then slid the row 260px; b8c5cb7 jumped 97-212px)
    const res = {};
    for (const rate of [1, 4]) for (const W of [1280, 1440]) for (const pos of ["first", "middle", "last"]) {
      const c = await b.newContext({ viewport: { width: W, height: 900 } }); const p = await c.newPage(); const cdp = await c.newCDPSession(p);
      p.on("pageerror", (e) => errs.push(`row close ${W} ${pos}: ` + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
      const rows = p.locator(".n-items .n-item"); const n = Math.min(6, await rows.count());
      for (let i = 0; i < n; i++) { await rows.nth(i).dblclick().catch(missed()); await calm(250); }
      await calm(500);
      const vis = p.locator(".nb-top .nb-tab[data-tab]:not(.tab-off)"); const k = await vis.count();
      const at = pos === "first" ? 0 : pos === "middle" ? Math.floor(k / 2) : k - 1;
      await vis.nth(at).click().catch(missed()); await calm(700);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      await p.evaluate(() => { window.__r = []; const t0 = performance.now(); const strip = document.querySelector(".nb-top .nb-tabs").getBoundingClientRect();
        const f = (ts) => { const m = {}; for (const e of document.querySelectorAll(".nb-top .nb-tab[data-tab]")) { const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
            if (!e.getClientRects().length || cs.display === "none" || +cs.opacity < 0.5 || r.right <= strip.left + 1 || r.left >= strip.right - 1) continue; m[e.dataset.tab] = Math.round(r.left); }
          const add = document.querySelector(".nb-top .nb-tab-new")?.getBoundingClientRect();
          window.__r.push([Math.round(ts), m, add ? Math.round(add.left) : null]); if (performance.now() - t0 < 1400) requestAnimationFrame(f); }; requestAnimationFrame(f); });
      await sleep(80); const keyAt = await p.evaluate(() => Math.round(performance.now())); await p.keyboard.press("Control+w"); await sleep(1500); // on purpose: reading the frames
      const fr = await p.evaluate(() => window.__r); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      let step = 0, addStep = 0, dip = 0, far = 0; const last = fr[fr.length - 1], first = fr[0];
      for (const f of fr) for (const [id, x] of Object.entries(f[1])) if (first[1][id] != null) far = Math.max(far, Math.abs(x - first[1][id]));
      // the frames after the key in which the closed tab is still drawn (it's the one missing at the end)
      const shut = Object.keys(first[1]).find((id) => last[1][id] == null), pressed = fr.findIndex((f) => f[0] >= keyAt);
      const stays = shut && pressed >= 0 ? fr.slice(pressed + 1).filter((f) => f[1][shut] != null).length : 0;
      const fewest = Math.min(Object.keys(first[1]).length, Object.keys(last[1]).length);
      for (let i = 1; i < fr.length; i++) {
        for (const [id, x] of Object.entries(fr[i][1])) if (fr[i - 1][1][id] != null) step = Math.max(step, Math.abs(x - fr[i - 1][1][id]));
        if (fr[i][2] != null && fr[i - 1][2] != null) addStep = Math.max(addStep, Math.abs(fr[i][2] - fr[i - 1][2]));
        if (Object.keys(fr[i][1]).length < fewest) dip++;
      }
      // + only ever moves one way (it doesn't come in and then go back out)
      const adds = fr.map((f) => f[2]).filter((x) => x != null); let dir = 0, turns = 0;
      for (let i = 1; i < adds.length; i++) { const d = Math.sign(adds[i] - adds[i - 1]); if (d && dir && d !== dir) turns++; if (d) dir = d; }
      res[`${W} ${pos} ${rate}x`] = { shown: k, "biggest tab step between drawn frames": step, "biggest + step": addStep, "frames with fewer tabs than before and after": dip, "times + turned back": turns, "frames the closed tab stays after the key": stays, "farthest a tab moves": far };
      await c.close();
    }
    check("1280 and 1440, the open tab first, middle or last on a full row, 1x and 4x: the closed tab goes in the first frame, the others wait while the next note draws, then glide (no tab or + step over 60px between drawn frames, 100px on a 4x computer; no tab moves more than one tab's width, 140px; + never turns back)", Object.entries(res).every(([k, r]) => r["frames the closed tab stays after the key"] <= 1 && r["farthest a tab moves"] <= 140 && r["biggest tab step between drawn frames"] <= (k.endsWith("4x") ? 100 : 60) && r["biggest + step"] <= (k.endsWith("4x") ? 100 : 60) && r["times + turned back"] === 0), res);
  });
  await part("review of ui1, third", async () => {
    // (review of 2090345) closing the open tab: the next note opens at once (0.1.26: 0.02s; 2090345: 0.26s at 1x, 0.55s at 4x,
    // the closed note left on screen with no tab), and keys typed straight after Ctrl+W never reach the closed note
    const res = {}, lost = {};
    for (const rate of [1, 4]) for (const W of [1024, 1440]) {
      const c = await b.newContext({ viewport: { width: W, height: 900 } }); const p = await c.newPage(); const cdp = await c.newCDPSession(p);
      p.on("pageerror", (e) => errs.push(`tab open ${W}: ` + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
      const rows = p.locator(".n-items .n-item"); const n = Math.min(6, await rows.count());
      for (let i = 0; i < n; i++) { await rows.nth(i).dblclick().catch(missed()); await calm(250); }
      await calm(600);
      const before = await p.evaluate(() => document.querySelector(".n-read textarea.nb-title")?.value ?? null);
      const word = `zq${W}x${rate}k`; // (each case types its own word)
      const shut = await p.evaluate(() => document.querySelector(".nb-top .nb-tab.on[data-tab], .nb-top .nb-tab[aria-selected=true][data-tab]")?.dataset.tab ?? null);
      // (the note's own editor, rich or Markdown, with the caret at its end)
      await p.evaluate(() => { const pm = document.querySelector(".n-read .ProseMirror"), ta = document.querySelector(".n-read .nb-plain .cm-content");
        if (pm) { pm.focus(); const r = document.createRange(); r.selectNodeContents(pm); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
        else if (ta) { ta.focus(); const r = document.createRange(); r.selectNodeContents(ta); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } }); await calm(300);
      const focused = await p.evaluate(() => !!document.activeElement?.closest?.(".n-read .ProseMirror, .n-read .nb-plain .cm-content"));
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      await p.evaluate(() => { window.__o = null; let k = 0; const sig = () => { const t = document.querySelector(".n-read textarea.nb-title")?.value ?? "", e = document.querySelector(".n-read .ProseMirror, .n-read .nb-plain .cm-content"); return t + "|" + (e ? (e.value ?? e.textContent).slice(0, 80) : ""); }; const was = sig();
        addEventListener("keydown", (e) => { if (e.key === "w" && (e.ctrlKey || e.metaKey)) k = e.timeStamp; }, { capture: true });
        // (the note on screen: its title and first words, as two notes can share a title)
        const f = (ts) => { const v = sig(); if (k && v !== was) { window.__o = Math.round(ts - k); return; } if (!k || ts - k < 3000) requestAnimationFrame(f); };
        requestAnimationFrame(f); });
      await p.keyboard.press("Control+w"); await p.keyboard.type(word, { delay: 15 }); const where = await p.evaluate(() => [document.activeElement?.className?.slice?.(0, 40), document.querySelector(".n-read textarea.nb-title")?.value]);
      await sleep(1500); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await calm(2500); await sleep(2000); // on purpose: the note is saved a moment after typing stops
      const ms = await p.evaluate(() => window.__o);
      const after = await p.evaluate(() => document.querySelector(".nb-top .nb-tab.on[data-tab]")?.dataset.tab ?? null);
      const ids = (await (await fetch(URL + "api/notebook")).json()).notes.map((x) => x.id);
      const data = await (await fetch(URL + "api/notebook/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: ids.slice(0, 200) }) })).json();
      const has = (x) => JSON.stringify(x ?? "").includes(word);
      const closed = data.notes.find((x) => x.id === shut);
      res[`${W} ${rate}x`] = { "ms to the next note": ms, before, shut, after, focused, where };
      lost[`${W} ${rate}x`] = { closedNote: shut, "typed keys in the closed note": !!(closed && has(closed)), "in other notes": data.notes.filter((x) => x.id !== shut && has(x)).map((x) => x.title) };
      await c.close();
    }
    check("1024 and 1440, 1x and 4x: closing the open tab, the next note is on screen within 120ms (0.1.26: 20ms)", Object.values(res).every((r) => r["ms to the next note"] != null && r["ms to the next note"] <= 120 && r.after && r.after !== r.shut), res);
    check("closing the open tab with Ctrl+W and typing at once: nothing typed goes into the closed note", Object.values(lost).every((r) => r.closedNote && !r["typed keys in the closed note"]) && Object.values(res).every((r) => r.focused), lost);
  });

  // ---- (ui1 part 3, consistency and layout audit) each of these failed on 7edfc67 ----
  await part("consistency and layout", async () => {
    const api = (p, body, method = "PUT") => fetch(URL + p, body ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}).then((r) => r.json());
    // C-6: on a computer every icon button in a bar is 36px and round, in a sidebar row 28px and round; the tab's ✕ 24px
    {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("icon sizes: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1000);
      await p.locator(".n-items .n-item").first().click(); await calm(900);
      const odd = await p.evaluate(() => { const out = [];
        const look = (sel, size, what) => { for (const e of document.querySelectorAll(sel)) { if (!e.getClientRects().length) continue; const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
          if (Math.abs(r.width - size) > 0.5 || Math.abs(r.height - size) > 0.5 || parseFloat(cs.borderRadius) < size / 2 - 0.5) out.push(`${what} ${e.getAttribute("aria-label") ?? ""} ${Math.round(r.width)}x${Math.round(r.height)} r${cs.borderRadius}`); } };
        look(".nb > .nb-top-side, .nb-top button.ib:not(.nb-tabs *, .nb-tab-x, .nb-tab-new, .nb-tabmore)", 36, "top bar");
        look(".nb.desk .n-rbar .ib", 36, "note bar"); look(".nb-lhead-d :is(.nb-lfold, .nb-ladd, .nb-sortbtn)", 36, "list header"); look(".nb-footbtn", 36, "foot");
        look(".nb-tab-x", 24, "tab close");
        return out; });
      check("1440: icon buttons: 36px round in every bar, the tab's ✕ 24px (the sidebar's arrows stay as in 0.1.25)", !odd.length, odd.slice(0, 8));
      await c.close();
    }
    // L-17: the Explorer's foot icons stand where the sidebar's do in Panels and Tree
    {
      const xs = {};
      for (const view of ["panel", "tree", "browse"]) {
        const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
        await p.addInitScript((v) => localStorage.setItem("notes:view", v), view);
        await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await calm(1000);
        xs[view] = await p.evaluate(() => [...document.querySelectorAll(".nb-footbtn")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.right > 0 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".nb-footbtn") === e; }).map((e) => Math.round(e.getBoundingClientRect().left)).join(","));
        await c.close();
      }
      check("1440: the sidebar foot's icons are in the same places in Panels, Tree and Explorer", xs.panel && xs.panel === xs.tree && xs.panel === xs.browse, xs);
    }
    // L-8: a phone's note menu takes at most 85% of the screen and scrolls inside, so there's always page above it
    for (const [W, H] of [[360, 780], [390, 844]]) {
      const c = await b.newContext({ viewport: { width: W, height: H }, isMobile: true, hasTouch: true }); const p = await c.newPage();
      p.on("pageerror", (e) => errs.push("note menu: " + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1000);
      await p.locator(".n-list .n-item", { hasText: "Long note" }).first().tap(); await calm(1000);
      await p.locator(".n-rbar [aria-label='More for this note']").first().tap(); await calm(700);
      const r = await p.evaluate(() => { const m = document.querySelector(".ctx"); if (!m) return null; const q = m.getBoundingClientRect(); return { top: Math.round(q.top), bottom: Math.round(q.bottom), h: innerHeight, scrolls: m.scrollHeight > m.clientHeight + 1, rows: [...m.querySelectorAll("button")].map((x) => Math.round(x.getBoundingClientRect().height)).filter((v, i, a) => a.indexOf(v) === i) }; });
      check(`${W}: the note's menu stops at 85% of the screen (page above it to tap), scrolls inside, rows 48px`, r && r.top >= r.h * 0.15 - 1 && r.bottom <= r.h + 1 && r.rows.every((v) => v === 48 || v < 44), r);
      await c.close();
    }
    // L-9: a phone: a wide table keeps whole words in its cells and scrolls sideways in its own box
    {
      const id = uid(), row = (k) => `<tr>${Array.from({ length: 6 }, (_, j) => `<td><p>${k}${j} wide content here</p></td>`).join("")}</tr>`;
      await api("api/notebook/note", { note: { id, title: "Wide table", body: `<table><tbody>${row("a")}${row("b")}</tbody></table>`, type: "rich", folder: null, pinned: false, at: Date.now(), created: Date.now() }, base: null });
      const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const p = await c.newPage();
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1000);
      await p.locator(".n-list .n-item", { hasText: "Wide table" }).first().tap(); await calm(1200);
      const r = await p.evaluate(() => { const w = document.querySelector(".nb-body .tableWrapper"), cell = document.querySelector(".nb-body td p"); if (!w || !cell) return null;
        const lh = parseFloat(getComputedStyle(cell).lineHeight) || 20; return { lines: Math.round(cell.getBoundingClientRect().height / lh), scrolls: w.scrollWidth > w.clientWidth + 1, inside: w.getBoundingClientRect().right <= innerWidth + 1 }; });
      check("390: a wide table keeps whole words in its cells (one line each) and scrolls sideways in its own box", r && r.lines === 1 && r.scrolls && r.inside, r);
      await c.close();
    }
    // L-7: with nothing in the list, the note area doesn't ask for a pick from it, and the list's empty state is one group
    {
      const fid = uid(); await api("api/notebook/folder", { id: fid, name: "Nothing in here", parent: null });
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await calm(1000);
      await p.locator(".n-nav button", { hasText: "Nothing in here" }).first().click(); await calm(900);
      const r = await p.evaluate(() => { const e = document.querySelector(".nb > .n-list .n-empty"), hello = document.querySelector(".nb-hello"); if (!e) return null;
        const kids = [...e.children].map((k) => k.getBoundingClientRect()); const span = Math.round(Math.max(...kids.map((k) => k.bottom)) - Math.min(...kids.map((k) => k.top)));
        return { span, pick: /from the list/.test(hello?.textContent ?? ""), helloButtons: hello?.querySelectorAll(".nb-hello-go button").length ?? 0 }; });
      check("1440: an empty folder: the list's empty state is one group (icon, words, buttons together) and the note area doesn't ask for a pick from the list", r && r.span < 160 && !r.pick && !r.helloButtons, r);
      await c.close();
    }
    // C-10: with Reduce transparency, the frosted bars are solid (the second copy of the recipe used to undo it)
    {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
      const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await calm(800);
      const fx = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--frost-fx").trim());
      check("Reduce transparency: the frosted bars have no blur and no see-through", fx === "none", fx);
      await c.close();
    }
  });
  // ---- (review of ui1b) each of these failed on 7edfc67, but the delete glide, which failed on 0.1.23 (7edfc67 was
  // already even on screen: its rare page-side reading was the check, not the app) ----
  // the Explorer's header beside a note, as in 0.1.23: the folder's name stays (cut only at its end), New folder, New note
  // and Sort all show, and no ⋮ shows while nothing is folded into it
  await part("the Explorer", async () => {
    const res = {};
    for (const [W, f] of [[1024, "Work"], [1440, "Work"], [1920, "Work"], [1440, "Household bills and papers"], [1920, "Household bills and papers"]]) {
      const c = await b.newContext({ viewport: { width: W, height: 860 } }); const p = await c.newPage();
      await p.addInitScript(() => localStorage.setItem("notes:view", "browse"));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await calm(1200);
      await p.locator(".nb-tile", { hasText: f }).first().click(); await calm(900);
      res[`${W} ${f}`] = await p.evaluate((f) => { const h = document.querySelector(".nb-lhead-d"), seen = (sel) => { const e = h.querySelector(sel); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden"; };
        const nm = h.querySelector(".nb-lname"), w = nm ? Math.round(nm.getBoundingClientRect().width) : 0, full = nm ? nm.scrollWidth : 0;
        const hr = h.getBoundingClientRect(), inside = [...h.querySelectorAll(".ib, .nb-sortbtn")].filter((e) => e.getClientRects().length).every((e) => { const r = e.getBoundingClientRect(); return r.left >= hr.left - 1 && r.right <= hr.right + 1; });
        const cur = (h.querySelector(".nb-lcrumb.cur") ?? nm)?.textContent.trim() ?? "";
        return { name: w, "name's full width": full, "is the folder": cur.startsWith(f.slice(0, 4)), "New folder": seen(".nb-lfold"), "New note": seen(".nb-ladd"), Sort: seen(".nb-sortbtn"), "⋮": seen(".nb-xmore") || seen(".nb-fmore"), inside }; }, f);
      await c.close();
    }
    check("Explorer beside a note, 1024-1920: the folder's name stays (at least 60px, cut only at its end), New folder, New note and Sort show, and no ⋮ while nothing is folded", Object.values(res).every((r) => r.name >= Math.min(60, r["name's full width"]) && r["is the folder"] && r["New folder"] && r["New note"] && r.Sort && !r["⋮"] && r.inside), res);
  });
  // the phone sidebar shuts as quickly as it did in 0.1.23 (from the tap to shut), fast at the start and easing out, but with
  // no big first frame: each frame moves less than the one before, the first under 30% of the way
  await part("phone sidebar shuts", async () => {
    const res = {};
    for (const [W, rate] of [[360, 1], [390, 1], [390, 4]]) {
      const c = await b.newContext({ viewport: { width: W, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); const p = await c.newPage();
      await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1500);
      const cdp = await c.newCDPSession(p);
      await p.locator(".nb > .n-list .nb-side-btn[aria-label='Folders']").first().tap(); await calm(1000);
      if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      const rec = p.evaluate(() => new Promise((res) => { const out = [], t0 = performance.now(); let tap = 0; addEventListener("pointerdown", () => (tap = performance.now()), { once: true, capture: true });
        const tick = (ts) => { const n = document.querySelector(".n-nav.nb-drawer"); const vis = n && getComputedStyle(n).display !== "none" && n.getBoundingClientRect().right > 0;
          out.push([ts, vis ? n.getBoundingClientRect().right : 0]); if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else res([out, tap]); }; requestAnimationFrame(tick); }));
      await sleep(40); await p.touchscreen.tap(W - 20, 400); const [f, tap] = await rec;
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await calm(400);
      const s0 = f.findIndex((x, i) => i && x[1] < f[0][1] - 0.5), e = f.findIndex((x, i) => i > s0 && x[1] <= 0.5);
      // the first frame as drawn (its share of the way); after it, each step per 60Hz frame by the frames' own clock
      const steps = []; for (let i = s0; s0 > 0 && i <= e; i++) steps.push(Math.round((f[i - 1][1] - f[i][1]) * (i === s0 ? 1 : 16.7 / Math.max(16.7, f[i][0] - f[i - 1][0]))));
      res[`${W} ${rate}x`] = { "tap to shut ms": e > 0 ? Math.round(f[e][0] - tap) : null, "slide ms": s0 > 0 && e > 0 ? Math.round(f[e][0] - f[s0 - 1][0]) : null, "first frame % of the way": Math.round((100 * (steps[0] ?? 999)) / f[0][1]), "each frame less than the last": steps.every((v, i) => i < 2 || v <= steps[i - 1] + 2), steps };
      await c.close();
    }
        // (0.1.23 slid for 150ms and shut 165ms after the tap; ui1b slid for 200ms. At 4x the tap itself takes longer on a busy
    // computer, so there the slide alone is timed)
    check("phone: the sidebar shuts as quickly as in 0.1.23 (slides for at most 170ms; tap to shut at most 185ms at 1x), easing out, first frame under 30% of the way", Object.entries(res).every(([k, r]) => r["slide ms"] != null && r["slide ms"] <= 170 && (k.endsWith("4x") || r["tap to shut ms"] <= 185) && r["first frame % of the way"] < 30 && r["each frame less than the last"]), res);
  });
  // the list of actions (Ctrl+P) keeps its dim; the search panel (Ctrl+K, and Ctrl+O) has none
  await part("dims", async () => {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
    const alpha = (sel) => p.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g) || []; return m.length > 3 ? +m[3] : m.length === 3 ? 1 : 0; }, sel);
    await p.keyboard.press("Control+p"); await calm(400); const sw = await alpha(".pal-catch"); await p.keyboard.press("Escape"); await calm(400);
    await p.keyboard.press("Control+k"); await calm(400); const sq = await alpha(".nb-spanel-catch"); await p.keyboard.press("Escape"); await calm(300);
    check("1440: the list of actions (Ctrl+P) dims the window behind it, the search panel (Ctrl+K) doesn't", sw != null && sw > 0.05 && sq != null && sq < 0.02, { "actions dim": sw, "search panel dim": sq });
    // (R) exactly two finders, each named for what it looks in: Ctrl+K and Ctrl+O open the same "Search notes, folders and tags"
    // (names and what's in the notes, and folders), Ctrl+F is "Find in this note", and the list of actions finds no notes
    const finders = {};
    for (const k of ["Control+k", "Control+o"]) { await p.keyboard.press(k); await calm(300); finders[k] = { panel: await p.locator(".nb-spanel").count(), label: await p.locator(".nb-spanel input").getAttribute("placeholder").catch(() => null) }; await p.keyboard.type("Work", { delay: 15 }); await calm(300); finders[k].folders = await p.locator(".nb-sres-h", { hasText: "Folders" }).count(); await p.keyboard.press("Escape"); await calm(300); }
    await p.keyboard.press("Control+p"); await calm(300); await p.keyboard.type("Shopping", { delay: 15 }); await calm(200); finders.actions = { notes: await p.locator(".pal-i").count(), placeholder: await p.locator(".pal input").getAttribute("placeholder") }; await p.keyboard.press("Escape"); await calm(300);
    await p.locator(".n-items .n-item").first().click(); await calm(700); await p.keyboard.press("Control+f"); await calm(400);
    finders.find = await p.locator(".nb-findbar input").first().getAttribute("placeholder").catch(() => null); await p.keyboard.press("Escape"); await calm(300);
    check("1440: two finders: Ctrl+K and Ctrl+O open the same Search notes, folders and tags (folders found too), Ctrl+F is Find in this note, and the actions list finds no notes", Object.entries(finders).every(([k, f]) => k === "actions" ? f.notes === 0 : k === "find" ? f === "Find in this note" : f.panel === 1 && f.label === "Search notes, folders and tags" && f.folders === 1), finders);
    await c.close();
  });
  // ---- (review of ui2-main, reviewer 3) each failed on c29a3b0 and passes now ----
  // 4. the quick switcher's dim is 18% in dark too (it was 32%), as in light and as before 0.1.23
  for (const mode of ["light", "dark"]) await part(`quick switcher dim ${mode}`, async () => {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
    await p.addInitScript((m) => localStorage.setItem("notes:theme", JSON.stringify({ mode: m })), mode);
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1100);
    await p.keyboard.press("Control+p"); await calm(400); // (R's decision 17: Ctrl+O is the search now; the actions list keeps the dim)
    const a = await p.evaluate(() => { const e = document.querySelector(".pal-catch"); if (!e) return null; const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g) || []; return m.length > 3 ? +m[3] : null; });
    await p.keyboard.press("Escape"); await calm(300);
    check(`1440 ${mode}: the actions list's dim (as the quick switcher's was) is 18%, the same in light and dark`, a != null && Math.abs(a - 0.18) < 0.015, { dim: a });
    await c.close();
  });
  // 5. Explorer at 900 wide: the open folder's name keeps its first letters (whole when it fits) and ends in "…" in its
  // own box when it's cut; every button inside the pane; New note, when it gives way, is in the ⋮
  await part("Explorer at 900", async () => {
    const c = await b.newContext({ viewport: { width: 900, height: 800 } }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1000);
    await p.locator("button[data-tip^='Explorer']").first().click().catch(missed()); await calm(800);
    const res = {};
    for (const path of [["Work"], ["Household bills and papers"]]) {
      for (const x of path) { await p.locator(".nb-tile", { hasText: x }).first().click().catch(missed()); await calm(700); }
      res[path.at(-1)] = await p.evaluate(() => { const h = document.querySelector(".nb-lhead-d"), cur = h?.querySelector(".nb-lcrumb.cur"), nav = h?.querySelector(".nb-lpath"); if (!cur) return null;
        const pane = document.querySelector(".n-list").getBoundingClientRect(), cr = cur.getBoundingClientRect(), nr = nav.getBoundingClientRect(), cs = getComputedStyle(cur);
        const shown = Math.min(cr.right, nr.right) - cr.left - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return { whole: cur.scrollWidth <= cur.clientWidth + 1 && cr.right <= nr.right + 1, ellipsis: cs.textOverflow === "ellipsis" && cr.right <= nr.right + 1, shown: Math.round(shown),
          inside: [...h.querySelectorAll("button")].filter((e) => e.getClientRects().length).every((e) => { const r = e.getBoundingClientRect(); return r.left >= pane.left - 1 && r.right <= pane.right + 1; }),
          add: !!h.querySelector(".nb-ladd")?.getClientRects().length };
      });
      if (res[path.at(-1)] && !res[path.at(-1)].add) { await p.locator(".nb-lhead-d .nb-xmore").click().catch(missed()); await calm(400); res[path.at(-1)].inMenu = (await p.locator(".ctx [role=menuitem]", { hasText: /^New note/ }).count()) > 0; await p.keyboard.press("Escape"); await calm(300); }
      await p.locator("button[data-tip^='Explorer']").first().click().catch(missed()); await calm(300); for (let k = 0; k < 3; k++) await p.keyboard.press("Alt+ArrowUp"); await calm(600);
    }
    const ok = Object.values(res).every((r) => r && r.inside && (r.whole || (r.ellipsis && r.shown >= 30)) && (r.add || r.inMenu));
    check("900: Explorer keeps the folder's name (whole, or its first letters and \"…\"), every button inside the pane, New note in ⋮ when it gives way", ok && res.Work.whole, res);
    await c.close();
  });
  // Explorer's count line shows where 0.1.25 showed it, and not where it didn't (at 1024 the folder alone: no count)
  await part("Explorer count line", async () => {
    const got = {};
    for (const W of [1024, 1440]) {
      const c = await b.newContext({ viewport: { width: W, height: 800 } }); const p = await c.newPage();
      await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1000);
      await p.locator("button[data-tip^='Explorer']").first().click().catch(missed()); await calm(800);
      await p.locator(".nb-tile", { hasText: "Work" }).first().click().catch(missed()); await calm(800);
      got[W] = await p.evaluate(() => !!document.querySelector(".nb-lhead-d .nb-count")?.getClientRects().length);
      await c.close();
    }
    check("Explorer in Work: no count line at 1024 (as in 0.1.25), the count at 1440", got[1024] === false && got[1440] === true, got);
  });
  // (R) find in the note on a phone: a button in the note's bar, a one-line box under the bar (Match case and Replace
  // on the line its first button shows); nothing in the note moves; the match being shown is never under the box
  for (const [W, H] of [[360, 760], [390, 844]]) await part(`find on a phone ${W}`, async () => {
    const c = await b.newContext({ viewport: { width: W, height: H }, isMobile: true, hasTouch: true }); const p = await c.newPage();
    p.on("pageerror", (e) => errs.push(`phone find ${W}: ` + e.message));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1000);
    await p.locator(".n-items .n-item", { hasText: "Long note" }).first().tap().catch(missed()); await calm(1000);
    const before = await p.evaluate(() => [".nb > .n-read .nb-title", ".nb > .n-read .nb-body p", ".n-rbar"].map((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? [r.left, r.top, r.width].map(Math.round).join(",") : null; }).join("|"));
    await p.locator(".nb-findbtn").tap().catch(missed()); await calm(600); await p.keyboard.type("the", { delay: 30 }); await calm(700);
    const g = await p.evaluate(() => { const f = document.querySelector(".nb-findbar"), bar = document.querySelector(".n-rbar"), m = document.querySelector(".nb-find-on"); if (!f) return null; const r = f.getBoundingClientRect(), b = bar.getBoundingClientRect(), a = m?.getBoundingClientRect();
      return { h: Math.round(r.height), l: Math.round(r.left), r: Math.round(innerWidth - r.right), gap: Math.round(r.top - b.bottom), under: !!a && a.bottom > r.top && a.top < r.bottom, taps: [...f.querySelectorAll("button, .nb-find-in")].filter((e) => e.getClientRects().length).map((e) => Math.round(e.getBoundingClientRect().height)), n: f.querySelector(".nb-find-n")?.textContent }; });
    const still = await p.evaluate(() => [".nb > .n-read .nb-title", ".nb > .n-read .nb-body p", ".n-rbar"].map((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? [r.left, r.top, r.width].map(Math.round).join(",") : null; }).join("|"));
    await p.locator(".nb-findbar .nb-find-tog").tap().catch(missed()); await calm(400);
    const more = await p.evaluate(() => [...document.querySelectorAll(".nb-findbar button, .nb-findbar input")].map((e) => e.getAttribute("aria-label") || e.textContent.trim()));
    await p.locator(".nb-findbar button[aria-label='Close find']").tap().catch(missed()); await calm(500);
    const gone = !(await p.locator(".nb-findbar").count());
    // (review of ui3: the note glides down out from under the box, its title never under it; checked frame by frame below)
    check(`${W} phone: the find button opens a one-line box under the bar (44px taps), the bar doesn't move, the match shown isn't under it`, !!g && g.h <= 64 && g.l === 8 && g.r === 8 && g.gap >= 0 && g.gap <= 8 && !g.under && g.taps.every((t) => t >= 44) && g.n === "1 of 80" && still.split("|")[2] === before.split("|")[2], { g, before, still });
    check(`${W} phone: its first button shows Match case and Replace; × closes it`, more.includes("Match case") && more.includes("Replace with") && gone, { more, gone });
    await c.close();
  });
  // 2. a phone's search chips (Everywhere, Titles only): a 44px tap, though their row scrolls sideways and their words
  // can be cut; the chips themselves don't move
  await part("a phone's search chips", async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const p = await c.newPage();
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1000);
    await p.locator(".nb-listmore[aria-label^='Search notes']").first().tap().catch(missed()); await calm(600); await p.keyboard.type("note", { delay: 30 }); await calm(900);
    const taps = await p.evaluate(() => [...document.querySelectorAll(".nb-qscope > button")].filter((e) => e.getClientRects().length).map((e) => {
      const r = e.getBoundingClientRect(), x = r.left + r.width / 2, hit = (y) => { const t = document.elementFromPoint(x, y); return !!t && (t === e || e.contains(t)); };
      return { t: e.textContent.trim(), h: Math.round(r.height), top: Math.round(r.top), above: hit(r.top - 5.5), below: hit(r.bottom + 5.5) }; }));
    check("390: the search chips take a 44px tap (6px above and below them), drawn where they were", taps.length >= 2 && taps.every((x) => x.above && x.below && x.h === 32), taps);
    await c.close();
  });
  // 1 and 3. on a slow machine right after start: Version history (a phone) rises at its full height, and Files and
  // Recently deleted (a computer) open as quickly as in 0.1.25: their code is fetched before they're asked for
  await part("slow machine after start", async () => {
    const slow = async (opts) => { const c = await b.newContext(opts); const p = await c.newPage(); const cdp = await c.newCDPSession(p);
      await cdp.send("Network.enable"); await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 1.5e6 / 8 * 10, uploadThroughput: 1e6 });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); return { c, p }; };
    const res = {};
    {
      const { c, p } = await slow({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      // (as soon as the list shows: no waiting for the page to go quiet, which would let it fetch everything first)
      await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li", { timeout: 60000 }); await sleep(150);
      await p.locator(".n-items .n-item", { hasText: "History note" }).first().tap().catch(missed()); await sleep(600); // on purpose: no settling, as early as the review opened it
      await p.locator("[aria-label='More for this note']").first().tap().catch(missed()); await sleep(400); // on purpose: no settling, as early as the review opened it
      await p.evaluate(() => { window.__vh = []; const t = performance.now(); const tick = () => { const e = document.querySelector(".set-catch > .vh"); if (e) { const r = e.getBoundingClientRect(); window.__vh.push([Math.round(r.top), Math.round(r.height)]); } if (performance.now() - t < 1500) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      await p.locator(".ctx [role=menuitem]", { hasText: "Version history" }).first().click().catch(missed()); await sleep(1800); // on purpose: no settling, as early as the review opened it
      // (while it rises: up to the frame its top stops moving; its list coming in later may make it taller, as in 0.1.25)
      const hs = await p.evaluate(() => window.__vh); const stop = hs.findIndex((f, i) => i > 2 && Math.abs(f[0] - hs[i - 1][0]) <= 1 && Math.abs(hs[i - 1][0] - hs[i - 2][0]) <= 1);
      const rise = hs.slice(0, stop > 0 ? stop : hs.length).map((f) => f[1]);
      res.versions = { "height while rising": [...new Set(rise)], frames: rise.length };
      await c.close();
    }
    for (const what of ["Files", "Recently deleted"]) {
      const { c, p } = await slow({ viewport: { width: 1440, height: 900 } });
      const t0 = Date.now(); await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li", { timeout: 60000 });
      await calm(Math.max(0, 4300 - (Date.now() - t0)));
      const fetched = await p.evaluate((w) => performance.getEntriesByType("resource").some((e) => new RegExp(w === "Files" ? "FileBrowser-" : "RecentlyDeleted-").test(e.name)), what);
      await p.evaluate(() => { window.__w = null; const t = performance.now(); const tick = () => { if (document.querySelector(".fb, .rd")) { window.__w = Math.round(performance.now() - t); return; } if (performance.now() - t < 3000) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      await p.locator(`button[aria-label^='${what}']:visible`).first().click().catch(missed()); await calm(1500);
      res[what] = { "fetched before the click": fetched, "first frame after the click ms": await p.evaluate(() => window.__w) };
      await c.close();
    }
    check("slow machine, right after start: Version history rises at its full height (one height all the way up); Files and Recently deleted are fetched before they're asked for and open within 450ms",
      res.versions.frames > 2 && res.versions["height while rising"].length === 1 && res.versions["height while rising"][0] >= 200 && ["Files", "Recently deleted"].every((w) => res[w]["fetched before the click"] && res[w]["first frame after the click ms"] != null && res[w]["first frame after the click ms"] <= 450), res);
  });
  // (review of ui2-main) the early fetching of Files, Recently deleted and Version history never lands while you use the app:
  // on a slow computer (4x) the mouse moves about the list for 3s from the moment it shows; none of the three is read in
  // that time (on 864722b they were read 1s after start, whatever you were doing: a view switch clicked then waited 0.4s
  // more), and all three are read within a few seconds once the mouse is still
  await part("early fetching", async () => {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage(); const cdp = await c.newCDPSession(p);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); await p.addInitScript(() => performance.setResourceTimingBufferSize(5000));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li", { timeout: 60000 }); const shown = await p.evaluate(() => performance.now());
    for (let k = 0; k < 20; k++) { await p.mouse.move(350 + (k % 5) * 30, 150 + (k % 7) * 60, { steps: 2 }); await sleep(150); } // on purpose: a hand on the mouse
    const lastMove = await p.evaluate(() => performance.now()); await sleep(5000); // on purpose: the mouse is still
    const reads = await p.evaluate(() => performance.getEntriesByType("resource").filter((e) => /assets\/(FileBrowser|RecentlyDeleted|VersionHistory)-[^/]*\.js$/.test(e.name)).map((e) => [e.name.split("/").pop().split("-")[0], Math.round(e.startTime)]));
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await c.close();
    // (the first reading of each is the page's own early download in the background, at start; the second is the reading of the code)
    const later = reads.filter((r) => r[1] > shown - 50);
    const during = later.filter((r) => r[1] <= lastMove + 200), after = new Set(later.filter((r) => r[1] > lastMove).map((r) => r[0]));
    check("1440 at 4x: Files, Recently deleted and Version history aren't read while the mouse is moving after start, and are once it's still", during.length === 0 && ["FileBrowser", "RecentlyDeleted", "VersionHistory"].every((n) => after.has(n)), { "while moving (ms from start)": during, "after it stopped": [...after], "moving from–to": [Math.round(shown), Math.round(lastMove)] });
  });
  // (review of a3a8fa7) a quick flick on a slow phone (360, 4x): 60px in about 45ms toward its edge closes the open sidebar,
  // and catches it while it's still sliding open. The flick's speed is read from the touch's own times (on a slow phone the
  // moves reach the code late and bunched: a3a8fa7 read them as slow, 1 in 25 closed; 0.1.25 13 in 25). What it finds is
  // listed; the sidebar is shut or open at the end of each try, never stuck part way
  await part("quick flick", async () => {
    const w = 360, h = 640, TRIES = +(process.env.FLICKS ?? 10), got = {};
    for (const rate of [1, 4]) {
      const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }); const p = await c.newPage(); const cdp = await c.newCDPSession(p);
      p.on("pageerror", (e) => errs.push(`flick ${rate}x: ` + e.message));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1500);
      if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      const dw = () => p.evaluate(() => document.querySelector(".n-nav.nb-drawer")?.offsetWidth ?? 300);
      const shown = () => p.evaluate(() => { const d = document.querySelector(".n-nav.nb-drawer"); return !!d && getComputedStyle(d).display !== "none"; });
      const part = () => p.evaluate(() => { const d = document.querySelector(".n-nav.nb-drawer"); if (!d || getComputedStyle(d).display === "none") return 0; const r = d.getBoundingClientRect(); return Math.round((r.right / r.width) * 100) / 100; });
      // (the finger's own times go with its touches: 60px in 45ms, a move every 15ms, as a real finger does, however late
      // the slowed page gets them; without them the test's own finger slowed down at 4x, its "45ms" taking 150-200ms)
      const flick = async () => { const x0 = Math.round((await dw()) * 0.6), t0 = Date.now() / 1000; const t = (type, x, ms) => cdp.send("Input.dispatchTouchEvent", { type, timestamp: t0 + ms / 1000, touchPoints: type === "touchEnd" ? [] : [{ x, y: h / 2 }] });
        await t("touchStart", x0, 0); for (let i = 1; i <= 3; i++) { await sleep(15); await t("touchMove", x0 - 20 * i, 15 * i); } await t("touchEnd", 0, 50); }; // on purpose: a quick flick, 60px in 45ms
      const btn = () => p.locator(".n-lhead .nb-side-btn[aria-label=Folders]").tap({ timeout: 5000 }).catch(missed());
      let open = 0, sliding = 0; const stuck = [];
      for (let k = 0; k < TRIES; k++) {
        if (!(await shown())) { await btn(); await calm(900); }
        await flick(); await calm(900); if (!(await shown())) open++; else { const pt = await part(); if (pt > 0 && pt < 0.98) stuck.push(pt); await p.touchscreen.tap(w - 16, h / 2); await calm(800); }
        await btn(); await sleep(k % 2 ? 200 : 120); // on purpose: the flick lands while it's still sliding open
        await flick(); await calm(900); if (!(await shown())) sliding++; else { const pt = await part(); if (pt > 0 && pt < 0.98) stuck.push(pt); await p.touchscreen.tap(w - 16, h / 2); await calm(800); }
      }
      got[`${rate}x`] = { "closed when open": `${open} of ${TRIES}`, "caught while sliding open": `${sliding} of ${TRIES}`, "left part way": stuck };
      got[`${rate}x`].ok = open === TRIES && sliding === TRIES;
      got[`${rate}x`].ok &&= !stuck.length;
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await c.close();
    }
    check("360 phone: a quick flick (60px in 45ms) closes the open sidebar and catches it while it slides open, every time, at 1x and on a phone slowed 4x", got["1x"].ok && got["4x"].ok, got);
  });
  // deleting a note: the browser's own record of its frames (a trace) gives when the screen first changes after the click
  // (0.1.23: 150-320ms, the rows' places read one by one), and the row below is read in each frame by that frame's own clock,
  // so a reading that lands late over a skipped frame doesn't look like a jump the screen never showed. The frames the
  // browser drops are written down too: on this test computer they vary from run to run on every build
  await part("deleting, frame by frame", async () => {
    const res = [], retried = [];
    for (const rate of [1, 4]) {
      const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage(); const cdp = await c.newCDPSession(p);
      await p.goto(URL + "?e2e"); await p.waitForSelector(".n-items > li"); await calm(1200);
      for (let r = 0; r < 3; r++) {
        // (review) a run over its limit is taken once more, as the other timing checks do after a stall: at the end of a full
        // run the gate's own notebook is large, and one 4x run in two went 511-607ms while the glide stayed even
        for (let tryN = 0; tryN < 2; tryN++) {
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
          // two notes of its own, made on the server (so neither is open in a tab), the older one deleted: the rows below it
          // glide, and nothing the other checks use is deleted
          for (const k of [0, 1]) await fetch(URL + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id: uid(), title: `Glide row ${rate}-${r}${tryN ? "b" : ""}-${k}`, body: "", type: "plain", folder: null, pinned: false, at: Date.now() + k, created: Date.now() + k }, base: 0 }) });
          await p.reload(); await p.locator(".n-items > li", { hasText: `Glide row ${rate}-${r}${tryN ? "b" : ""}-1` }).first().waitFor(); await calm(6000);
          if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
          await p.locator(".n-items > li", { hasText: `Glide row ${rate}-${r}${tryN ? "b" : ""}-0` }).first().click({ button: "right" }); await calm(700);
          // and where the row below it is in each frame, by the frame's own clock
          await p.evaluate((t) => { const all = [...document.querySelector(".n-items").children], at = all.findIndex((e) => e.textContent.includes(t)); const row = all[at + 1]; window.__g = []; const t0 = performance.now();
            const tick = (ts) => { window.__g.push([ts, row.getBoundingClientRect().top]); if (performance.now() - t0 < 1600) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }, `Glide row ${rate}-${r}${tryN ? "b" : ""}-0`);
          await b.startTracing(p, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline.frame"] });
          await p.getByRole("menuitem", { name: /^(Delete|Unlink) note/ }).click(); await sleep(rate > 1 ? 1400 : 700);
          const g = await p.evaluate(() => window.__g); let speed = 0; for (let i = 1; i < g.length; i++) speed = Math.max(speed, (Math.abs(g[i][1] - g[i - 1][1]) * 16.7) / Math.max(16.7, g[i][0] - g[i - 1][0]));
          const ev = JSON.parse((await b.stopTracing()).toString()).traceEvents;
          const clicks = ev.filter((e) => e.name === "EventDispatch" && e.ph === "X" && e.args?.data?.type === "click"), t0 = clicks.length ? Math.min(...clicks.map((e) => e.ts)) : 0;
          const click = clicks.length ? Math.round(Math.max(...clicks.map((e) => e.dur)) / 1000) : null;
          const fr = ev.filter((e) => /^(BeginFrame|DrawFrame|DroppedFrame)$/.test(e.name)).map((e) => [e.name, (e.ts - t0) / 1000]).sort((x, y) => x[1] - y[1]);
          const first = fr.find((x) => x[0] === "DrawFrame" && x[1] > 0)?.[1] ?? 0, win = fr.filter((x) => x[1] >= first && x[1] <= first + 260);
          res.push({ cpu: `${rate}x`, "click ms": click, "first frame after the click ms": first ? Math.round(first) : null, "refreshes": win.filter((x) => x[0] === "BeginFrame").length, "frames drawn": win.filter((x) => x[0] === "DrawFrame").length, dropped: win.filter((x) => x[0] === "DroppedFrame").length, "biggest step per 60Hz frame": Math.round(speed), travel: Math.round(Math.abs(g[0][1] - g.at(-1)[1])) });
          await p.keyboard.press("Escape").catch(missed()); await calm(400);
          const last = res.at(-1);
          if (tryN === 0 && !(last["first frame after the click ms"] != null && last["first frame after the click ms"] <= (rate > 1 ? 450 : 130))) { last.retried = true; retried.push(last); res.pop(); continue; }
          break;
        }
      }
      await c.close();
    }
    check("1440, 3 runs at 1x and 3 at 4x (a slow try taken once more): deleting a note, the screen changes within 130ms (450ms at 4x) and the rows below glide evenly by the frames' own clock", res.every((r) => r["first frame after the click ms"] != null && r["first frame after the click ms"] <= (r.cpu === "4x" ? 450 : 130) && r.refreshes >= 12 && r.travel > 40 && r["biggest step per 60Hz frame"] <= 24), { runs: res, "taken again after a slow try": retried });
  });

  // ---- (ui1 part 4, best practice and accessibility) each of these failed on 8f24bdd ----
  await part("accessibility", async () => {
    // P-H2: the first load's main script stays small (the editor, Files, Recently deleted and Version history come later)
    const html = await (await fetch(URL)).text(), js = [...html.matchAll(/src="([^"]*index-[^"]+\.js)"/g)].map((m) => m[1])[0];
    const size = js ? (await (await fetch(new globalThis.URL(js, URL))).arrayBuffer()).byteLength : null;
    check("the first load's main script is under 700 KB (the editor and the pages from the foot come after)", size && size < 700_000, size);
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
    p.on("pageerror", (e) => errs.push("a11y: " + e.message));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb .n-item"); await calm(1000);
    // A-14, A-23: a main landmark and a heading; the window's title names the open note
    await p.locator(".n-items .n-item", { hasText: "Long note" }).first().click(); await calm(900);
    const marks = await p.evaluate(() => ({ main: !!document.querySelector("[role=main], main"), h1: !!document.querySelector("h1"), title: document.title, live: !!document.querySelector(".nb [role=status][aria-live]") }));
    check("1440: the page has a main landmark, a heading and a live status for saving, and its title names the open note", marks.main && marks.h1 && marks.live && /Long note/.test(marks.title), marks);
    // A-5: the resize handles say their width
    const sep = await p.evaluate(() => [...document.querySelectorAll("[role=separator]")].filter((e) => e.getClientRects().length).map((e) => [e.getAttribute("aria-valuenow"), e.getAttribute("aria-valuemin"), e.getAttribute("aria-valuemax")]));
    check("1440: the resize handles say their width (now, least and most)", sep.length && sep.every((v) => v.every((x) => x != null && x !== "")), sep);
    // A-10: a pop-up with Undo holds while it's pointed at
    await p.locator(".n-items .n-item", { hasText: "Note 7" }).first().click({ button: "right" }); await calm(500);
    await p.getByRole("menuitem", { name: /^Delete note/ }).click().catch(missed()); await calm(600);
    const t = p.locator(".toast", { hasText: "Note 7" });
    if (await t.count()) { await t.hover(); await calm(8500); }
    const held = (await t.count()) ? await t.isVisible() : false; // gone: it went while pointed at
    check("1440: a notice with Undo stays while the pointer is on it", held === true, held);
    await c.close();
    // A-7: a phone's Settings page has a name
    const c2 = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const p2 = await c2.newPage();
    await p2.goto(URL + "?e2e"); await p2.waitForSelector(".nb .n-item"); await calm(1000);
    await p2.evaluate(() => window.dispatchEvent(new CustomEvent("notes:settings", { detail: "about" })));
    await p2.locator(".nb-side-btn:visible").first().tap().catch(missed()); await calm(600);
    await p2.locator(".n-nav button", { hasText: "Settings" }).first().tap().catch(missed()); await calm(900);
    await p2.locator(".set button", { hasText: "Backup" }).first().tap().catch(missed()); await calm(700);
    const name = await p2.evaluate(() => { const d = document.querySelector(".set[role=dialog]"); if (!d) return null; const by = d.getAttribute("aria-labelledby"); return d.getAttribute("aria-label") || (by && document.getElementById(by)?.textContent) || ""; });
    check("390: a Settings page on a phone has a name", !!name && /Backup/.test(name), name);
    await c2.close();
  });
  await b.close();
  const failed = Object.entries(results).filter(([, v]) => v !== "ok");
  if (!did) { console.log("no part has that name"); process.exit(1); }
  console.log(`${did} of ${parts} parts, ${Object.keys(results).length} checks, ${failed.length} failed`);
  for (const [k, v] of failed) console.log(`FAIL ${k} ${v}`);
  if (settleCapped) console.log(`(${settleCapped} waits ran to their limit: a page kept busy)`);
  if (errs.length) console.log("page errors:\n" + errs.join("\n"));
  process.exit(failed.length || errs.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
