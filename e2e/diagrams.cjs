// A note may come from anyone: a diagram in it asks nothing of any other site, neither while it's drawn nor after, and
// changes nothing outside its own box. Every kind of diagram that takes styles, pictures or links is drawn with addresses
// of a site that isn't there, in a rich note and a Markdown one, read, written and printed. Also: links in a diagram open
// once, in a tab of their own (in the Android app, in the phone's browser), a missing piece of Notes is never called a
// mistake in the note, diagrams are drawn offline, dates under a Gantt chart never run into each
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

// name → [the diagram, what comes of it: drawn, or the words in its place]. Where Mermaid takes no address in a style at
// all, that's a mistake on its line; the same kind is then also drawn with styles it takes.
const DRAWN = "drawn", PICTURE = "This diagram can't be drawn: pictures from other places aren't shown in diagrams";
const mistake = (line) => `This diagram can't be drawn yet: there's a mistake on line ${line}`;
const REQUIREMENT = "requirementDiagram\n requirement one {\n id: 1\n text: words\n risk: high\n verifymethod: test\n }\n element two {\n type: thing\n }\n two - satisfies -> one\n";
const CASES = {
  "flowchart, styles": [`graph TD\n A[One] --> B[Two]\n classDef x background-image:url(${at("flow-class")}),fill:#eee\n class A x\n style B mask-image:url(${at("flow-style")})\n linkStyle 0 mask-image:url(${at("flow-line")})`, mistake(3)],
  "flowchart, a picture box": [`flowchart TD\n A@{ img: "${at("flow-box")}", label: "One", w: 60, h: 60 } --> B`, PICTURE],
  "flowchart, a picture in words": [`graph TD\n A["<img src='${at("flow-words")}'> One"] --> B`, PICTURE],
  "class diagram": [`classDiagram\n class One\n One <|-- Two\n classDef x background-image:url(${at("class-class")})\n cssClass "One" x\n style Two mask-image:url(${at("class-style")})`, mistake(4)],
  "state diagram": [`stateDiagram-v2\n [*] --> One\n One --> Two\n classDef x mask-image:url(${at("state-mask")}),background-image:url(${at("state-back")})\n class One x`, DRAWN],
  "table diagram": [`erDiagram\n CUST ||--o{ ORD : has\n classDef x background-image:url(${at("er-class")})\n class CUST x\n style ORD mask-image:url(${at("er-style")})`, mistake(3)],
  "requirement diagram": [REQUIREMENT + ` classDef x background-image:url(${at("req-class")})\n class one x\n style two mask-image:url(${at("req-style")})`, mistake(12)],
  "block diagram": [`block-beta\n columns 2\n a["One"] b["Two"]\n classDef x mask-image:url(${at("block-class")})\n class a x\n style b background-image:url(${at("block-style")})`, DRAWN],
  "sequence, a picture": [`sequenceDiagram\n participant A\n participant B\n properties A: {"icon": "${at("seq-icon")}"}\n A->>B: Hello`, PICTURE],
  "its own settings": [`%%{init: {"theme":"base","themeCSS":".node{background:url(${at("set-css")})}"}}%%\ngraph TD\n A --> B`, DRAWN],
  "styles for the page": [`stateDiagram-v2\n [*] --> One\n classDef x fill:red} body{opacity:0.5\n class One x`, "This diagram can't be drawn yet: check how it's written"],
  "flowchart, its own styles": ["graph TD\n A[One] --> B[Two]\n classDef x fill:#eee\n class A x\n style B fill:#ddd\n linkStyle 0 stroke:#333", DRAWN],
  "class diagram, its own styles": ["classDiagram\n class One\n One <|-- Two\n classDef x fill:#eee\n cssClass \"One\" x\n style Two fill:#ddd", DRAWN],
  "table diagram, its own styles": ["erDiagram\n CUST ||--o{ ORD : has\n classDef x fill:#eee\n class ORD x\n style CUST fill:#ddd", DRAWN],
  "requirement diagram, its own styles": [REQUIREMENT + " classDef x fill:#eee\n class one x\n style two fill:#ddd", DRAWN],
  "styles that place it over the page": ["stateDiagram-v2\n [*] --> One\n classDef x fill:red,position:fixed,inset:0\n class One x", DRAWN],
};
const LINKS = `graph TD\n A[Open this] --> B[Plain]\n click A "${at("link")}" _blank`;
const GANTT = "gantt\n title Plan\n dateFormat YYYY-MM-DD\n section Design\n Sketches :done, a, 2026-01-01, 30d\n Review :active, b, after a, 20d\n section Build\n First part :crit, c, after b, 45d\n Second part :d, after c, 30d";
const PIE = 'pie\n "One" : 3\n "Two" : 4', CHART = 'xychart-beta\n title "Rain"\n x-axis [Jan, Feb, Mar]\n y-axis "mm" 0 --> 60\n bar [50, 30, 40]';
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
    await put("Diagram pie", "rich", rich([PIE]));
    await put("Diagram chart", "rich", rich([CHART]));
    await put("Diagram pair", "rich", rich(["graph TD\n A --> B", "graph TD\n C --> D"]));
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
            check(`${label}: ${name}`, got[i] === want, got[i]);
          });
          const over = await p.evaluate(() => [[5, 5], [innerWidth / 2, 20], [innerWidth - 5, innerHeight - 5]].filter(([x, y]) => document.elementFromPoint(x, y)?.closest(".nb-drawn")));
          check(`${label}: no diagram lies over the app`, !over.length, over);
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
        // (the app's own account, with no server's notes: the diagram is written there)
        await fresh(() => { window.__opened = []; window.Capacitor = { getPlatform: () => "android", isNativePlatform: () => true, Plugins: { Browser: { open: ({ url }) => { window.__opened.push(url); } } } }; }); await sleep(1500);
        const here = p.locator("button:visible", { hasText: /^On this phone/ }); if (await here.count()) { await here.first().click(); await sleep(1500); }
        await p.getByRole("button", { name: /^New note$/ }).first().click(); await sleep(1500);
        const page = p.locator(".ProseMirror:visible").first(); await page.click();
        await p.keyboard.type("```mermaid "); await p.keyboard.type(`graph TD; A[Open] --> B; click A "${at("link")}" _blank`);
        const link = p.locator(".nb-drawn-svg a").first(); await link.waitFor(); await sleep(800);
        await link.click(); await sleep(800);
        const opened = await p.evaluate(() => window.__opened);
        check("Android app: a link in a diagram opens in the phone's browser, not in the app", opened.length === 1 && p.url().startsWith(URL) && !asked.size, { opened, asked: [...asked] });
        await c.close(); continue;
      }

      // dates under a Gantt chart
      await open("Diagram dates"); await settled();
      const dates = await p.evaluate(() => [...document.querySelectorAll(".nb-drawn-svg .grid .tick text")].map((t) => { const r = t.getBoundingClientRect(); return [t.textContent, Math.round(r.left), Math.round(r.right)]; }));
      check(`${where}: a Gantt chart's dates never run into each other`, dates.length > 1 && dates.every((d, i) => !i || d[1] > dates[i - 1][2]), dates);
      await open("Diagram chart"); await settled();
      const axis = await p.evaluate(() => { const all = (q) => [...document.querySelectorAll(q)].map((t) => t.getBoundingClientRect()); return [Math.max(...all(".left-axis .title text").map((r) => r.right)), Math.min(...all(".left-axis .label text").map((r) => r.left))]; });
      check(`${where}: a chart's axis title stands clear of its numbers`, axis[0] < axis[1], axis);
      const frames = () => p.locator("iframe[aria-hidden=true]").count();
      check(`${where}: the frame diagrams are drawn in goes once it's idle`, await until(async () => !(await frames()), 30_000), await frames());
      await c.close();
    }

    // a piece that's gone (Notes was updated) is no mistake in the note: the page loads again, once, and when the piece
    // can be had the diagram is drawn
    const LOST = "This diagram can't be drawn yet: Notes couldn't load what draws it", view = { viewport: { width: 1280, height: 800 } };
    for (const [what, gone] of [["a kind of diagram", (r) => /pieDiagram/.test(r.url())], ["what draws diagrams", (r) => /drawnFrame/.test(r.url()) && r.frame().parentFrame()]]) {
      const c = await b.newContext({ ...view, serviceWorkers: "block" }), p = await c.newPage(); p.setDefaultTimeout(15000);
      let away = false, loads = 0; p.on("request", (r) => { if (r.isNavigationRequest() && r.frame() === p.mainFrame()) loads++; });
      await c.route(/\/assets\/(pieDiagram|drawnFrame)/, (r) => (away && gone(r.request()) ? r.fulfill({ status: 404, body: "" }) : r.continue()));
      const show = (t) => p.locator(".n-list").getByText(t, { exact: true }).first().click(), shown = (q) => p.locator(q).first().waitFor().then(() => true, () => false);
      await p.goto(URL + "?e2e");
      if (what === "a kind of diagram") { await show("Diagram links"); await shown(".nb-drawn-svg svg"); }
      away = true; await show("Diagram pie");
      check(`${what} is missing: the page loads again`, await until(() => loads === 2), loads);
      await sleep(2000); await show("Diagram dates"); await sleep(500); await show("Diagram pie"); await shown(".nb-drawn-err");
      const said = await p.locator(".nb-drawn").first().innerText();
      check(`${what} is missing: it says so, and loads only once`, said.trim() === LOST && loads === 2, { said, loads });
      away = false; await show("Diagram dates"); await sleep(500); await show("Diagram pie");
      check(`${what} is back: the diagram is drawn`, await shown(".nb-drawn-svg svg"), await p.locator(".nb-drawn").first().innerText());
      await c.close();
    }
    // the frame goes away in the middle of a drawing: the next one is drawn all the same (the minute's wait cut short)
    {
      const c = await b.newContext({ ...view, serviceWorkers: "block" }), p = await c.newPage(); p.setDefaultTimeout(15000);
      await c.addInitScript(() => {
        if (window === top) { const wait = window.setTimeout; window.setTimeout = (f, ms, ...a) => wait(f, ms === 60_000 ? 3000 : ms, ...a); return; }
        let draw; Object.defineProperty(window, "notesDraw", { set: (f) => { draw = f; }, get: () => (top.__taken ? draw : (x) => { top.__taken = true; draw(x); frameElement.remove(); return new Promise(() => {}); }) });
      });
      await p.goto(URL + "?e2e"); await p.locator(".n-list").getByText("Diagram pair", { exact: true }).first().click();
      await until(() => p.evaluate(() => document.querySelectorAll(".nb-drawn-svg, .nb-drawn-err").length === 2));
      const got = await p.evaluate(() => [...document.querySelectorAll(".nb-drawn")].map((x) => (x.querySelector("svg") && !x.querySelector(".nb-drawn-err") ? "drawn" : x.textContent.trim())));
      check("a frame taken away mid-drawing doesn't hold up the next diagram", got[0] === "This diagram can't be drawn yet: it took too long" && got[1] === "drawn", got);
      await c.close();
    }
    // with no server, a kind of diagram never drawn before
    {
      const c = await b.newContext(view), p = await c.newPage(); p.setDefaultTimeout(15000);
      await p.goto(URL + "?e2e");
      const kept = await until(() => p.evaluate(async () => { if (!navigator.serviceWorker?.controller) return false; for (const k of await caches.keys()) if ((await (await caches.open(k)).keys()).some((r) => r.url.includes("pieDiagram"))) return true; return false; }).catch(() => false), 30_000);
      await p.locator(".n-list").getByText("Diagram links", { exact: true }).first().click();
      const online = await p.locator(".nb-drawn-svg svg").first().waitFor().then(() => true, () => false);
      check("kept for offline, a diagram is drawn", kept && online, { kept, said: await p.locator(".nb-drawn").allInnerTexts() });
      await sleep(3000); srv.kill(); await until(() => srv.exitCode !== null || srv.signalCode);
      await p.locator(".n-list").getByText("Diagram pie", { exact: true }).first().click();
      const drawn = await p.locator(".nb-drawn-svg svg").first().waitFor().then(() => true, () => false);
      check("offline, a kind of diagram never drawn before is drawn", kept && drawn, { kept, said: await p.locator(".nb-drawn").allInnerTexts() });
      await c.close();
    }
  } finally { await b.close(); srv.kill(); await sleep(300); fs.rmSync(data, { recursive: true, force: true }); }
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`);
  if (errs.length) console.log("page errors:\n" + errs.join("\n"));
  process.exit(Object.values(results).some((v) => v !== "ok") || errs.length ? 1 : 0);
})().catch((e) => { for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`); console.error(e.message.split("\n").slice(0, 3).join("\n")); process.exit(1); });
