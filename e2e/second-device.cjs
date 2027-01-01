// A second device opening an account kept by 0.1.22 (test/fixtures/v0.1.22: encryption on, a folder with its own
// password), in a real browser on a server of its own. The banner counts the encrypted notes of what's shown, not every
// one in Notes (common-sense audit CS-17); the Notes password opens them all; an error anywhere in the page is kept
// in Settings > About (best-practice audit BP-9). Fails (exit 1) on any failed check or page error.
//   node e2e/second-device.cjs          (the app built in dist/; NOTES_ROOT=<folder> for another copy)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = process.env.NOTES_ROOT ?? path.resolve(__dirname, "..");
const FIX = path.resolve(__dirname, "..", "test", "fixtures", "v0.1.22");
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 400); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-second-"));
  fs.cpSync(path.join(FIX, "server"), data, { recursive: true });
  const expected = JSON.parse(fs.readFileSync(path.join(FIX, "expected.json"), "utf8"));
  const port = 21000 + Math.floor(Math.random() * 9000);
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), WEB_DIR: path.join(ROOT, "dist") }, stdio: "ignore" });
  const URL = `http://localhost:${port}/`;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(URL)).ok) break; } catch {} await sleep(100); }
  const b = await chromium.launch();
  try {
    const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => { if (!/check error from the test/.test(e.message)) errs.push(e.message); });
    p.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_|check error from the test|Unexpected error/.test(m.text()) && errs.push("console: " + m.text().slice(0, 300)));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb");
    await p.waitForFunction(() => document.querySelectorAll(".n-list .n-item").length > 2, null, { timeout: 10000 });
    await sleep(800);
    const banner = async () => { const t = await p.locator(".nb-sealed").textContent().catch(() => ""); return Number(/(\d+) notes are/.exec(t)?.[1] ?? (/A note is/.test(t) ? 1 : 0)); };
    const lockedRows = () => p.locator(".n-list .n-item", { hasText: "Locked note" }).count();
    const all = await banner(), allRows = await lockedRows();
    check("CS-17 All notes: the banner counts the encrypted notes in the list", all > 0 && all === allRows, { banner: all, rows: allRows });
    await p.locator(".n-nav .n-box", { hasText: "Personal" }).first().click(); await sleep(600);
    const personal = await banner(), personalRows = await lockedRows();
    check("CS-17 a folder: the banner counts that folder's encrypted notes, not every one in Notes", personal === personalRows && personal < all, { banner: personal, rows: personalRows, all });
    await p.locator(".n-nav .n-box", { hasText: "Not encrypted" }).first().click(); await sleep(600);
    check("CS-17 a folder with no encrypted notes shows no banner", (await p.locator(".nb-sealed").count()) === 0, await p.locator(".nb-sealed").textContent().catch(() => null));
    // (review, 0.1.22 kept it) while searching on a phone the banner stays: a search can't look into encrypted notes
    { const ph = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
      ph.on("pageerror", (e) => errs.push("phone: " + e.message));
      await ph.goto(URL + "?e2e"); await ph.waitForSelector(".nb"); await ph.waitForFunction(() => document.querySelectorAll(".n-list .n-item").length > 2, null, { timeout: 10000 }); await sleep(800);
      const phoneBanner = async () => { const t = await ph.locator(".nb-sealed").textContent().catch(() => ""); return Number(/(\d+) notes are/.exec(t)?.[1] ?? (/A note is/.test(t) ? 1 : 0)); };
      const before = await phoneBanner();
      await ph.locator("button[aria-label^='Search notes']").tap(); await sleep(400); await ph.locator(".n-search input").fill("note"); await sleep(600);
      const during = await phoneBanner();
      check("while searching, the banner still counts the encrypted notes the search can't look into", before > 0 && during === before, { before, during });
      await ph.context().close(); }
    // the Notes password opens them
    await p.locator(".n-nav .n-box", { hasText: "All notes" }).first().click(); await sleep(500);
    await p.locator(".nb-sealed button", { hasText: "Unlock" }).click();
    await p.locator("input[type=password]").first().fill(expected.passwords.notes);
    await p.keyboard.press("Enter");
    await p.waitForFunction(() => !document.querySelector(".nb-sealed"), null, { timeout: 15000 }).catch(() => {});
    await sleep(800);
    const titles = await p.locator(".n-list .n-item").allTextContents();
    const want = expected.notes.filter((n) => !n.lock && !expected.unsent.includes(n.id)).map((n) => n.title);
    check("the Notes password opens every encrypted note from 0.1.22", want.every((t) => titles.some((x) => x.includes(t))) && !(await p.locator(".nb-sealed").count()), { want, titles: titles.map((x) => x.slice(0, 40)) });
    // BP-9: an error anywhere in the page is kept, and shown in Settings > About
    await p.evaluate(() => setTimeout(() => { throw new Error("check error from the test"); }));
    await p.evaluate(() => { Promise.reject(new Error("check error from the test (promise)")); });
    await sleep(300);
    await p.keyboard.press("Control+,"); await p.waitForSelector(".set");
    await p.locator(".set [role=tab], .set button", { hasText: /^\s*About\s*$/ }).first().click(); await sleep(400);
    const log = await p.evaluate(() => localStorage.getItem("notes:error-log") ?? "");
    check("BP-9 an error outside the app's own handling is kept on the device", /check error from the test"/.test(log) && /check error from the test \(promise\)/.test(log), log.slice(0, 300));
    check("BP-9 Settings > About shows it, ready to copy", await p.locator("#ab-err").isVisible() && await p.locator(".set button", { hasText: "Copy details" }).isVisible(), null);
    check("no page errors", !errs.length, errs);
  } finally { await b.close(); srv.kill(); }
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
