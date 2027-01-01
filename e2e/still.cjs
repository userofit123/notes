// With nothing changed, nothing on the page fades, moves or is drawn again; and a change from another device comes in
// quietly: the rest of the note stays as it is drawn, with the cursor, the place scrolled to and Undo kept. In a real
// browser, on a computer and on a phone, on a server of its own (needs a build in dist/, or WEB_DIR). The minutes go by
// on the browser's own stand-in clock. Fails (exit 1) on any failed check or page error.
//   node e2e/still.cjs
const { chromium, devices } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const ROOT = path.resolve(__dirname, ".."), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };

// what is drawn again, kept from window.__watch() on: whole-page fades, animations, parts put in or taken out, and a new look
function recorder() {
  const seen = []; let on = false;
  const add = (what) => { if (on) seen.push(what); };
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
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-still-")), port = 21000 + Math.floor(Math.random() * 9000);
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), WEB_DIR: process.env.WEB_DIR ?? path.join(ROOT, "dist") }, stdio: "ignore" });
  const URL = `http://localhost:${port}/`;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(URL)).ok) break; } catch {} await sleep(100); }
  const ask = async (p, method, body) => { const r = await fetch(URL + "api/" + p, { method, headers: { "content-type": "application/json", origin: URL.slice(0, -1) }, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`); return r.json(); };
  const put = (note, base) => ask("notebook/note", "PUT", { note: { set: {}, enc: 0, ...note }, base, from: "another device" });
  const b = await chromium.launch();
  try {
    const noon = new Date(2026, 0, 5, 12, 0, 0), schedule = { mode: "schedule", darkFrom: "20:00", darkTo: "07:00" };
    for (const [where, screen] of [["computer", { viewport: { width: 1280, height: 800 } }], ["phone", devices["Pixel 7"]]]) {
      for (const [look, theme] of [["as it comes", {}], ["dark on a schedule", schedule], ["a wallpaper for each part of the day", { byTime: true }]]) {
        for (const type of ["rich", "plain"]) {
          const label = `${where}, ${type === "rich" ? "rich" : "Markdown"}, ${look}`, id = crypto.randomUUID(), title = `Still ${label}`;
          const words = (second) => Array.from({ length: 60 }, (_, i) => (i === 1 ? second : `Line ${i} of the note`)).map((t) => (type === "rich" ? `<p>${t}</p>` : t)).join(type === "rich" ? "" : "\n");
          await put({ id, title, body: words("Line 1 of the note"), type, at: +noon, created: +noon }, 0);
          const c = await b.newContext(screen), p = await c.newPage();
          p.setDefaultTimeout(10000);
          p.on("pageerror", (e) => errs.push(`${label}: ${e.message}`));
          await p.clock.install({ time: noon });
          await p.addInitScript(recorder);
          await p.addInitScript((t) => localStorage.setItem("notes:theme", JSON.stringify(t)), theme);
          await p.goto(URL);
          await p.locator(".n-list, .n-nav").getByText(title, { exact: true }).first().click();
          const text = p.locator(type === "rich" ? ".ProseMirror" : ".nb-plain .cm-content"), line = text.getByText("Line 20 of the note", { exact: true });
          await line.waitFor();
          await p.clock.runFor(5000); await sleep(600); // (opening it is over)
          await p.evaluate(() => window.__watch());
          for (let i = 0; i < 6; i++) { await p.clock.runFor(60_000); await sleep(60); }
          const idle = await p.evaluate(() => window.__seen());
          check(`${label}: six minutes with nothing changed, nothing is drawn again`, !idle.length, idle);

          // a word written here, then the second line changed on another device
          await line.click(); await p.keyboard.press("End"); await p.keyboard.type(" mine");
          for (let i = 0; i < 40; i++) { await p.clock.runFor(500); const n = (await ask("notebook/read", "POST", { ids: [id] })).notes[0]; if (n.body.includes("mine")) break; }
          const now = (await ask("notebook/read", "POST", { ids: [id] })).notes[0];
          await p.clock.runFor(3000); await sleep(400);
          const place = () => p.evaluate(() => { const s = getSelection(), el = s.anchorNode?.parentElement?.closest("p, .cm-line"); return { line: el?.textContent, at: s.anchorOffset, top: Math.round(el?.getBoundingClientRect().top ?? -1), same: !!el?.__kept }; });
          await p.evaluate(() => { getSelection().anchorNode.parentElement.closest("p, .cm-line").__kept = true; window.__watch(); });
          const before = await place();
          await put({ ...now, body: now.body.replace("Line 1 of the note", "From elsewhere"), at: now.at + 1000 }, now.rev);
          for (let i = 0; i < 40 && !(await text.textContent()).includes("From elsewhere"); i++) { await p.clock.runFor(250); await sleep(50); }
          const after = await place(), faded = (await p.evaluate(() => window.__seen())).filter((x) => /fades|new look|moves: .*(nb-page|n-read)|animationstart: .*(nb-page|n-read|ProseMirror)/.test(x));
          check(`${label}: a change from another device shows, with no fade`, (await text.textContent()).includes("From elsewhere") && !faded.length, faded);
          check(`${label}: and the cursor, its line and the place scrolled to stay`, before.same && JSON.stringify(after) === JSON.stringify(before), { before, after });
          await p.keyboard.press("Control+z"); await p.clock.runFor(500);
          const undone = await text.textContent();
          check(`${label}: Undo takes back what was written here, not the other device's change`, undone.includes("From elsewhere") && !undone.includes("mine"), undone.slice(0, 120));
          await c.close();
        }
      }
    }
  } finally { await b.close(); srv.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
  check("no page errors", !errs.length, errs);
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "    "} ${k}${v === "ok" ? "" : ": " + v}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
