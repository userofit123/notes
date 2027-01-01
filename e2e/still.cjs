// With nothing changed, nothing on the page fades, moves or is drawn again; and a change from another device comes in
// quietly: the rest of the note stays as it is drawn, with the cursor, the place scrolled to and Undo kept, and words just
// typed in a long note are kept beside it. In a real
// browser, on a computer and on a phone, on a server of its own (needs a build in dist/, or WEB_DIR). The minutes go by
// on the browser's own stand-in clock. Fails (exit 1) on any failed check or page error.
//   node e2e/still.cjs          (WEB_DIR=<folder> for another build; BROWSER=firefox)
const { chromium, firefox, devices } = require("playwright");
const FIREFOX = process.env.BROWSER === "firefox";
const { spawn } = require("node:child_process");
const fs = require("node:fs"), net = require("node:net"), os = require("node:os"), path = require("node:path");
const ROOT = path.resolve(__dirname, ".."), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// (given by the computer, so nothing else has it)
const freePort = () => new Promise((ok, no) => { const s = net.createServer().on("error", no).listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); });
// asked again and again until it holds, or 20 s have gone by; step: what happens in between
async function until(fn, step = () => {}) { for (const end = Date.now() + 20_000; ;) { const got = await fn(); if (got || Date.now() > end) return got; await step(); await sleep(50); } }
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };

