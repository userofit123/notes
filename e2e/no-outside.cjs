// (R) Notes runs on your own server and asks nothing of any other site while you use it: no dictionaries, fonts,
// scripts or styles from a CDN, no analytics. The only outside requests are the update check R asked for (GitHub
// releases, from the server) and pictures from the web in a note, which show only after a tap (R's decision 7).
// Against a fresh server (AUTH=off). A release fails (exit 1) if the page asks any other site for anything, or the
// page throws. What it does, on a computer (1440) and a phone (390, touch), and in the Android app's own account
// (no server; the app's bridge is a stand-in):
//  - spelling on, with a misspelt word in a Markdown note, until the word is underlined (a dictionary is in use)
//  - a note with a diagram (Mermaid) and a formula (KaTeX), Settings, Files, an EPUB and a PDF in the reader
// Every request the page makes is looked at; one to another site than the page's own fails the check.
//   NODE_OPTIONS="--require ./e2e/outnet.cjs" OUTNET_LOG=/tmp/out.log DATA_DIR=... AUTH=off PORT=8099 node server/index.js
//   OUTNET_LOG=/tmp/out.log NOTES_URL=http://localhost:8099/ node e2e/no-outside.cjs
// The desktop app as well (R: no Google services), when NOTES_DESKTOP names its program and NOTES_DESKTOP_APP its
// folder (left out for a packaged app): it starts with a fresh home and every outside request going to the stand-in
// proxy, keeps notes on this computer, and a misspelt word is written until a dictionary is read. Its own computer
// checker used to fetch dictionaries from Google (redirector.gvt1.com) on Linux.
//   NOTES_DESKTOP=desktop/node_modules/electron/dist/electron NOTES_DESKTOP_APP=desktop DISPLAY=:99 node e2e/no-outside.cjs
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto"), { execFileSync } = require("child_process");
const URL_ = (process.env.NOTES_URL ?? "http://localhost:8099/").replace(/\/?$/, "/");
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SAMPLES = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
execFileSync(process.execPath, [path.join(__dirname, "book-samples.cjs"), SAMPLES]);
const BODY = "# Words\n\nThis sentnce has a mistake.\n\n```mermaid\ngraph TD\n  A[Start] --> B[Next]\n```\n\n```math\nE = mc^2\n```\n";

