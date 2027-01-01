// (layout audit L-18) A phone with a big notebook (400 folders, 1,500 notes) and a slow processor (4x and 6x): Settings,
// opened from the sidebar, starts to rise soon after the tap. The sidebar is drawn again as it closes, and each
// folder's lock was worked out from scratch for every folder and every note, so with many folders the work on the tap
// held up the rise's first frames. Fails (exit 1) on a failed check or page error.
//   node e2e/many-folders.cjs          (the app built in dist/; NOTES_ROOT=<folder> for another copy)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");
const ROOT = process.env.NOTES_ROOT ?? path.resolve(__dirname, "..");
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 400); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-many-"));
  const port = 21000 + Math.floor(Math.random() * 9000), URL = `http://localhost:${port}/`;
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), WEB_DIR: path.join(ROOT, "dist") }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(URL)).ok) break; } catch {} await sleep(100); }
  const put = (p, body) => fetch(URL + "api/notebook/" + p, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const folders = [];
  for (let i = 0; i < 40; i++) {
    const top = crypto.randomUUID(); await put("folder", { id: top, name: `Area ${i + 1}`, parent: null }); folders.push(top);
    for (let j = 0; j < 9; j++) { const id = crypto.randomUUID(); await put("folder", { id, name: `Topic ${i + 1}.${j + 1}`, parent: j < 5 ? top : folders.at(-1) }); folders.push(id); }
  }
  const now = Date.now();
  for (let k = 0; k < 1500; k++) await put("note", { note: { id: crypto.randomUUID(), title: `Note ${k + 1}`, body: `Words of note ${k + 1}.`, type: "plain", folder: folders[k % folders.length], at: now - k * 60e3, created: now - k * 60e3 }, base: 0 });
  const b = await chromium.launch();
  try {
    for (const rate of [4, 6]) {
      const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
      const p = await c.newPage(); p.setDefaultTimeout(20000);
      p.on("pageerror", (e) => errs.push(`${rate}x: ${e.message}`));
      await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await p.waitForFunction(() => document.querySelectorAll(".n-list .n-item").length > 5); await sleep(1500);
      const cdp = await c.newCDPSession(p);
      await p.locator(".nb-side-btn:visible").first().tap(); await sleep(1500);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate }); await sleep(500);
      // the work done on the tap, before Settings can start to rise: the longest task that starts with it
      await p.evaluate(() => { window.__t = []; window.__t0 = performance.now(); new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__t.push([e.startTime - window.__t0, e.duration]); }).observe({ type: "longtask" }); });
      await p.locator(".n-nav button", { hasText: "Settings" }).last().tap();
      await sleep(3000 * rate / 2);
      const tasks = await p.evaluate(() => window.__t);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      const onTap = Math.round(Math.max(0, ...tasks.filter(([t]) => t < 400).map(([, d]) => d)));
      // (here, 400 folders: 918d360 took 366-395 ms at 4x and 556-579 ms at 6x; with each folder's lock kept, 194-225 and 290-320)
      const most = rate === 4 ? 300 : 440;
      console.log(`(${rate}x: ${onTap} ms)`);
      check(`${rate}x: the tap's work before Settings rises stays under ${most} ms`, onTap > 0 && onTap <= most, { onTap, tasks: tasks.map(([t, d]) => [Math.round(t), Math.round(d)]) });
      check(`${rate}x: Settings is open`, await p.locator(".set").isVisible(), null);
      await c.close();
    }
  } finally { await b.close(); srv.kill(); }
  check("no page errors", !errs.length, errs);
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