// what is drawn again, kept from window.__watch() on: whole-page fades, animations, parts put in or taken out, and a new look
function recorder() {
  const seen = []; let on = false;
  window.__drawn = 0; // (everything counted, watched or not: when it stands still, the page has settled)
  const add = (what) => { window.__drawn++; if (on) seen.push(what); };
  window.__watch = () => { seen.length = 0; on = true; };
  window.__seen = () => seen.slice(0, 20);
  const name = (n) => (n?.nodeName ?? "?") + "." + (n?.className?.baseVal ?? n?.className ?? "");
  const fade = Document.prototype.startViewTransition;
  if (fade) Document.prototype.startViewTransition = function (...a) { add("the whole page fades"); return fade.apply(this, a); };
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...a) { add("moves: " + name(this)); return animate.apply(this, a); };
  for (const e of ["animationstart", "transitionrun"]) document.addEventListener(e, (x) => add(`${e}: ${name(x.target)}`), true);
  addEventListener("DOMContentLoaded", () => new MutationObserver((all) => {
    // (one put in and taken out again at once is never drawn: Vue measures a list's rows with a copy of one)
    const put = new Set(all.flatMap((m) => [...m.addedNodes]));
    for (const m of all) {
      if (m.type === "attributes") add(`new look: ${m.attributeName}`);
      for (const x of m.addedNodes) if (x.nodeType === 1 && x.isConnected) add("drawn again: " + name(x));
      for (const x of m.removedNodes) if (x.nodeType === 1 && !put.has(x)) add("drawn again: " + name(x));
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-mode", "data-bg"] }));
}

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-still-")), port = await freePort();
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), WEB_DIR: process.env.WEB_DIR ?? path.join(ROOT, "dist") }, stdio: "ignore" });
  const URL = `http://localhost:${port}/`;
  if (!(await until(() => srv.exitCode === null && fetch(URL).then((r) => r.ok, () => false)))) throw new Error("The server didn't start");
  const ask = async (p, method, body) => { const r = await fetch(URL + "api/" + p, { method, headers: { "content-type": "application/json", origin: URL.slice(0, -1) }, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`); return r.json(); };
  const put = (note, base) => ask("notebook/note", "PUT", { note: { set: {}, enc: 0, ...note }, base, from: "another device" });
  const read = async (id) => (await ask("notebook/read", "POST", { ids: [id] })).notes[0];
  // the page has settled: nothing drawn for a while, by the page's clock and by the real one
  const settled = async (p) => { let was = -1, still = 0; await until(async () => { const n = await p.evaluate(() => window.__drawn); still = n === was ? still + 1 : 0; was = n; return still >= 8; }, () => p.clock.runFor(250)); };
  const b = await (FIREFOX ? firefox : chromium).launch();
  try {
    const noon = new Date(2026, 0, 5, 12, 0, 0), schedule = { mode: "schedule", darkFrom: "20:00", darkTo: "07:00" };
    for (const [where, screen] of [["computer", { viewport: { width: 1280, height: 800 } }], ["phone", { ...devices["Pixel 7"], ...(FIREFOX && { isMobile: undefined }) }]]) {
      for (const [look, theme] of [["as it comes", {}], ["dark on a schedule", schedule], ["a wallpaper for each part of the day", { byTime: true }]]) {
        for (const kind of look === "as it comes" ? ["rich", "rich, ending in an empty line", "Markdown"] : ["rich", "Markdown"]) {
          const type = kind === "Markdown" ? "plain" : "rich", label = `${where}, ${kind}, ${look}`, id = crypto.randomUUID(), title = `Still ${label}`;
          const words = (second) => Array.from({ length: 60 }, (_, i) => (i === 1 ? second : `Line ${i} of the note`)).map((t) => (type === "rich" ? `<p>${t}</p>` : t)).join(type === "rich" ? "" : "\n") + (kind.includes("empty") ? "<p></p>" : "");
          await put({ id, title, body: words("Line 1 of the note"), type, at: +noon, created: +noon }, 0);
          const c = await b.newContext(screen), p = await c.newPage();
          p.setDefaultTimeout(10000);
          p.on("pageerror", (e) => errs.push(`${label}: ${e.message}`));
          await p.clock.install({ time: noon });
          await p.addInitScript(recorder);
          await p.addInitScript((t) => localStorage.setItem("notes:theme", JSON.stringify(t)), theme);
          await p.goto(URL + "?e2e");
          await p.locator(".n-list, .n-nav").getByText(title, { exact: true }).first().click();
          const text = p.locator(type === "rich" ? ".ProseMirror" : ".nb-plain .cm-content"), line = text.getByText("Line 20 of the note", { exact: true });
          await line.waitFor();
          await p.clock.runFor(5000); await settled(p); // (opening it is over)
          await p.evaluate(() => window.__watch());
          for (let i = 0; i < 6; i++) { await p.clock.runFor(60_000); await sleep(60); }
          await settled(p);
          const idle = await p.evaluate(() => window.__seen());
          check(`${label}: six minutes with nothing changed, nothing is drawn again`, !idle.length, idle);

          // a word written here, then the second line changed on another device
          await line.click(); await p.keyboard.press("End"); await p.keyboard.type(" mine");
          await until(async () => (await read(id)).body.includes("mine"), () => p.clock.runFor(500));
          await p.clock.runFor(3000); await settled(p);
          const now = await read(id);
          const place = () => p.evaluate(() => { const s = getSelection(), el = s.anchorNode?.parentElement?.closest("p, .cm-line"); return { line: el?.textContent, at: s.anchorOffset, top: Math.round(el?.getBoundingClientRect().top ?? -1), same: !!el?.__kept }; });
          await p.evaluate(() => { getSelection().anchorNode.parentElement.closest("p, .cm-line").__kept = true; window.__watch(); });
          const before = await place();
          await put({ ...now, body: now.body.replace("Line 1 of the note", "From elsewhere"), at: now.at + 1000 }, now.rev);
          await until(async () => (await text.textContent()).includes("From elsewhere"), () => p.clock.runFor(250));
          await settled(p);
          const after = await place(), faded = (await p.evaluate(() => window.__seen())).filter((x) => /fades|new look|moves: .*(nb-page|n-read)|animationstart: .*(nb-page|n-read|ProseMirror)/.test(x));
          check(`${label}: a change from another device shows, with no fade`, (await text.textContent()).includes("From elsewhere") && !faded.length, faded);
          check(`${label}: and the cursor, its line and the place scrolled to stay`, before.same && JSON.stringify(after) === JSON.stringify(before), { before, after });
          await p.keyboard.press("Control+z"); await until(async () => !(await text.textContent()).includes("mine"), () => p.clock.runFor(100));
          const undone = await text.textContent();
          check(`${label}: Undo takes back what was written here, not the other device's change`, undone.includes("From elsewhere") && !undone.includes("mine"), undone.slice(0, 120));
          // dark begins by the clock, with the cursor in the note: the colours change, the note stays as it is
          if (look === "dark on a schedule") {
            await line.click(); await p.clock.runFor(3000); await settled(p);
            await p.evaluate(() => { getSelection().anchorNode.parentElement.closest("p, .cm-line").__kept = true; window.__watch(); });
            const light = await place(), mode = () => p.evaluate(() => document.documentElement.dataset.mode), was = await mode();
            await p.clock.fastForward("08:00:00");
            await until(async () => (await mode()) === "dark", () => p.clock.runFor(1000));
            await settled(p);
            const dark = await place(), seen = await p.evaluate(() => window.__seen()), is = await mode();
            check(`${label}: dark begins by the clock`, was === "light" && is === "dark", { was, is });
            const touched = seen.filter((x) => /(drawn again|moves|animationstart|transitionrun): .*(nb-page|n-read|nb-title|nb-body|ProseMirror|cm-)/.test(x));
            check(`${label}: and the open note isn't drawn again, moved or faded by itself`, !touched.length && seen.filter((x) => x === "the whole page fades").length <= 1, seen);
            check(`${label}: and its cursor, line and place scrolled to stay`, light.same && JSON.stringify(dark) === JSON.stringify(light), { light, dark });
          }
          await c.close();
        }
      }
      // A long note is written out a moment after the keys: a change from another device that comes in just then. The
      // page's clock stands still but for small steps, so those words are surely still waiting when it does.
      const label = `${where}, a long note`, id = crypto.randomUUID();
      await put({ id, title: `Still ${label}`, type: "rich", body: Array.from({ length: 600 }, (_, i) => `<p>Line ${i} of the note here</p>`).join(""), at: +noon, created: +noon }, 0);
      const c = await b.newContext(screen), p = await c.newPage();
      p.setDefaultTimeout(20000);
      p.on("pageerror", (e) => errs.push(`${label}: ${e.message}`));
      await p.clock.install({ time: noon });
      await p.addInitScript(recorder);
      await p.goto(URL + "?e2e");
      await p.locator(".n-list, .n-nav").getByText(`Still ${label}`, { exact: true }).first().click();
      const text = p.locator(".nb-page .ProseMirror").first(), line = text.getByText("Line 5 of the note here", { exact: true });
      await line.waitFor(); await p.clock.runFor(5000); await settled(p);
      await line.click(); await p.keyboard.press("End"); await p.clock.runFor(1000); await settled(p);
      const now = await read(id);
      await p.clock.pauseAt(await p.evaluate(() => Date.now() + 1000));
      await p.keyboard.type(" TYPED");
      await put({ ...now, body: now.body.replace("Line 1 of", "From elsewhere 1 of"), at: now.at + 1000 }, now.rev);
      await sleep(300); // (the server's word of it reaches the page)
      for (let i = 0; i < 15; i++) { await p.clock.runFor(10); await sleep(60); }
      const all = async () => Promise.all((await (await fetch(URL + "api/notebook")).json()).notes.map(async (n) => (await read(n.id)).body));
      const kept = await until(async () => { const l = await all(); return l.some((x) => x.includes("TYPED")) && l.some((x) => x.includes("From elsewhere 1 of")); }, () => p.clock.runFor(500));
      check(`${label}: words typed as another device's change comes in are kept, and so is the change`, kept, { typed: (await all()).some((x) => x.includes("TYPED")) });
      await c.close();
    }
  } finally { await b.close(); srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
  check("no page errors", !errs.length, errs);
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "    "} ${k}${v === "ok" ? "" : ": " + v}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
