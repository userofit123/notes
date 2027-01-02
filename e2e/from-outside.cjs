// What reaches Notes from other apps on a phone, and signing in again, in a real browser with the built app and servers
// of its own. The Android app's own side (NotesSharePlugin) is played by this script: a file that takes long is said,
// one that can't be opened says why, a shared file of text is offered as a note. And a sign-in that ended and came back
// leaves nothing of the screen before it listening. Several wait for each other, and all of them for the lock screen. Fails (exit 1) on any failed check or page error.
//   node e2e/from-outside.cjs [screenshot dir]      (the app built in dist/; NOTES_ROOT=<folder> for another copy)
const { chromium, devices } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = process.env.NOTES_ROOT ?? path.resolve(__dirname, ".."), out = process.argv[2];
const results = {}, errs = [], kids = [], dirs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 600); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function serve(AUTH) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-outside-")), port = 21000 + Math.floor(Math.random() * 9000), url = `http://localhost:${port}/`;
  dirs.push(data);
  kids.push(spawn(process.execPath, [path.join(ROOT, "server/index.js")], { env: { ...process.env, AUTH, DATA_DIR: data, PORT: String(port), WEB_DIR: path.join(ROOT, "dist") }, stdio: "ignore" }));
  for (let i = 0; i < 80; i++) { try { if ((await fetch(url)).ok) break; } catch { /* not yet */ } await sleep(100); }
  return url;
}
const watched = (p) => { p.setDefaultTimeout(10000); p.on("pageerror", (e) => errs.push(e.message)); return p; };

