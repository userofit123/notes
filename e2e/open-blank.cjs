// Opening Notes ready to write, in a real browser on a server of its own: a locked note is never taken for an empty one,
// a note deleted on another device makes way for a blank one, and what's typed before the blank note (or the note's
// editor) is there lands in it. Fails (exit 1) on any failed check or page error.
// A password typed while Notes opens locked never becomes a note.
//   node e2e/open-blank.cjs          (the app built in dist/; WEB_DIR=<folder> for another build; BROWSER=firefox)
const { chromium, firefox, devices } = require("playwright");
const FIREFOX = process.env.BROWSER === "firefox";
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 500); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-blank-")), port = 21000 + Math.floor(Math.random() * 9000), URL = `http://localhost:${port}/`;
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), WEB_DIR: process.env.WEB_DIR ?? path.join(ROOT, "dist") }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(URL)).ok) break; } catch {} await sleep(100); }
  const api = async (method, at, body) => (await fetch(URL + "api/notebook" + at, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
  const put = async (title, body = "<p>Words</p>") => { const id = crypto.randomUUID(); await api("PUT", "/note", { note: { id, title, body, type: "rich", folder: null, pinned: false, at: Date.now(), created: Date.now() }, base: null }); return id; };
  const notes = async () => (await api("POST", "/read", { ids: (await api("GET", "")).notes.map((n) => n.id) })).notes.map((n) => ({ id: n.id, enc: n.enc, title: n.title, body: n.body.replace(/ dir="auto"/g, "") }));
  const b = await (FIREFOX ? firefox : chromium).launch();
  const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { ...devices["Pixel 7"], ...(FIREFOX && { isMobile: undefined }) };
  const device = async (o = DESK) => { const c = await b.newContext({ ...o, serviceWorkers: "block" }); const p = await c.newPage(); p.setDefaultTimeout(8000); p.on("pageerror", (e) => errs.push(e.message)); return p; };
  const go = async (p) => { await p.goto("about:blank"); await p.goto(URL); await p.waitForSelector(".nb"); };
  const row = (p, t) => p.locator(".n-items .n-item", { hasText: t }).first();
  const title = (p) => p.evaluate(() => document.querySelector(".nb-title")?.value ?? null);
  const inTitle = (p) => p.evaluate(() => document.activeElement?.classList.contains("nb-title"));
  const part = async (name, o, f) => { const p = await device(o); try { await f(p); } catch (e) { check(name, false, e.message); } await p.context().close(); };
  // the server's answer to "what changed" (or a part of the app) comes this much later
  const late = (p, url, ms) => p.route(url, async (r) => { await sleep(ms); await r.continue().catch(() => {}); });
  const LIST = /\/api\/notebook$/;
  try {
    await put("Alpha"); await put("Bravo");

    // ---- a locked note isn't an empty one ----
    const lockOpen = async (p, name) => {
      const id = await put(name, "<p>Private words</p>"); await go(p); await row(p, name).click({ button: "right" }); await sleep(300);
      await p.getByText("Lock", { exact: true }).last().click(); await sleep(400); await p.getByText("Lock with its own password…", { exact: true }).click(); await sleep(500);
      const box = p.locator(".ask-catch input"); for (let i = 0; i < await box.count(); i++) await box.nth(i).fill("pass word 12");
      await p.keyboard.press("Enter"); await sleep(2500);
      await p.locator(".n-items .n-item").first().click(); await sleep(700);
      if (await box.count()) { await box.first().fill("pass word 12"); await p.keyboard.press("Enter"); await sleep(1000); }
      if (await title(p) !== name || (await notes()).find((n) => n.id === id)?.enc !== 2) throw new Error("the locked note didn't open: " + await title(p));
      return id;
    };
    // Notes locks as it does for a person: out of sight, and back a day later. (The event "notes:relock" alone isn't that: the
    // password's key is still here, so the note rightly stays open.) The note is locked once its name has left the list.
    const relock = async (p, name) => {
      if (await row(p, name).count() !== 1) throw new Error("not open before locking: " + name);
      await p.evaluate(() => {
        const now = Date.now, see = (v) => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v }); document.dispatchEvent(new Event("visibilitychange")); };
        try { see("hidden"); Date.now = () => now() + 86_400_000; see("visible"); } finally { Date.now = now; delete document.visibilityState; }
      });
      await sleep(500); if (await row(p, name).count()) throw new Error("still open after locking: " + name);
    };
    const elsewhere = async (id) => { await api("POST", "/delete", { id, base: (await api("GET", "")).notes.find((n) => n.id === id)?.rev }); if (await there(id)) throw new Error("not deleted"); };
    const there = async (id) => (await notes()).some((n) => n.id === id);
    await part("locked, a restart, then another note: still there", DESK, async (p) => { const id = await lockOpen(p, "Secret one"); await go(p); await sleep(1500); await row(p, "Bravo").click(); await sleep(2500); check("locked, a restart, then another note: still there", await there(id)); });
    await part("locked again while open, then another note: still there", DESK, async (p) => { const id = await lockOpen(p, "Secret two"); await relock(p, "Secret two"); await row(p, "Bravo").click(); await sleep(2500); check("locked again while open, then another note: still there", await there(id)); });
    await part("the tab of a locked note closed: still there", DESK, async (p) => { const id = await lockOpen(p, "Secret three"); await relock(p, "Secret three"); await p.keyboard.press("Control+w"); await sleep(2500); check("the tab of a locked note closed: still there", await there(id)); });
    await part("a locked note deleted says so, and Undo brings it back", DESK, async (p) => {
      const id = await lockOpen(p, "Secret four"); await relock(p, "Secret four"); await row(p, "Bravo").click(); await sleep(500);
      await p.locator(".n-items .n-item").first().click({ button: "right" }); await p.locator(".menu-catch [role=menuitem]", { hasText: /^Delete/ }).first().click();
      const said = await p.locator(".toast", { hasText: "Deleted" }).first().innerText().catch(() => ""); await sleep(1500); const gone = !(await there(id));
      await p.locator(".toast button, [role=status] button", { hasText: "Undo" }).first().click(); await sleep(2500);
      check("a locked note deleted says so, and Undo brings it back", /Locked note/.test(said) && gone && await there(id), { said, gone }); });

    // ---- the open note was deleted on another device ----
    for (const [what, o, ms] of [["computer", DESK, 0], ["computer, a slow answer", DESK, 2500], ["phone, a slow answer", PHONE, 2500]]) {
      const name = `the open note was deleted elsewhere: a blank one at the next start (${what})`;
      await part(name, o, async (p) => {
        const id = await put("Going"); await go(p); await sleep(1000);
        if (o === PHONE) { await p.goBack(); await sleep(700); await row(p, "Going").tap(); } else await row(p, "Going").dblclick();
        await sleep(700); const was = await title(p); await p.goto("about:blank"); await elsewhere(id);
        if (ms) await late(p, LIST, ms);
        await go(p); await sleep(ms + 2000); check(name, was === "Going" && await title(p) === "" && await inTitle(p), { was, now: await title(p) });
      });
    }
    await part("deleted elsewhere, another note clicked meanwhile: that one stays", DESK, async (p) => {
      const id = await put("Going too"); await go(p); await sleep(1000); await row(p, "Going too").dblclick(); await sleep(600); await p.goto("about:blank"); await elsewhere(id);
      await late(p, LIST, 2500); await go(p); await sleep(600); await row(p, "Bravo").click(); await sleep(4000); check("deleted elsewhere, another note clicked meanwhile: that one stays", await title(p) === "Bravo", await title(p)); });

    // ---- typed before the blank note is there ----
    for (const [what, o] of [["computer", DESK], ["phone", PHONE]]) await part(`typed as soon as the app is drawn (${what})`, o, async (p) => {
      await p.goto(URL, { waitUntil: "commit" }); await p.waitForSelector(".nb"); await p.keyboard.type("note on a plan", { delay: 30 }); await sleep(1500);
      check(`typed as soon as the app is drawn (${what})`, await title(p) === "note on a plan", await title(p)); });
    await part("a new device, a slow server: all of it is in the note", DESK, async (p) => {
      await late(p, LIST, 3000); await go(p); await sleep(500);
      const composing = await p.evaluate(() => { const e = new KeyboardEvent("keydown", { key: "k", isComposing: true, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; });
      await p.keyboard.type("next ideaz"); await p.keyboard.press("Backspace"); await p.keyboard.type(" / here"); await p.keyboard.press("Enter"); await p.keyboard.type("new words"); await p.keyboard.press("Enter"); await p.keyboard.type("more"); await sleep(5000);
      await p.keyboard.type(" and on"); await sleep(2500); const n = (await notes()).find((x) => x.title === "next idea / here");
      check("a new device, a slow server: all of it is in the note", !composing && n?.body === "<p>new words</p><p>more and on</p>", { composing, title: await title(p), body: n?.body }); });
    await part("waiting for it, Ctrl+K and a text box keep what's typed in them", DESK, async (p) => {
      await late(p, LIST, 3000); await go(p); await sleep(400); await p.keyboard.press("Control+k"); await p.locator(".nb-spanel input").waitFor(); await p.keyboard.type("find me"); const found = await p.locator(".nb-spanel input").inputValue(); await p.keyboard.press("Escape"); await sleep(300);
      await p.evaluate(() => { const i = document.createElement("input"); i.type = "password"; i.id = "pw"; document.body.append(i); i.focus(); }); await p.keyboard.type("not a note"); const pw = await p.locator("#pw").inputValue(); await sleep(4000);
      check("waiting for it, Ctrl+K and a text box keep what's typed in them", found === "find me" && pw === "not a note" && !await title(p), { found, pw, title: await title(p) }); });

    // ---- Enter in the title before the editor is there ----
    await part("Enter in the title before the editor is there (rich)", DESK, async (p) => {
      await late(p, /assets\/NoteEditor[^/]*\.js/, 2500); await go(p); await p.waitForFunction(() => document.activeElement?.classList.contains("nb-title")); await p.keyboard.type("Quick"); await p.keyboard.press("Enter"); await p.keyboard.type("only the body"); await sleep(4000);
      await p.keyboard.type(" goes on"); await sleep(2500); const n = (await notes()).find((x) => x.title.startsWith("Quick")); check("Enter in the title before the editor is there (rich)", n?.title === "Quick" && n.body === "<p>only the body goes on</p>", n); });
    await part("Enter in the title before the editor is there (Markdown)", DESK, async (p) => {
      await late(p, /assets\/MdEditor[^/]*\.js/, 4500); await go(p); await sleep(800); await p.locator(".nb-top .nb-newmore").click(); await p.getByText("New Markdown note", { exact: true }).click(); await sleep(400);
      await p.keyboard.type("Marks"); await p.keyboard.press("Enter"); await p.keyboard.type("only the body"); await sleep(5500); await p.keyboard.type(" goes on"); await sleep(2500);
      const n = (await notes()).find((x) => x.title.startsWith("Marks")); check("Enter in the title before the editor is there (Markdown)", n?.title === "Marks" && n.body === "only the body goes on", n); });
    await part("another note opened before the editor is there: the words are kept", DESK, async (p) => {
      await late(p, /assets\/NoteEditor[^/]*\.js/, 4000); await go(p); await p.waitForFunction(() => document.activeElement?.classList.contains("nb-title")); await p.keyboard.type("Left"); await p.keyboard.press("Enter"); await p.keyboard.type("these <words>"); await row(p, "Alpha").click(); await sleep(3000);
      const n = (await notes()).find((x) => x.title.startsWith("Left")); check("another note opened before the editor is there: the words are kept", n?.title === "Left" && n.body === "<p>these &lt;words&gt;</p>", n); });
    // letters put together by a phone's keyboard or Japanese (only Chromium can play these)
    const compose = async (c, text) => { for (let i = 1; i <= text.length; i++) await c.send("Input.imeSetComposition", { text: text.slice(0, i), selectionStart: i, selectionEnd: i }); await c.send("Input.insertText", { text }); };
    if (!FIREFOX) for (const [what, o, slow] of [["computer, a slow editor", DESK, true], ["phone, a slow editor", PHONE, true], ["a slow phone", PHONE, false]]) await part(`put together after Enter in the title (${what})`, o, async (p) => {
      const c = await p.context().newCDPSession(p); if (slow) await late(p, /assets\/NoteEditor[^/]*\.js/, 2500); else await c.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await p.goto(URL, { waitUntil: "commit" }); await p.waitForFunction(() => document.activeElement?.classList.contains("nb-title")); const name = "Quick " + what.replace(/\W/g, "");
      await compose(c, name); await p.keyboard.press("Enter"); await compose(c, "hello"); await compose(c, " you"); await sleep(slow ? 3500 : 5000); await compose(c, " there"); await sleep(3000);
      const n = (await notes()).find((x) => x.title.startsWith(name)); check(`put together after Enter in the title (${what})`, n?.title === name && n.body === "<p>hello you there</p>", n ?? await title(p)); });
    if (!FIREFOX) await part("a word still being put together when the editor comes", DESK, async (p) => {
      const c = await p.context().newCDPSession(p); await late(p, /assets\/NoteEditor[^/]*\.js/, 2000); await go(p); await p.waitForFunction(() => document.activeElement?.classList.contains("nb-title"));
      await p.keyboard.type("Half"); await p.keyboard.press("Enter"); await c.send("Input.imeSetComposition", { text: "hel", selectionStart: 3, selectionEnd: 3 }); await sleep(6000);
      const n = (await notes()).find((x) => x.title.startsWith("Half")); check("a word still being put together when the editor comes", n?.title === "Half" && n.body === "<p>hel</p>", n); });

    // ---- what's held, in less usual ways ----
    const rows = (p) => p.locator(".n-items .n-item").count();
    await part("only Enter, then New note: no empty note besides it", DESK, async (p) => {
      await go(p); await sleep(1500); const was = await rows(p); const q = await device(); await late(q, LIST, 3000); await go(q); await sleep(400);
      await q.keyboard.press("Enter"); await q.getByRole("button", { name: /^New note/ }).first().click(); await sleep(5000); const now = await rows(q); await q.context().close();
      check("only Enter, then New note: no empty note besides it", now - was <= 1, { was, now }); });
    await part("more letters than a title holds: the rest is in the words", DESK, async (p) => {
      const long = "Longer " + "words and ".repeat(25) + "end"; await late(p, LIST, 4000); await go(p); await sleep(300); await p.keyboard.type(long); await sleep(7000);
      const n = (await notes()).find((x) => x.title.startsWith("Longer")); check("more letters than a title holds: the rest is in the words", n && n.title.length <= 200 && `${n.title} ${n.body.replace(/<[^>]+>/g, "")}` === long, n); });
    await part("pasted while waiting: in the note like typing", DESK, async (p) => {
      await go(p); await p.evaluate(() => { const t = document.createElement("textarea"); t.value = "pasted\nline two"; document.body.append(t); t.select(); }); await p.keyboard.press("Control+c");
      await p.evaluate(() => localStorage.clear()); await p.evaluate(async () => { for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name); });
      await late(p, LIST, 3000); await go(p); await sleep(300); await p.keyboard.type("My ");
      await p.keyboard.press("Control+v");
      await p.keyboard.type("!"); await sleep(6000); const n = (await notes()).find((x) => x.title.startsWith("My")); check("pasted while waiting: in the note like typing", n?.title === "My pasted" && n.body === "<p>line two!</p>", n ?? await title(p)); });
    // the device's own database opens this much later
    const lateDb = (p, ms) => p.addInitScript((wait) => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, v) {
        if (!String(name).startsWith("notes-notebook:")) return open.call(this, name, v);
        const r = { get result() { return r.real.result; }, get error() { return r.real.error; } };
        setTimeout(() => { r.real = open.call(this, name, v); for (const k of ["onupgradeneeded", "onsuccess", "onerror"]) r.real[k] = (e) => r[k]?.(e); }, wait);
        return r;
      };
    }, ms);
    await part("typed while a new note from outside opens: in that note", DESK, async (p) => {
      await lateDb(p, 1500); await p.goto(URL + "?new"); await p.waitForSelector(".nb"); await p.keyboard.type("From the widget"); await sleep(4500);
      const all = (await notes()).filter((x) => x.title === "From the widget"); check("typed while a new note from outside opens: in that note", all.length === 1 && await title(p) === "From the widget", { n: all.length, title: await title(p) }); });
    await part("closed with letters held: in the note at the next start", DESK, async (p) => {
      await late(p, LIST, 4000); await go(p); await sleep(300); await p.keyboard.type("kept for later"); await p.goto("about:blank"); await p.unroute(LIST); await go(p); await sleep(3500);
      const first = await title(p); await go(p); await sleep(2500); const all = (await notes()).filter((x) => x.title === "kept for later");
      check("closed with letters held: in the note at the next start", first === "kept for later" && all.length === 1, { first, n: all.length }); });

    // ---- Notes opens locked (last: from here on this server's notes have a Notes password) ----
    const PW = "pass word 12", { createVault } = await import(require("url").pathToFileURL(path.join(ROOT, "src", "core", "vault.js")).href);
    const { record } = await createVault(PW); await api("PUT", "/vault", { vault: record, old: null }); await api("PUT", "/settings", { settings: { encrypt: false, lock: "app" } });
    const asked = async (p) => ({ title: await title(p), notes: (await notes()).filter((n) => n.title.includes("pass")).length, rows: await p.locator(".n-items .n-item", { hasText: "pass word" }).count(), held: await p.evaluate(() => localStorage.getItem("notes:held")) });
    const none = (a) => !a.title?.includes("pass") && !a.notes && !a.rows && !a.held;
    for (const ms of [0, 300, 1500]) await part(`Notes is locked, its database ${ms} ms late: the password goes to the lock`, DESK, async (p) => {
      await go(p); await sleep(2000); await p.goto("about:blank"); await lateDb(p, ms); await p.goto(URL, { waitUntil: "commit" }); await p.waitForSelector(".nb", { state: "attached" });
      await p.keyboard.type(PW, { delay: 15 }); const box = await p.locator(".lock-scr input").inputValue().catch(() => null); await p.keyboard.press("Enter"); await sleep(ms + 5000);
      const a = await asked(p), open = !(await p.locator(".lock-scr").count()); check(`Notes is locked, its database ${ms} ms late: the password goes to the lock`, box === PW && open && none(a), { box, open, ...a }); });
    await part("locked: nothing held from before comes back", DESK, async (p) => {
      await go(p); await sleep(2000); await p.evaluate(() => localStorage.setItem("notes:held", "pass word 12")); await go(p); await sleep(2500); await p.locator(".lock-scr input").fill(PW); await p.keyboard.press("Enter"); await sleep(4000);
      const a = await asked(p); check("locked: nothing held from before comes back", none(a) && !(await p.locator(".lock-scr").count()), a); });
    await api("PUT", "/settings", { settings: { encrypt: true, lock: "none" } });
    await part("encrypted notes without their key here: nothing is held", DESK, async (p) => {
      await go(p); await sleep(2000); await p.goto("about:blank"); await lateDb(p, 1500); await p.goto(URL, { waitUntil: "commit" }); await p.waitForSelector(".nb"); await p.keyboard.type(PW); await sleep(4500); const a = await asked(p); check("encrypted notes without their key here: nothing is held", none(a), a); });
    await part("a new device learns of the password meanwhile: what was held is dropped", DESK, async (p) => {
      await late(p, LIST, 2500); await go(p); await sleep(300); await p.keyboard.type(PW); await sleep(5000); const a = await asked(p); check("a new device learns of the password meanwhile: what was held is dropped", none(a), a); });
  } finally { await b.close(); srv.kill(); fs.rmSync(data, { recursive: true, force: true }); }
  console.log(JSON.stringify({ results, errs }, null, 1));
  process.exit(Object.values(results).some((v) => v !== "ok") || errs.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
