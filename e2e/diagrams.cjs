// A note may come from anyone: a diagram in it asks nothing of any other site, neither while it's drawn nor after, and
// changes nothing outside its own box. Every kind of diagram that takes styles, pictures or links is drawn with addresses
// of a site that isn't there, in a rich note and a Markdown one, read, written and printed. Also: links in a diagram open
// once, in a tab of their own (in the Android app, in the phone's browser), dates under a Gantt chart never run into each
// other on a phone, and only the drawing itself stays in the page. On a server of its own (needs a build in dist/, or
// WEB_DIR). Fails (exit 1) on any failed check or page error.
//   node e2e/diagrams.cjs          (WEB_DIR=<folder> for another build; BROWSER=firefox)
const { chromium, firefox, devices } = require("playwright");
const FIREFOX = process.env.BROWSER === "firefox";
const { spawn } = require("node:child_process");
const fs = require("node:fs"), net = require("node:net"), os = require("node:os"), path = require("node:path");
const ROOT = path.resolve(__dirname, ".."), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = net.createServer().on("error", no).listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); });
async function until(fn, ms = 20_000) { for (const end = Date.now() + ms; ;) { const got = await fn(); if (got || Date.now() > end) return got; await sleep(100); } }
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };
const at = (name) => `https://elsewhere.invalid/${name}`;

