// What reaches Notes from other apps on a phone, and signing in again, in a real browser with the built app and servers
// of its own. The Android app's own side (NotesSharePlugin) is played by this script: a file that takes long is said,
// one that can't be opened says why, a shared file of text is offered as a note. And a sign-in that ended and came back
// leaves nothing of the screen before it listening. Fails (exit 1) on any failed check or page error.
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
  const url = await serve("off");
  for (const [name, opts] of [["phone", { ...devices["Pixel 7"], colorScheme: "light" }], ["wide", { viewport: { width: 1280, height: 800 }, colorScheme: "dark" }]]) {
    const p = watched(await (await b.newContext(opts)).newPage());
    // (only this one plugin: core/androidApp.js, which asks first, leaves the page the web version)
    await p.addInitScript(() => { let asked = 0; window.Capacitor = { getPlatform: () => (asked++ ? "android" : "web"), Plugins: { NotesShare: { addListener: (_, f) => { window.tell = f; } } } }; });
    await p.goto(url); await p.waitForSelector(".nb"); await sleep(800);
    const tell = (x) => p.evaluate((i) => window.tell(i), x), toasts = () => p.locator(".toast").allInnerTexts();
    const shot = (n) => (out ? p.screenshot({ path: path.join(out, `${name}-${n}.png`) }) : null);
    await tell({ kind: "coming", id: 1, name: "Big comic.cbz" }); await sleep(300);
    const early = await toasts(); await sleep(1200);
    const late = await toasts(); await shot("opening");
    check(`${name}: a file that takes long is said, not one that is there at once`, !early.length && late.length === 1 && late[0].includes("Opening “Big comic.cbz”…"), { early, late });
    await tell({ kind: "failed", id: 1, name: "Big comic.cbz", why: "It's larger than 500 MB." }); await sleep(700);
    const no = await toasts(); await shot("failed");
    check(`${name}: one that can't be opened says why, and isn't opening any more`, no.length === 1 && no[0].includes("Couldn't open Big comic.cbz") && no[0].includes("larger than 500 MB"), no);
    await tell({ kind: "coming", id: 2 });
    await tell({ kind: "share", id: 2, pictures: [], skipped: 1, texts: [{ name: "Shopping list.txt", type: "text/plain", data: Buffer.from("Milk\ncafé").toString("base64") }] });
    await p.waitForSelector(".ss"); await sleep(500);
    const ss = { title: await p.locator(".ss-title").inputValue(), text: await p.locator(".ss-text").innerText(), skip: await p.locator(".ss-skip").innerText() }; await shot("text-file");
    check(`${name}: a shared file of text is offered as a note, with its name`, ss.title === "Shopping list" && ss.text === "Milk\ncafé" && /text up to 1 MB and pictures up to 10 MB/.test(ss.skip), ss);
    await p.locator(".ss-foot .btn").click(); await sleep(1200);
    const kept = await p.locator(".nb").innerText();
    check(`${name}: and saved as one`, !(await p.locator(".ss").count()) && /Saved to Notes|Shopping list/.test(kept + (await toasts())), kept.slice(0, 300));
    await p.context().close();
  }
  await b.close();
})().catch((e) => { results.run = "FAILED " + e.stack; }).finally(() => {
  for (const k of kids) k.kill();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  results["no page errors"] = errs.length ? "FAILED " + errs.join(" | ").slice(0, 600) : "ok";
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
});