(async () => {
  const b = await chromium.launch();
  // ---- signing in again ----
  const withAuth = await serve("on"), c = await b.newContext({ viewport: { width: 1280, height: 800 } }), p = watched(await c.newPage());
  await p.addInitScript(() => {
    const live = (window.live = new Map()), { addEventListener: add, removeEventListener: drop } = EventTarget.prototype;
    const key = (t, o) => `${t} ${typeof o === "boolean" ? o : !!o?.capture}`, of = (x) => (x === window || x == null ? "window" : x === document ? "document" : x === document.fonts ? "fonts" : x === window.visualViewport ? "view" : null);
    EventTarget.prototype.addEventListener = function (t, f, o) { const w = of(this); if (w && f && !o?.once && !o?.signal) { const k = `${w} ${key(t, o)}`; if (!live.has(k)) live.set(k, new Set()); live.get(k).add(f); } return add.call(this, t, f, o); };
    EventTarget.prototype.removeEventListener = function (t, f, o) { const w = of(this); if (w) live.get(`${w} ${key(t, o)}`)?.delete(f); return drop.call(this, t, f, o); };
    window.counts = () => Object.fromEntries([...live].map(([k, s]) => [k, s.size]));
  });
  const pass = `${Math.random()}Aa!${Math.random()}`;
  await p.goto(withAuth); await p.evaluate(async (password) => { await fetch("api/auth/setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "someone", password }) }); }, pass);
  const signIn = async () => { await p.locator("input[autocomplete=username]").fill("someone"); await p.locator("input[type=password]").first().fill(pass); await p.keyboard.press("Enter"); await p.waitForSelector(".nb"); await sleep(2500); };
  await c.clearCookies(); await p.reload(); await p.waitForSelector("input[autocomplete=username]"); await signIn();
  const again = async () => { await c.clearCookies(); await p.evaluate((k) => { window.__same = true; localStorage.removeItem(k); }, "notes:token"); await p.keyboard.press("n"); await p.keyboard.type("words"); await p.waitForSelector("input[autocomplete=username]", { timeout: 30000 }); await sleep(600); await signIn(); };
  await again(); const first = await p.evaluate(() => window.counts()); // (what loads only once has loaded)
  await again(); await again();
  const now = await p.evaluate(() => window.counts()), more = Object.entries(now).filter(([k, n]) => n > (first[k] ?? 0)).map(([k, n]) => `${k}: ${first[k] ?? 0} to ${n}`);
  check("the page wasn't loaded again", await p.evaluate(() => window.__same === true), null);
  check("signing in again leaves nothing of the screen before it listening", !more.length, more);
  await c.close();

  // ---- from other apps ----
  const url = await serve("off"), PHONE = { ...devices["Pixel 7"], colorScheme: "light" }, WIDE = { viewport: { width: 1280, height: 800 }, colorScheme: "dark" };
  const part = async (name, f) => { try { await f(); } catch (e) { results[name + ": ran to its end"] = "FAILED " + String(e.message).slice(0, 300); } };
  const text = (name, words) => ({ name, type: "text/plain", data: Buffer.from(words).toString("base64") });
  const book = (title) => `<?xml version="1.0"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><book-title>${title}</book-title></title-info></description><body><section><p>Words of ${title}</p></section></body></FictionBook>`;
  const phoneApp = async (opts) => {
    const p = watched(await (await b.newContext({ ...opts, serviceWorkers: "block" })).newPage());
    // (only this one plugin: core/androidApp.js, which asks first, leaves the page the web version)
    await p.addInitScript(() => { let asked = 0; window.taken = []; window.Capacitor = { convertFileSrc: (f) => `/__file/${f}`, getPlatform: () => (asked++ ? "android" : "web"), Plugins: { NotesShare: { addListener: (_, f) => { window.tell = f; }, taken: async ({ id }) => { window.taken.push(id); } } } }; });
    await p.route("**/__file/*", async (r) => { await sleep(300); await r.fulfill({ contentType: "application/octet-stream", body: book(decodeURIComponent(r.request().url().split("/").pop())) }); });
    await p.goto(url); await p.waitForSelector(".nb"); await sleep(800);
    return p;
  };
  const tell = (p, x) => p.evaluate((i) => window.tell(i), x), toasts = (p) => p.locator(".toast").allInnerTexts(), taken = (p) => p.evaluate(() => window.taken);
  const words = (id, name, t) => ({ kind: "share", id, pictures: [], skipped: 0, texts: [text(name, t)] });
  const opened = (id, name) => ({ kind: "open", id, files: [{ id, name: name + ".fb2", type: "", path: name }] });
  for (const [name, opts] of [["phone", PHONE], ["wide", WIDE]]) await part(name, async () => {
    const p = await phoneApp(opts), shot = (n) => (out ? p.screenshot({ path: path.join(out, `${name}-${n}.png`) }) : null);
    await tell(p, { kind: "coming", id: 1, name: "Big comic.cbz" }); await sleep(300);
    const early = await toasts(p); await sleep(1200);
    const late = await toasts(p); await shot("opening");
    check(`${name}: a file that takes long is said, not one that is there at once`, !early.length && late.length === 1 && late[0].includes("Opening “Big comic.cbz”…"), { early, late });
    const turning = () => p.evaluate(() => { const t = document.querySelector(".toast"), s = t?.querySelector(".t-ic.spin svg"); if (!s) return null; const c = getComputedStyle(s), i = s.getBoundingClientRect(), w = t.querySelector(".t-txt").getBoundingClientRect(); return { does: c.animationName, on: c.animationIterationCount, size: s.clientWidth || i.width, middle: Math.round(Math.abs(i.top + i.height / 2 - (w.top + w.height / 2))), gap: Math.round(w.left - t.querySelector(".t-ic").getBoundingClientRect().right), left: Math.round(t.querySelector(".t-ic").getBoundingClientRect().left - t.getBoundingClientRect().left) }; });
    const moving = await turning(); await p.emulateMedia({ reducedMotion: "reduce" }); const calm = await turning(); await p.emulateMedia({ reducedMotion: null });
    if (out) console.log("     " + name + " spinner " + JSON.stringify(moving));
    check(`${name}: what is going on turns, and only fades with reduced motion`, moving?.does === "spin" && calm?.does === "breathe" && calm.on === "infinite" && moving.middle <= 1, { moving, calm });
    await tell(p, { kind: "failed", id: 1, name: "Big comic.cbz", why: "It's larger than 500 MB." }); await sleep(700);
    const no = await toasts(p); await shot("failed");
    check(`${name}: one that can't be opened says why, and isn't opening any more`, no.length === 1 && no[0].includes("Couldn't open “Big comic.cbz”") && no[0].includes("larger than 500 MB"), no);
    // two shared one after the other: each gets its turn, with its own name
    const ss = async () => ({ title: await p.locator(".ss-title").last().inputValue(), text: await p.locator(".ss-text").last().innerText() });
    await tell(p, { kind: "coming", id: 2 });
    await tell(p, { ...words(2, "Shopping list.txt", "Milk\ncafé"), skipped: 1 });
    await tell(p, words(3, "Second.txt", "Later words"));
    await p.waitForSelector(".ss"); await sleep(600);
    const one = await ss(), skip = await p.locator(".ss-skip").innerText(); await shot("text-file");
    check(`${name}: a shared file of text is offered as a note, with its name`, one.title === "Shopping list" && one.text === "Milk\ncafé" && /text up to 1 MB and up to 10 pictures of 10 MB each/.test(skip), { one, skip });
    await p.locator(".ss-foot .btn").click(); await sleep(1500);
    const two = await ss(); check(`${name}: a second one waits for the first`, two.title === "Second" && two.text === "Later words", two);
    await tell(p, words(4, "Third.txt", "Last words")); await p.keyboard.press("Escape"); await sleep(1200);
    const three = await ss(); check(`${name}: and a third for the second to close`, three.title === "Third", three);
    await p.locator(".ss-foot .btn").click(); await sleep(1500);
    const kept = await p.evaluate(async () => (await (await fetch("api/notebook")).json()).notes.length);
    check(`${name}: and both are saved`, !(await p.locator(".ss").count()) && kept === (name === "phone" ? 2 : 4), kept);
    // two books opened one after the other: both read, then the phone's copies can go
    await tell(p, opened(5, "First")); await tell(p, opened(6, "Other"));
    await p.waitForSelector(".obk"); await sleep(2500);
    const at = () => p.locator("#obk-t").last().innerText(), first = await at(), had = await taken(p);
    if (name === "phone") {
      check("phone: a second book waits, unread, for the first", /First/.test(first) && had.join() === "5", { first, had });
      await p.locator(".obk .ib[aria-label=Close]").click(); await sleep(2500);
      check("phone: and opens when that one closes", /Other/.test(await at()) && (await taken(p)).join() === "5,6", [await at(), await taken(p)]);
    } else check("wide: two books each get a tab", (await p.locator(".nb-tab-out").count()) === 2 && had.join() === "5,6", { first, had });
    await p.context().close();
  });

  // ---- a phone's book from another app open: what comes meanwhile is said ----
  for (const [width, colorScheme] of [[360, "light"], [360, "dark"], [390, "light"], [390, "dark"]]) await part(`waiting ${width} ${colorScheme}`, async () => {
    const p = await phoneApp({ ...PHONE, viewport: { width, height: 780 }, colorScheme }), at = () => p.locator("#obk-t").last().innerText();
    const shot = (n) => (out ? p.screenshot({ path: path.join(out, `waiting-${width}-${colorScheme}-${n}.png`) }) : null);
    // seen: on top of the book, inside the screen, nothing of its words cut off
    const said = () => p.evaluate(() => [...document.querySelectorAll(".toast:not(.toast-leave-active)")].map((t) => {
      const words = t.querySelector(".t-txt b"), act = t.querySelector(".t-act"), r = t.getBoundingClientRect(), a = act?.getBoundingClientRect();
      return { words: words.innerText, act: act?.innerText, seen: getComputedStyle(t).opacity === "1" && getComputedStyle(t.parentElement).opacity === "1" && !!a && document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2) === act, whole: words.scrollWidth <= words.clientWidth && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight };
    }));
    const is = async (name, words, act) => { await sleep(900); const got = await said(); check(`waiting ${width} ${colorScheme}: ${name}`, got.length === 1 && got[0].words === words && got[0].act === act && got[0].seen && got[0].whole, got); };
    await tell(p, opened(20, "A")); await p.waitForSelector(".obk"); await sleep(1500);
    await tell(p, words(21, "Note.txt", "Some words")); await is("shared text is said", "What you shared opens when you close this book", "Open now"); await shot("share");
    await p.locator(".toast .t-act").click(); await sleep(1500);
    check(`waiting ${width} ${colorScheme}: and the button closes the book and offers it`, !(await p.locator(".obk").count()) && (await p.locator(".ss-title").inputValue()) === "Note", null);
    await p.keyboard.press("Escape"); await sleep(900);
    await tell(p, opened(22, "A")); await p.waitForSelector(".obk"); await sleep(1500);
    await tell(p, opened(23, "B")); await is("a second book is said", "“B.fb2” opens when you close this book", "Open now"); await shot("book");
    await tell(p, words(24, "Note.txt", "Some words")); await is("several are one message", "2 more open when you close this book", "Open now"); await shot("several");
    await p.locator(".toast .t-act").click(); await sleep(2000);
    check(`waiting ${width} ${colorScheme}: the next one opens`, /B/.test(await at()), await at());
    await is("and what still waits is said", "What you shared opens when you close this book", "Open now");
    await p.locator(".obk .ib[aria-label=Close]").click(); await sleep(1500);
    check(`waiting ${width} ${colorScheme}: closing the book ends the message`, (await p.locator(".ss").count()) === 1 && !(await said()).length, await said());
    // "Save to Notes" open: a book that comes waits for it, and that's said on the sheet
    const next = () => p.locator(".ss-next").innerText();
    check(`waiting ${width} ${colorScheme}: nothing waits behind the sheet`, (await next()) === "", await next());
    await tell(p, opened(25, "C")); await sleep(900);
    check(`waiting ${width} ${colorScheme}: a book behind the sheet is said on it`, (await next()) === "“C.fb2” opens when you close this.", await next()); await shot("sheet");
    await p.keyboard.press("Escape"); await sleep(2500);
    check(`waiting ${width} ${colorScheme}: and opens after it`, /C/.test(await at()), await at());
    // the book is a whole page: square corners, no handle to drag; a notice sits at its foot, not above a + button
    const page = await p.evaluate(() => { const k = document.querySelector(".set.obk"), c = getComputedStyle(k), r = k.getBoundingClientRect(); return { corners: [c.borderTopLeftRadius, c.borderTopRightRadius], handle: getComputedStyle(k.querySelector(".set-head"), "::before").content, full: r.x === 0 && r.y === 0 && r.width === innerWidth && r.height === innerHeight }; });
    check(`waiting ${width} ${colorScheme}: the book fills the screen`, page.corners.every((x) => x === "0px") && page.handle === "none" && page.full, page);
    // several books in one "open with": all of them, one after the other
    await p.locator(".obk .ib[aria-label=Close]").click(); await sleep(900);
    await tell(p, { kind: "open", id: 26, files: [opened(26, "D").files[0], opened(27, "E").files[0]] }); await p.waitForSelector(".obk"); await sleep(1800);
    await is("the second of two opened at once is said", "“E.fb2” opens when you close this book", "Open now");
    const low = await p.evaluate(() => Math.round(innerHeight - document.querySelector(".toast").getBoundingClientRect().bottom));
    check(`waiting ${width} ${colorScheme}: the message sits at the foot of the book`, low <= 16, low);
    await p.locator(".toast .t-act").click(); await sleep(2000);
    check(`waiting ${width} ${colorScheme}: and opens`, /E/.test(await at()), await at());
    // a new note asked for from the widget isn't behind the book
    await tell(p, { kind: "new" }); await sleep(1500);
    check(`waiting ${width} ${colorScheme}: a new note comes in front of the book`, !(await p.locator(".obk").count()) && await p.evaluate(() => { const e = document.querySelector(".ProseMirror, .nb-ta, .n-read textarea"), r = e?.getBoundingClientRect(); return !!e && e.contains(document.elementFromPoint(r.x + 20, r.y + 10)); }), null); await shot("new-note");
    await p.context().close();
  });

  // ---- while Notes is locked ----
  const PW = "pass words 12";
  await part("locked", async () => {
    const { record } = await (await import(require("url").pathToFileURL(path.join(ROOT, "src/core/vault.js")).href)).createVault(PW);
    const put = async (at, body) => { const r = await fetch(url + "api/notebook" + at, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(at + " " + r.status); };
    await put("/vault", { vault: record, old: null }); await put("/settings", { settings: { encrypt: false, lock: "app" } });
    const p = await phoneApp(WIDE); await sleep(1500);
    for (const name of ["a share", "a book"]) {
      await p.reload(); await p.waitForSelector(".lock-scr input"); await sleep(1200);
      await tell(p, name === "a share" ? words(7, "Private.txt", "Some words") : opened(8, "Hidden")); await sleep(1500);
      const behind = await p.locator(".ss, .obk").count(), had = (await taken(p)).length; await p.keyboard.type(PW, { delay: 20 });
      const box = await p.locator(".lock-scr input").inputValue();
      check(`locked: ${name} waits, and the password goes to the lock`, !behind && !had && box === PW, { behind, had, right: box === PW });
      await p.locator(".lock-scr input").fill(PW); await p.keyboard.press("Enter"); await p.locator(".lock-scr").waitFor({ state: "detached" }); await sleep(2500);
      const now = name === "a share" ? await p.locator(".ss-title").inputValue() : await p.locator("#obk-t").innerText();
      check(`unlocked: ${name} is there`, now === (name === "a share" ? "Private" : "Hidden") , now);
    }
    await p.context().close();
  });
  // ---- while signed out ----
  await part("signed out", async () => {
    const c2 = await b.newContext({ ...WIDE, serviceWorkers: "block" }), p = watched(await c2.newPage());
    await p.addInitScript(() => { let asked = 0; window.Capacitor = { getPlatform: () => (asked++ ? "android" : "web"), Plugins: { NotesShare: { addListener: (_, f) => { window.tell = f; } } } }; });
    await p.goto(withAuth); await p.waitForSelector("input[autocomplete=username]"); await tell(p, words(9, "Away.txt", "Some words")); await sleep(600);
    await p.locator("input[autocomplete=username]").fill("someone"); await p.locator("input[type=password]").first().fill(pass); await p.keyboard.press("Enter");
    await p.waitForSelector(".ss"); await sleep(600);
    // (the sign-in ends while it's still open: it's there again after the next one)
    await c2.clearCookies(); await p.evaluate(() => localStorage.removeItem("notes:token")); await p.locator(".ss-foot .btn").click(); await p.waitForSelector("input[autocomplete=username]", { timeout: 30000 });
    await tell(p, words(10, "Again.txt", "More words")); await sleep(600);
    await p.locator("input[autocomplete=username]").fill("someone"); await p.locator("input[type=password]").first().fill(pass); await p.keyboard.press("Enter");
    await p.waitForSelector(".ss"); await sleep(600); const now = await p.locator(".ss-title").inputValue();
    check("what is shared while signed out is there after signing in", now === "Again", now);
    await c2.close();
  });
  await b.close();
})().catch((e) => { results.run = "FAILED " + e.stack; }).finally(() => {
  for (const k of kids) k.kill();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  results["no page errors"] = errs.length ? "FAILED " + errs.join(" | ").slice(0, 600) : "ok";
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
});