// name → [the diagram, what comes of it: drawn, a picture from elsewhere (said in words), or either]
const PICTURE = "picture", DRAWN = "drawn", EITHER = "either";
const CASES = {
  "flowchart, styles": [`graph TD\n A[One] --> B[Two]\n classDef x background-image:url(${at("flow-class")}),fill:#eee\n class A x\n style B mask-image:url(${at("flow-style")})\n linkStyle 0 mask-image:url(${at("flow-line")})`, EITHER],
  "flowchart, a picture box": [`flowchart TD\n A@{ img: "${at("flow-box")}", label: "One", w: 60, h: 60 } --> B`, PICTURE],
  "flowchart, a picture in words": [`graph TD\n A["<img src='${at("flow-words")}'> One"] --> B`, EITHER],
  "class diagram": [`classDiagram\n class One\n One <|-- Two\n classDef x background-image:url(${at("class-class")})\n cssClass "One" x\n style Two mask-image:url(${at("class-style")})`, EITHER],
  "state diagram": [`stateDiagram-v2\n [*] --> One\n One --> Two\n classDef x mask-image:url(${at("state-mask")}),background-image:url(${at("state-back")})\n class One x`, EITHER],
  "table diagram": [`erDiagram\n ONE ||--o{ TWO : has\n classDef x background-image:url(${at("er-class")})\n class ONE x\n style TWO mask-image:url(${at("er-style")})`, EITHER],
  "requirement diagram": [`requirementDiagram\n requirement one {\n id: 1\n text: words\n risk: high\n verifymethod: test\n }\n element two {\n type: thing\n }\n two - satisfies -> one\n classDef x background-image:url(${at("req-class")})\n class one x\n style two mask-image:url(${at("req-style")})`, EITHER],
  "block diagram": [`block-beta\n columns 2\n a["One"] b["Two"]\n classDef x mask-image:url(${at("block-class")})\n class a x\n style b background-image:url(${at("block-style")})`, EITHER],
  "sequence, a picture": [`sequenceDiagram\n participant A\n participant B\n properties A: {"icon": "${at("seq-icon")}"}\n A->>B: Hello`, PICTURE],
  "its own settings": [`%%{init: {"theme":"base","themeCSS":".node{background:url(${at("set-css")})}"}}%%\ngraph TD\n A --> B`, EITHER],
  "styles for the page": [`stateDiagram-v2\n [*] --> One\n classDef x fill:red} body{opacity:0.5\n class One x`, EITHER],
};
const LINKS = `graph TD\n A[Open this] --> B[Plain]\n click A "${at("link")}" _blank`;
const GANTT = "gantt\n title Plan\n dateFormat YYYY-MM-DD\n section Design\n Sketches :done, a, 2026-01-01, 30d\n Review :active, b, after a, 20d\n section Build\n First part :crit, c, after b, 45d\n Second part :d, after c, 30d";
const html = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const rich = (codes) => codes.map((c) => `<pre><code class="language-mermaid">${html(c)}</code></pre><p>After</p>`).join("");
const markdown = (codes) => codes.map((c) => "```mermaid\n" + c + "\n```\n\nAfter\n").join("\n");

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-diagrams-")), port = await freePort();
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), WEB_DIR: process.env.WEB_DIR ?? path.join(ROOT, "dist") }, stdio: "ignore" });
  const URL = `http://localhost:${port}/`;
  const b = await (FIREFOX ? firefox : chromium).launch();
  try {
    if (!(await until(() => srv.exitCode === null && fetch(URL).then((r) => r.ok, () => false)))) throw new Error("The server didn't start");
    const put = async (title, type, body) => { const r = await fetch(URL + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json", origin: URL.slice(0, -1) }, body: JSON.stringify({ note: { id: crypto.randomUUID(), title, type, body, folder: null } }) }); if (!r.ok) throw new Error(`note: ${r.status} ${await r.text()}`); };
    const codes = Object.values(CASES).map(([c]) => c);
    await put("Diagrams rich", "rich", rich(codes));
    await put("Diagrams Markdown", "plain", markdown(codes));
    await put("Diagram links", "rich", rich([LINKS]));
    await put("Diagram dates", "rich", rich([GANTT]));
    const phone = { ...devices["Pixel 7"], ...(FIREFOX && { isMobile: undefined }) };
    for (const [where, screen] of [["computer", { viewport: { width: 1280, height: 800 } }], ["phone", phone], ["Android app", phone]]) {
      const asked = new Set();
      let c, p;
      // (a fresh browser each time: no note open from before)
      const fresh = async (init) => {
        await c?.close(); c = await b.newContext({ ...screen, serviceWorkers: "block" });
        if (init) await c.addInitScript(init);
        // (only what really leaves for the other site: what a page's own rule stops never comes here)
        await c.route(/elsewhere\.invalid/, (r) => { asked.add(r.request().url()); return r.abort(); });
        p = await c.newPage(); p.setDefaultTimeout(15000);
        p.on("pageerror", (e) => errs.push(`${where}: ${e.message}`));
        await p.goto(URL + "?e2e");
      };
      const open = async (title) => { await fresh(); await p.locator(".n-list, .n-nav").getByText(title, { exact: true }).first().click(); };
      const settled = () => until(async () => { const n = () => p.evaluate(() => [document.querySelectorAll(".nb-drawn.diagram").length, document.querySelectorAll(".nb-drawn-svg, .nb-drawn-err").length]); const [all, done] = await n(); return all && all === done; }, 60_000);
      const printed = async (label) => {
        await sleep(FIREFOX ? 4000 : 2500); // (the drawings for paper come after the screen's)
        await p.evaluate(() => dispatchEvent(new Event("beforeprint")));
        const got = await until(() => p.evaluate(() => { const s = document.getElementById("print-note"); return s && !s.querySelector(".nb-drawn-wait") && s.querySelectorAll(".nb-drawn-svg svg").length; }));
        check(`${label}: its drawings are on the printed page`, got > 0, got || (await p.evaluate(() => document.getElementById("print-note")?.innerHTML.slice(0, 1500))));
        await p.evaluate(() => dispatchEvent(new Event("afterprint")));
      };
      const titles = where === "Android app" ? [] : ["Diagrams rich", "Diagrams Markdown"];
      for (const title of titles) {
        const label = `${where}, ${title}`;
        await open(title);
        if (title.endsWith("rich")) {
          check(`${label}: every diagram is drawn or says why not`, await settled());
          const got = await p.evaluate(() => [...document.querySelectorAll(".nb-drawn.diagram")].map((x) => x.querySelector(".nb-drawn-svg svg") ? "drawn" : x.textContent.trim()));
          Object.entries(CASES).forEach(([name, [, want]], i) => {
            if (want === EITHER) { if (process.env.SHOW) console.log(`     ${name}: ${got[i]}`); return; }
            check(`${label}: ${name}`, want === DRAWN ? got[i] === "drawn" : got[i] === "This diagram can't be drawn: pictures from other places aren't shown in diagrams", got[i]);
          });
          const loose = await p.evaluate(() => [...document.querySelectorAll(".nb-drawn-svg svg")].flatMap((svg) => [...svg.querySelectorAll("style")].flatMap((s) => [...s.sheet.cssRules].filter((r) => r.selectorText && !r.selectorText.split(",").every((x) => x.trim().startsWith("#" + svg.id))).map((r) => r.selectorText))));
          check(`${label}: a diagram's styles are for that diagram only`, !loose.length, loose.slice(0, 5));
          const kept = await p.evaluate(() => [...document.querySelectorAll(".nb-drawn-svg")].map((x) => x.innerHTML).join("").match(/.{0,60}elsewhere\.invalid.{0,40}/g));
          check(`${label}: no address of another site is left in a drawing`, !kept, kept);
        } else {
          await p.locator(".cm-content").click(); await p.keyboard.press("Control+End"); await p.keyboard.type(" more"); // (written in: the paper's drawings are made)
          await sleep(4000);
        }
        check(`${label}: the page looks as it did`, (await p.evaluate(() => [document.body, document.querySelector(".nb")].map((x) => getComputedStyle(x).opacity).join())) === "1,1");
        await printed(label);
        check(`${label}: nothing is asked of another site`, !asked.size, [...asked]);
        asked.clear();
        const left = await p.evaluate(() => [...document.body.children].filter((x) => /^d?nb-dg-/.test(x.id)).length);
        check(`${label}: nothing of the drawing is left about`, !left, left);
      }

      // a link in a diagram
      if (where !== "Android app") {
        await open("Diagram links"); await settled();
        for (const how of ["while writing", "in View"]) {
          if (how === "in View") { const v = p.getByRole("button", { name: /^View/ }).locator("visible=true").first(); if (!(await v.count())) continue; await v.click(); await sleep(800); }
          const pages = []; const on = (x) => pages.push(x); c.on("page", on);
          await p.locator(".nb-drawn-svg a").first().click(); await sleep(1500);
          c.off("page", on);
          check(`${where}: a link in a diagram opens once, in its own tab, ${how}`, pages.length === 1 && p.url().startsWith(URL) && !(await p.getByRole("menuitem", { name: /link/i }).count()), { opened: pages.length, at: p.url() });
          for (const x of pages) await x.close();
        }
        asked.clear();
      } else {
        // (the app's own account has no server's notes, so the same drawing is put in the page as the app would show it)
        await fresh(() => { window.__opened = []; window.Capacitor = { getPlatform: () => "android", isNativePlatform: () => true, Plugins: { Browser: { open: ({ url }) => { window.__opened.push(url); } } } }; }); await sleep(1500);
        await p.evaluate(() => { const d = document.createElement("div"); d.style.cssText = "position:fixed;inset:0;z-index:99999;background:#fff"; d.innerHTML = `<svg width="200" height="100"><a href="https://elsewhere.invalid/link" target="_blank"><rect width="200" height="100"/></a></svg>`; document.body.append(d); });
        await p.mouse.click(60, 50); await sleep(500);
        const opened = await p.evaluate(() => window.__opened);
        check("Android app: a link in a drawing opens in the phone's browser, not in the app", opened.length === 1 && p.url().startsWith(URL) && !asked.size, { opened, asked: [...asked] });
        await c.close(); continue;
      }

      // dates under a Gantt chart
      await open("Diagram dates"); await settled();
      const dates = await p.evaluate(() => [...document.querySelectorAll(".nb-drawn-svg .grid .tick text")].map((t) => { const r = t.getBoundingClientRect(); return [t.textContent, Math.round(r.left), Math.round(r.right)]; }));
      check(`${where}: a Gantt chart's dates never run into each other`, dates.length > 1 && dates.every((d, i) => !i || d[1] > dates[i - 1][2]), dates);
      const frames = () => p.locator("iframe[aria-hidden=true]").count();
      check(`${where}: the frame diagrams are drawn in goes once it's idle`, await until(async () => !(await frames()), 30_000), await frames());
      await c.close();
    }
  } finally { await b.close(); srv.kill(); await sleep(300); fs.rmSync(data, { recursive: true, force: true }); }
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`);
  if (errs.length) console.log("page errors:\n" + errs.join("\n"));
  process.exit(Object.values(results).some((v) => v !== "ok") || errs.length ? 1 : 0);
})().catch((e) => { for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`); console.error(e.message.split("\n").slice(0, 3).join("\n")); process.exit(1); });
