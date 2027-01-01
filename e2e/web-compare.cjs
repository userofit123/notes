// The web app before and after a change to how it's built (a Vite, TypeScript or Mermaid update): every screen and
// every animation frame, on a computer and a phone, light and dark, with a note that has a diagram, a formula, code, a
// table and a checklist. Pictures go to <out>; e2e/android-compare.py compares two (or four) runs, as for Android.
//   node e2e/web-compare.cjs <out> <dist folder>      (a server of its own, on fresh data)
// Used for the web packages update (Dependabot #5, R 2026-12-31: "test it, include it only if nothing changes").
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const [out, dist] = process.argv.slice(2);
const ROOT = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { checks: [], animations: {} };
const check = (name, ok, more) => { report.checks.push({ name, ok: !!ok, more }); console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : " " + JSON.stringify(more ?? null).slice(0, 300)}`); };
const BODY = [
  "A note with everything drawn in it.", "",
  "## A heading", "", "Some **bold**, some *italic*, some `code` and a [link](https://example.com).", "",
  "> A quote.", "", "- [ ] To do", "- [x] Done", "", "1. One", "2. Two", "",
  "| Name | Count |", "| --- | --- |", "| Apples | 3 |", "| Pears | 5 |", "",
  "```js", "const total = items.reduce((a, b) => a + b, 0);", "```", "",
  "```mermaid", "graph LR", "  A[Start] --> B{Choose}", "  B -->|yes| C[Done]", "  B -->|no| A", "```", "",
  "```math", "E = mc^2 + \\int_0^1 x\\,dx", "```", "",
].join("\n");

async function server() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-webcmp-"));
  const port = 22000 + Math.floor(Math.random() * 8000), URL = `http://localhost:${port}/`;
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), WEB_DIR: path.resolve(dist) }, stdio: "ignore" });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(URL)).ok) break; } catch {} await sleep(100); }
  const put = (id, title, body, at) => fetch(URL + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id, title, body, type: "rich", folder: null, at }, base: 0 }) });
  await put("11111111-1111-4111-8111-111111111111", "Everything drawn", BODY, 1767000000000);
  await put("22222222-2222-4222-8222-222222222222", "Shopping list", "Apples and pears, and bread.", 1766990000000);
  return { URL, stop: () => srv.kill() };
}

let n = 0;
async function frames(p, name, act) {
  // (as e2e/android-compare.cjs: the page's animation clock stops for the step, so every animation waits at its start)
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Animation.enable"); await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
  await p.evaluate(() => { window.__old = document.getAnimations(); });
  await act();
  const fresh = () => p.evaluate(() => document.getAnimations().filter((a) => !window.__old.includes(a)).length);
  for (let c = -1, same = 0, t = 0; t < 2500 && same < 4; t += 100) { await p.waitForTimeout(100); const m = await fresh(); same = m === c && m > 0 ? same + 1 : 0; c = m; }
  const info = await p.evaluate(() => {
    window.__seen = document.getAnimations().filter((a) => !window.__old.includes(a));
    for (const a of window.__seen) a.pause();
    return window.__seen.map((a) => { const t = a.effect?.getComputedTiming?.() ?? {}, el = a.effect?.target;
      return { name: a.animationName ?? a.transitionProperty ?? a.id ?? "", target: el ? `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}` : "", duration: t.duration, delay: t.delay, easing: t.easing, keyframes: (a.effect?.getKeyframes?.() ?? []).map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== "computedOffset"))) }; });
  });
  report.animations[name] = info;
  if (info.length) for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    await p.evaluate((f) => { for (const a of window.__seen) { const t = a.effect.getComputedTiming(); a.currentTime = (t.delay ?? 0) + (Number(t.activeDuration) || 0) * f; } }, f);
    await p.waitForTimeout(120); await snap(p, `${name}-${f * 100}`);
  }
  await p.evaluate(() => { for (const a of window.__seen) { try { a.finish(); } catch { a.cancel(); } } });
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 }); await cdp.detach();
  await p.waitForTimeout(700);
}
const snap = (p, name) => p.screenshot({ path: path.join(out, `${String(++n).padStart(3, "0")}-${name}.png`), animations: "allow", caret: "hide" });
const drawn = (p) => p.waitForFunction(() => document.querySelector(".nb-drawn svg, .nb-drawn-diagram svg") && document.querySelector(".katex"), null, { timeout: 20000 }).then(() => true, () => false);

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const { URL, stop } = await server();
  const b = await chromium.launch();
  try {
    for (const [tag, ctxOpts] of [["desk", { viewport: { width: 1440, height: 900 } }], ["phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }]]) {
      for (const mode of ["light", "dark"]) {
        const t = `${tag}-${mode}`;
        const c = await b.newContext({ ...ctxOpts, serviceWorkers: "block", timezoneId: "UTC", locale: "en-US" });
        await c.addInitScript((mode) => { localStorage.setItem("notes:theme", JSON.stringify({ mode })); }, mode);
        const p = await c.newPage();
        await p.clock.install({ time: new Date("2026-12-31T12:00:00Z") }); await p.clock.resume();
        await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await p.evaluate(() => document.fonts.ready); await sleep(2000);
        await snap(p, `${t}-list`);
        const tapOrClick = (loc) => (ctxOpts.hasTouch ? loc.first().tap() : loc.first().click());
        await frames(p, `${t}-note-open`, () => tapOrClick(p.locator(".n-list .n-item", { hasText: "Everything drawn" })));
        check(`${t}: the diagram and the formula are drawn`, await drawn(p)); await sleep(800);
        await p.evaluate(() => document.activeElement?.blur?.());
        await snap(p, `${t}-note`);
        await p.locator(".katex").last().scrollIntoViewIfNeeded(); await sleep(600);
        await snap(p, `${t}-note-diagram`);
        if (ctxOpts.hasTouch) {
          await frames(p, `${t}-sheet-open`, () => p.locator(".n-rbar [aria-label='More for this note']").first().tap());
          await snap(p, `${t}-sheet`);
          await frames(p, `${t}-sheet-close`, () => p.keyboard.press("Escape"));
          await frames(p, `${t}-note-back`, () => p.locator(".n-rbar .nb-backonly").first().tap());
          await frames(p, `${t}-sidebar-open`, () => p.locator(".nb-side-btn").first().tap());
          await snap(p, `${t}-sidebar`);
          await frames(p, `${t}-sidebar-close`, () => p.keyboard.press("Escape"));
        }
        await p.keyboard.press("Control+,").catch(() => {}); await sleep(1200);
        if (!(await p.locator(".set-row, .settings").count())) { await p.locator(".nb-side-btn").first().click().catch(() => {}); await sleep(800); await p.locator(".nb-drawact, .nb-foot-btn", { hasText: "Settings" }).first().click().catch(() => {}); await sleep(1200); }
        await snap(p, `${t}-settings`);
        await c.close();
      }
    }
  } finally { await b.close(); stop(); }
  fs.writeFileSync(path.join(out, "report-look.json"), JSON.stringify(report, null, 1));
  process.exit(report.checks.every((c) => c.ok) ? 0 : 1);
})().catch((e) => { console.error(e); fs.writeFileSync(path.join(out, "report-look.json"), JSON.stringify({ ...report, error: String(e?.stack ?? e) }, null, 1)); process.exit(2); });