(async () => {
  const put = (body) => fetch(URL_ + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!process.env.ONLY_DESKTOP) await put({ note: { id: crypto.randomUUID(), title: "Outside check", body: BODY, type: "plain", folder: null } });
  // every request the browser makes to another site (its workers' too) goes to this stand-in proxy, which notes the
  // site and refuses it: the page's own server is reached directly
  const seen = new Set();
  const http = require("http");
  const proxy = http.createServer((req, res) => { try { seen.add(new URL(req.url).host); } catch { seen.add(String(req.url)); } res.writeHead(403); res.end(); });
  proxy.on("connect", (req, sock) => { seen.add(String(req.url).replace(/:443$/, "")); sock.end("HTTP/1.1 403 Forbidden\r\n\r\n"); });
  await new Promise((ok) => proxy.listen(0, "127.0.0.1", ok));
  // (named first, or Playwright puts <-loopback> last, which sends this computer's own addresses to the proxy as well)
  const b = process.env.ONLY_DESKTOP ? null : await chromium.launch({ proxy: { server: `http://127.0.0.1:${proxy.address().port}`, bypass: `<-loopback>,${new URL(URL_).hostname}` } });
  for (const kind of process.env.ONLY_DESKTOP ? [] : ["1440", "390", "Android app 390"]) {
    const phone = kind !== "1440", app = kind.startsWith("Android");
    const c = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 860 } });
    if (app) await c.addInitScript(() => { window.Capacitor = { getPlatform: () => "android", isNativePlatform: () => true, Plugins: {} }; });
    const outside = new Set();
    seen.clear();
    const own = new URL(URL_).host;
    c.on("request", (r) => { const u = r.url(); if (!/^https?:/.test(u)) return; const h = new URL(u).host; if (h !== own) outside.add(new URL(u).origin + new URL(u).pathname.split("/").slice(0, 3).join("/")); });
    const p = await c.newPage();
    p.on("pageerror", (e) => errs.push(`${kind}: ${e.message}`));
    const t = (l) => (phone ? l.tap() : l.click());
    await p.goto(URL_ + "?e2e"); await sleep(2500);
    const here = p.locator("button:visible", { hasText: /^On this phone/ });
    if (await here.count()) { await t(here.first()); await sleep(1500); }
    await p.waitForSelector(".nb"); await sleep(1500);
    // the phone's own account has no notes from the server: make the note here
    if (app) {
      await t(p.getByRole("button", { name: /^New note$/ }).first()); await sleep(1500);
      const area = p.locator(".nb-plain:visible, .ProseMirror:visible").first();
      await area.waitFor({ timeout: 10000 });
      await area.click(); await p.keyboard.type("This sentnce has a mistake. ");
      await sleep(1000);
    } else {
      const row = p.locator(".n-list .n-item", { hasText: "Outside check" }).first();
      await row.waitFor({ timeout: 10000 }).catch(() => {}); await t(row); await sleep(1500);
      // (the checker starts when a note is written in)
      const area = p.locator(".nb-plain:visible, .ProseMirror:visible").first();
      await area.waitFor({ timeout: 10000 });
      await area.click(); await p.keyboard.press("End"); await p.keyboard.type(" anothr wrod ");
    }
    // spelling: wait until a dictionary was read (the checker keeps each one it reads in the browser's cache)
    const cached = () => p.evaluate(async () => { try { return (await (await caches.open("notes-dictionaries")).keys()).length; } catch { return 0; } });
    let read = false;
    for (let i = 0; i < 60 && !read; i++) { read = (await cached()) >= 2; if (!read) await sleep(500); }
    check(`${kind}: spelling reads its dictionary`, read, "none read");
    await sleep(2500); // the diagram and the formula draw
    // Settings, Files, and (a computer) an EPUB and a PDF in the reader
    const side = async () => { if (phone) { await p.locator(".nb-side-btn:visible").first().tap({ timeout: 5000 }).catch(() => {}); await sleep(900); } };
    for (const name of ["Settings", ...(app ? [] : ["Files"])]) {
      await side();
      await p.locator(`.n-nav button:visible:is([aria-label="${name}"], :has-text("${name}"))`).first().click({ timeout: 5000 }).catch(() => {}); await sleep(1500);
      await p.evaluate(() => window.notesBack?.()); await sleep(800);
    }
    if (kind === "1440") {
      await p.locator(".nb-top .nb-newmore").click(); await sleep(300);
      const [fc] = await Promise.all([p.waitForEvent("filechooser"), p.getByRole("menuitem", { name: /Import files or books/ }).click()]);
      await fc.setFiles(["The Mill on the River.epub", "The Sample Document.pdf"].map((f) => path.join(SAMPLES, f)));
      await sleep(3000);
      for (const n of ["The Mill on the River", "The Sample Document"]) {
        await p.locator(".n-list .n-item.n-book", { hasText: n }).first().click().catch(() => {});
        await p.waitForFunction(() => !!document.querySelector(".n-read .nb-bookpage:not(.asleep) :is(foliate-view, canvas)"), null, { timeout: 20000 }).catch(() => {});
        await sleep(1500);
      }
    }
    await sleep(1500);
    check(`${kind}: the page asks no other site for anything`, outside.size === 0 && seen.size === 0, [...outside, ...seen]);
    await c.close();
  }
  await b?.close();
  if (process.env.NOTES_DESKTOP) {
    const { spawn } = require("child_process");
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "outside-home-")), port = 9300 + Math.floor(Math.random() * 90);
    seen.clear();
    const args = ["--no-sandbox", `--proxy-server=http://127.0.0.1:${proxy.address().port}`, `--remote-debugging-port=${port}`, ...(process.env.NOTES_DESKTOP_APP ? [path.resolve(process.env.NOTES_DESKTOP_APP)] : [])];
    const app = spawn(path.resolve(process.env.NOTES_DESKTOP), args, { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") }, stdio: "ignore" });
    try {
      let d = null;
      for (let i = 0; i < 60 && !d; i++) { await sleep(500); d = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null); }
      if (!d) throw new Error("the desktop app didn't start");
      let p = null;
      for (let i = 0; i < 40 && !p; i++) { p = d.contexts()[0]?.pages().find((x) => x.url().includes("index.html") || x.url().startsWith("http")); if (!p) await sleep(500); }
      p.on("pageerror", (e) => errs.push(`desktop app: ${e.message}`));
      await sleep(2500);
      const here = p.getByRole("button", { name: /On this computer/ });
      if (await here.count()) { await here.first().click(); await sleep(3000); }
      await p.waitForSelector(".nb", { timeout: 20000 });
      await p.getByRole("button", { name: /^New note$/ }).first().click(); await sleep(1500);
      const area = p.locator(".nb-plain:visible .cm-content, .ProseMirror:visible").first();
      await area.waitFor({ timeout: 10000 }); await area.click(); await p.keyboard.type("This sentnce has a mistake, anothr wrod. ");
      let marked = 0;
      for (let i = 0; i < 60 && !marked; i++) { marked = await p.evaluate(() => document.querySelectorAll(".nb-miss").length); if (!marked) await sleep(500); }
      // (.nb-miss is Notes' own checker's line, from its own dictionaries: the computer's checker draws none)
      check("desktop app: a misspelt word is underlined by Notes' own checker", marked > 0, marked);
      await p.locator("button[aria-label='Settings']:visible").first().click({ timeout: 5000 }).catch(() => {}); await sleep(2000);
      await sleep(4000);
      check("desktop app: asks no other site for anything", seen.size === 0, [...seen]);
      await d.close().catch(() => {});
    } finally { app.kill(); await sleep(1000); fs.rmSync(home, { recursive: true, force: true }); }
  }
  proxy.close();
  // the server too (started with e2e/outnet.cjs): nothing but the update check R asked for (GitHub)
  if (process.env.OUTNET_LOG) {
    const hosts = [...new Set((fs.existsSync(process.env.OUTNET_LOG) ? fs.readFileSync(process.env.OUTNET_LOG, "utf8") : "").split("\n").filter(Boolean))];
    check("the server asks no other site for anything but the update check", hosts.every((h) => /(^|[:.])(api\.)?github\.com$|(^|:)github\.com$|objects\.githubusercontent\.com$/.test(h)), hosts);
  }
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`);
  if (errs.length) console.log("page errors:\n" + errs.join("\n"));
  fs.rmSync(SAMPLES, { recursive: true, force: true });
  process.exit(Object.values(results).some((v) => v !== "ok") || errs.length ? 1 : 0);
})().catch((e) => { for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`); console.error(e.message.split("\n")[0]); process.exit(1); });
