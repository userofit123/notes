// The screens at their edges, in a real browser on the built app (dist/): a long Markdown note printed whole, menus inside
// the window, pictures and Word's lists pasted, narrow windows, short phones, Back, input methods, long messages, and the
// structure a screen reader gets. Starts its own servers. Fails (exit 1) on any failed check or page error.
//   node e2e/screens.cjs [screenshot dir]        (BROWSER=firefox for Firefox)
const pw = require("playwright");
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), { spawn } = require("child_process");
const ROOT = path.resolve(__dirname, ".."), FF = process.env.BROWSER === "firefox", out = process.argv[2];
const results = {}, errs = [], kids = [], dirs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 700); };
const shot = (p, n) => (out ? p.screenshot({ path: `${out}/${n}.png` }) : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const temp = (n) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `notes-${n}-`)); dirs.push(d); return d; };
async function serve(env) {
  const port = await new Promise((ok) => { const s = http.createServer().listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); });
  const k = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, DATA_DIR: temp("data"), PORT: String(port), WEB_DIR: path.join(ROOT, "dist"), ...env }, stdio: "ignore" });
  kids.push(k);
  const url = `http://localhost:${port}/`;
  for (let i = 0; i < 100; i++) { if (await fetch(url + "api/auth/status").then((r) => r.ok, () => false)) return url; await sleep(100); }
  throw new Error("the server didn't start");
}
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

(async () => {
  const docs = temp("docs"); fs.writeFileSync(path.join(docs, "one.md"), "# One\n");
  const URL = await serve({ AUTH: "off", NOTES_FILES: `Docs=${docs}:rw` }), withAuth = await serve({});
  const b = await pw[FF ? "firefox" : "chromium"].launch();
  const PHONE = { hasTouch: true, ...(FF ? {} : { isMobile: true }), userAgent: pw.devices["Pixel 7"].userAgent };
  const page = async (width, height, { url = URL, theme, text, ...opts } = {}) => {
    const c = await b.newContext({ viewport: { width, height }, ...opts }), p = await c.newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => errs.push(e.message));
    await p.addInitScript(([t]) => { localStorage.setItem("notes:theme", JSON.stringify({ mode: "light", ...(t ?? {}) })); window.print = () => { window.printed = (window.printed ?? 0) + 1; }; }, [theme]);
    await p.goto(url); await p.waitForSelector(".nb, form");
    if (text) await p.addStyleTag({ content: `html { font-size: ${text}% !important } :root { --fs-body: ${14 * text / 100}px !important; --fs-small: ${13 * text / 100}px !important }` });
    return p;
  };
  let d = null;
  const part = async (name, f) => { try { await f(); } catch (e) { check(name, false, String(e.message).slice(0, 400)); if (out) for (const c of b.contexts()) for (const q of c.pages()) await shot(q, `failed-${name.replace(/\W+/g, "-")}-${q.viewportSize().width}`); } await d.keyboard.press("Escape"); await sleep(150); if (await d.locator(".ctx").count()) await d.keyboard.press("Escape"); for (const c of b.contexts()) if (c !== d.context()) await c.close(); };
  const saved = (p) => p.waitForFunction(() => document.querySelector(".nb-state")?.textContent.trim() === "Saved", null, { timeout: 10000 });
  const box = (p, sel) => p.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } : null; }, sel);
  const add = async (p, kind, title) => { if (kind === "New note") await p.locator(".nb-top .nb-newbtn, .nb-top [aria-label='New note']").first().click(); else { await p.locator(".nb-top .nb-newmore").click(); await p.locator(".ctx").getByText(kind, { exact: true }).click(); } await p.locator(".nb-title").fill(title); };
  // a phone opens on a blank note: from there to the list
  const toList = async (p) => { await p.locator(".nb-backonly").waitFor(); await p.locator(".nb-backonly").tap(); await p.locator(".nb-backonly").waitFor({ state: "hidden" }); await sleep(500); };
  // (through the real clipboard: Firefox gives a made-up paste no words)
  const paste = async (p, html, text = "x") => {
    await p.evaluate(([h, t]) => addEventListener("copy", (e) => { if (h) e.clipboardData.setData("text/html", h); e.clipboardData.setData("text/plain", t); e.preventDefault(); e.stopImmediatePropagation(); }, { capture: true, once: true }), [html, text]);
    await p.keyboard.press("Control+c"); await p.keyboard.press("Control+v");
  };

  d = await page(1280, 720);

  // ---- the structure, and the first Tab ----
  await part("the first Tab stop can be seen", async () => {
    const stops = await d.evaluate(() => [...document.querySelectorAll(".sr-only")].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.tagName));
    check("the first Tab stop can be seen", !stops.length, stops);
  });

  // ---- printing ----
  const LINES = Array.from({ length: 400 }, (_, i) => (i % 40 ? `Line ${i + 1} of the note` : `## Part ${i / 40 + 1}, line ${i + 1}`)).join("\n\n");
  await part("a long Markdown note prints whole", async () => {
    await add(d, "New Markdown note", "Long");
    await d.locator(".nb-plain .cm-content").fill(LINES + "\n\n- [x] done\n- [ ] to do\n\n**strong** last line", { timeout: 40000 });
    await saved(d);
    await d.locator("[aria-label='More for this note']").click();
    await d.locator(".ctx button", { hasText: /^More/ }).first().click(); await d.locator(".ctx-sub button", { hasText: /^Save as/ }).click(); await d.locator(".ctx-sub button", { hasText: /PDF/ }).evaluate((e) => e.click());
    await d.waitForFunction(() => window.printed);
    const got = await d.evaluate(() => { const s = document.querySelector("#print-note"); return { lines: new Set(s.textContent.match(/line \d+|Line \d+/gi).map((x) => x.toLowerCase())).size, last: s.textContent.includes("last line"), heads: s.querySelectorAll("h2").length, strong: s.querySelector("strong")?.textContent, boxes: s.querySelectorAll("input[type=checkbox]").length, editor: !!s.querySelector(".cm-content"), title: s.querySelector(".nb-title")?.value }; });
    check("a long Markdown note prints whole, as View shows it", got.lines === 400 && got.last && got.heads === 10 && got.strong === "strong" && got.boxes === 2 && !got.editor && got.title === "Long", got);
    if (!FF && out) await d.pdf({ path: `${out}/print-menu.pdf` });
    await d.evaluate(() => dispatchEvent(new Event("afterprint")));
    check("nothing is left after printing", await d.locator("#print-note").count() === 0);
    // the browser's own Print
    await d.evaluate(() => dispatchEvent(new Event("beforeprint")));
    const own = await d.evaluate(() => { const t = document.querySelector("#print-note")?.textContent ?? ""; return [t.includes("line 1"), t.includes("Line 400"), t.includes("last line")]; });
    await d.evaluate(() => dispatchEvent(new Event("afterprint")));
    check("the browser's own Print has the whole note too", own.every(Boolean), own);
    if (!FF && out) await d.pdf({ path: `${out}/print-browser.pdf` });
  });

  // pictures, a diagram and formulas, printed from edit mode
  await part("pictures and drawings print from edit mode", async () => {
    await add(d, "New Markdown note", "Drawn");
    await d.locator("input[type=file][accept='image/*']").first().setInputFiles({ name: "Dot.png", mimeType: "image/png", buffer: Buffer.from(PNG, "base64") });
    await d.waitForFunction(() => document.querySelector(".nb-plain .cm-content").textContent.includes("note-image:"));
    const dot = await d.evaluate(() => /!\[[^\]]*\]\(note-image:[\w-]+\)/.exec(document.querySelector(".nb-plain .cm-content").textContent)[0]);
    await d.locator(".nb-plain .cm-content").fill(`${dot}\n\n\`\`\`mermaid\ngraph TD; A-->B\n\`\`\`\n\n\`\`\`math\nE = mc^2\n\`\`\`\n\nInline $a^2$ here`);
    await saved(d);
    // opened afresh: nothing has been shown yet, only got ready
    await d.reload(); await d.waitForSelector(".nb");
    await d.locator(".n-item", { hasText: "Drawn" }).first().click(); await d.locator(".nb-plain .cm-content").waitFor();
    await sleep(6000);
    const own = await d.evaluate(() => {
      dispatchEvent(new Event("beforeprint"));
      const s = document.querySelector("#print-note"), got = { src: s.querySelector(".nb-pic img")?.getAttribute("src")?.slice(0, 5), diagram: !!s.querySelector(".nb-drawn.diagram svg"), formula: !!s.querySelector(".nb-drawn.math .katex"), inline: !!s.querySelector(".nb-math .katex") };
      dispatchEvent(new Event("afterprint")); return got;
    });
    check("the browser's own Print has pictures and drawings", own.src === "blob:" && own.diagram && own.formula && own.inline, own);
    await d.evaluate(() => { window.printed = 0; });
    await d.locator("[aria-label='More for this note']").click();
    await d.locator(".ctx button", { hasText: /^More/ }).first().click(); await d.locator(".ctx-sub button", { hasText: /^Save as/ }).click(); await d.locator(".ctx-sub button", { hasText: /PDF/ }).evaluate((e) => e.click());
    await d.waitForFunction(() => window.printed);
    const pdf = await d.evaluate(() => { const s = document.querySelector("#print-note"); return { pic: s.querySelector(".nb-pic img")?.naturalWidth, diagram: !!s.querySelector(".nb-drawn.diagram svg"), formula: !!s.querySelector(".nb-drawn.math .katex") }; });
    check("the PDF item prints the diagram and the formula", pdf.pic === 1 && pdf.diagram && pdf.formula, pdf);
    if (!FF && out) await d.pdf({ path: `${out}/print-drawn.pdf` });
    await d.evaluate(() => dispatchEvent(new Event("afterprint")));
  });

  // paper is white: a dark Notes (on a light device, and the other way round) prints in dark inks
  await part("print is dark on white in either theme", async () => {
    for (const [mode, device] of [["dark", "light"], ["light", "dark"]]) {
      const p = await page(1280, 720, { theme: { mode }, colorScheme: device });
      await add(p, "New Markdown note", `Ink ${mode}`);
      await p.locator(".nb-plain .cm-content").fill("## Head\n\nWords\n\n```mermaid\ngraph TD; A-->B\n```\n\n```math\nE = mc^2\n```");
      await saved(p); await sleep(3000);
      // how light a colour is, 0 to 255
      const LUM = `(c) => { const x = document.createElement("canvas").getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, 1, 1); const [r, g, b] = x.getImageData(0, 0, 1, 1).data; return 0.3 * r + 0.6 * g + 0.1 * b; }`;
      const inks = () => p.evaluate((f) => { const lum = eval(f), s = document.querySelector("#print-note"), of = (q, k = "color") => { const e = s.querySelector(q); return e ? Math.round(lum(getComputedStyle(e)[k])) : null; };
        return { title: of(".nb-title"), head: of("h2"), formula: of(".katex"), box: of(".nb-drawn.diagram svg .node rect", "fill"), label: of(".nb-drawn.diagram svg .nodeLabel, .nb-drawn.diagram svg .node text", "fill") }; }, LUM);
      const good = (g) => g.title < 90 && g.head < 90 && g.formula < 90 && g.box > 180 && g.label < 90;
      const print = async () => { await p.evaluate(() => dispatchEvent(new Event("beforeprint"))); await p.emulateMedia({ media: "print" }); const got = await inks(); return got; };
      const done = async () => { await p.emulateMedia({ media: null }); await p.evaluate(() => dispatchEvent(new Event("afterprint"))); };
      const written = await print();
      if (!FF && out) await p.pdf({ path: `${out}/print-${mode}.pdf` });
      await done();
      check(`a ${mode} Notes prints dark on white while writing`, good(written), written);
      await p.locator("body").press("Control+e"); await p.locator(".nb-drawn.diagram svg").waitFor(); await sleep(1500);
      const screen = () => p.evaluate((f) => Math.round(eval(f)(getComputedStyle(document.querySelector(".nb-drawn.diagram svg .node rect")).fill)), LUM);
      const on = await screen();
      check(`a ${mode} Notes draws its diagrams ${mode} on screen`, mode === "dark" ? on < 120 : on > 180, on);
      const view = await print(); await done();
      check(`a ${mode} Notes prints dark on white from View`, good(view), view);
      // turned the other way with the note open
      await p.locator("[aria-label=Theme]:visible").first().click(); await p.locator(".ctx button", { hasText: mode === "dark" ? "Light" : "Dark" }).first().click(); await sleep(1500);
      const turned = await screen();
      check(`a diagram follows Notes turning ${mode === "dark" ? "light" : "dark"}`, turned !== on, [on, turned]);
      await p.locator("body").press("Control+e"); await p.context().close();
    }
  });

  // only the note is on the paper: no code under a drawing, no code bar or Copy, no wallpaper, and the same both ways
  await part("printing leaves the screen's things out", async () => {
    const p = await page(1280, 720, { theme: { mode: "dark", tex: "dots" } });
    await add(p, "New Markdown note", "Paper");
    const words = (from) => Array.from({ length: 22 }, (_, i) => `Paragraph ${from + i} of a note long enough for two pages.`).join("\n\n");
    const text = ["```mermaid\ngraph TD; A[Start] --> B[Next]\n```", "```mermaid\nsequenceDiagram\n  Ann->>Ben: Hello\n  Ben-->>Ann: Hi\n```", "```math\nE = mc^2\n```", "```js\nconst answer = 42;\n```", words(1), words(23)].join("\n\n");
    await p.locator(".nb-plain .cm-content").fill(text);
    const png = await p.evaluate(() => { const c = Object.assign(document.createElement("canvas"), { width: 240, height: 120 }), x = c.getContext("2d"); x.fillStyle = "#2a9d8f"; x.fillRect(0, 0, 240, 120); x.fillStyle = "#e9c46a"; x.fillRect(60, 30, 120, 60); return c.toDataURL().split(",")[1]; });
    await p.locator("input[type=file][accept='image/*']").first().setInputFiles({ name: "Flag.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await p.waitForFunction(() => document.querySelector(".nb-plain .cm-content").textContent.includes("note-image:"));
    await saved(p); await sleep(5000);
    const paper = async (way) => {
      await p.evaluate(() => dispatchEvent(new Event("beforeprint"))); await p.emulateMedia({ media: "print" }); await sleep(800);
      const got = await p.evaluate(() => { const s = document.querySelector("#print-note"), seen = (q) => [...s.querySelectorAll(q)].filter((e) => e.getClientRects().length).length;
        return { source: seen(".nb-code.drawn > pre"), bar: seen(".nb-code-bar, .nb-code-copy"), code: [...s.querySelectorAll("pre")].some((e) => e.getClientRects().length && e.textContent.includes("const answer = 42;")),
          drawn: seen(".nb-drawn.diagram svg") + seen(".nb-drawn.math .katex"), box: [...s.querySelectorAll(".nb-code.drawn")].map((e) => getComputedStyle(e).borderTopWidth).filter((w) => w !== "0px").length,
          look: (() => { const c = [...s.querySelectorAll("pre")].find((e) => e.getClientRects().length && e.textContent.includes("const answer")), x = getComputedStyle(c.querySelector("code")), r = c.getBoundingClientRect(); return [x.fontSize, x.fontFamily, Math.round(r.height), Math.round(r.width), getComputedStyle(c.closest(".nb-code") ?? c).borderTopWidth].join(); })(),
          wall: [document.documentElement, document.body].map((e) => getComputedStyle(e, "::before").display).filter((x) => x !== "none").length, scheme: getComputedStyle(document.documentElement).colorScheme }; });
      if (!FF && out) await p.pdf({ path: `${out}/paper-${way}.pdf`, printBackground: true, format: "A4", margin: { top: "15mm", bottom: "15mm", left: "15mm", right: "15mm" } });
      await p.emulateMedia({ media: null }); await p.evaluate(() => dispatchEvent(new Event("afterprint")));
      check(`only the note is on the paper (${way})`, !got.source && !got.bar && got.code && got.drawn === 3 && !got.box && !got.wall && got.scheme === "light", got);
      return got.look;
    };
    const written = await paper("writing");
    await p.locator("body").press("Control+e"); await p.locator(".nb-drawn.diagram svg").nth(1).waitFor(); await sleep(2000);
    const view = await paper("view");
    check("a code block prints the same both ways", written === view, [written, view]);
    await p.locator("body").press("Control+e"); await p.context().close();
  });

  // a very long note: how long the print copy takes to make
  await part("the print copy of 5,000 lines", async () => {
    await add(d, "New Markdown note", "Huge");
    // (pasted: typed in by the test's own fill, 5,000 lines take minutes)
    await d.locator(".nb-plain .cm-content").click();
    await paste(d, "", Array.from({ length: 5000 }, (_, i) => (i % 100 === 0 ? `## Part ${i}` : i % 2 ? "" : i % 10 ? `Line ${i + 1} of the note with **words**` : `- [ ] thing ${i + 1}`)).join("\n") + "\nlast line");
    await saved(d);
    const [ms, whole] = await d.evaluate(() => { const t = performance.now(); dispatchEvent(new Event("beforeprint")); const took = performance.now() - t; const whole = document.querySelector("#print-note .nb-body")?.textContent.includes("last line"); dispatchEvent(new Event("afterprint")); return [Math.round(took), whole]; });
    console.log(`print copy of 5,000 lines: ${ms} ms`);
    check("the print copy of 5,000 lines takes under 2 s", whole && ms < 2000, [ms, whole]);
  });

  // ---- menus ----
  await part("every row of Save as is inside the window", async () => {
    for (const [w, h] of [[1280, 720], [1440, 900], [900, 420]]) for (const how of ["button", "right click"]) {
      await d.setViewportSize({ width: w, height: h }); await sleep(250);
      if (how === "button") await d.locator("[aria-label='More for this note']").click(); else await d.locator(".n-items .n-item, .nb-tree .n-item").first().click({ button: "right" });
      const row = (t) => d.locator(".ctx:not(.ctx-sub) button", { hasText: t }).first(), sub = (t) => d.locator(".ctx-sub button", { hasText: t }).first();
      await row(/^More/).click(); await sub(/^Save as/).waitFor(); await sub(/^Save as/).click(); await sub(/PDF/).waitFor({ state: "attached" }); await sleep(250);
      const got = await d.evaluate(() => { const m = document.querySelector(".ctx-sub"), r = m.getBoundingClientRect(); return { rows: m.querySelectorAll("button").length, top: r.top, bottom: r.bottom, right: r.right, left: r.left, scrolls: m.scrollHeight > m.clientHeight + 1, w: innerWidth, h: innerHeight }; });
      check(`Save as, by ${how}, is inside a window of ${w}x${h}`, got.rows >= 7 && got.top >= 0 && got.left >= 0 && got.bottom <= got.h && got.right <= got.w, got);
      if (w === 1280) await shot(d, `saveas-${how.replace(" ", "")}`);
      await d.keyboard.press("Escape"); await sleep(250); if (await d.locator(".ctx").count()) { await d.keyboard.press("Escape"); await sleep(250); }
    }
    await d.setViewportSize({ width: 1280, height: 800 });
  });

  // ---- what is pasted ----
  await part("a picture cut and pasted stays", async () => {
    await add(d, "New note", "Pictures");
    await d.locator(".ProseMirror").click(); await d.keyboard.type("Before");
    await d.locator(".nb-tools input[type=file]").first().setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: Buffer.from(PNG, "base64") });
    await d.locator(".ProseMirror .nb-pic img").waitFor({ state: "attached" }); await saved(d);
    const src = async () => (await d.evaluate(() => document.querySelectorAll(".ProseMirror .nb-pic:not(.gone) img[src^='blob:']").length));
    const had = await src();
    await d.locator(".ProseMirror p").first().click(); await d.keyboard.press("Control+a"); await d.keyboard.press("Control+x"); await sleep(200);
    const gone = await src(); await d.keyboard.press("Control+v"); await sleep(600);
    check("a picture cut and pasted stays", had === 1 && gone === 0 && await src() === 1, { had, gone, now: await src() });
    await saved(d);
    await sleep(600); await d.reload(); await d.waitForSelector(".ProseMirror p"); await sleep(1200);
    check("and it's there when the note is opened again", await src() === 1 && (await d.locator(".nb-title").inputValue()) === "Pictures", await src());
    await paste(d, '<p>web</p><img src="data:image/png;base64,AAAA"><img src="file:///x.png">'); await sleep(300);
    check("a picture kept in the pasted text itself isn't taken", await d.locator(".ProseMirror .nb-pic").count() === 1);
  });
  await part("Word's lists come in as lists", async () => {
    const li = (l, mark, t, of = "l0") => `<p class=MsoListParagraphCxSpMiddle style='margin-left:${l * 36}pt;mso-add-space:auto;text-indent:-18.0pt;mso-list:${of} level${l} lfo1'><![if !supportLists]><span style='font-family:Symbol;mso-bidi-font-family:Symbol'><span style='mso-list:Ignore'>${mark}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>${t}<o:p></o:p></p>\n`;
    await add(d, "New note", "From Word"); await d.locator(".ProseMirror").click();
    await paste(d, `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment--><p class=MsoNormal>Intro</p>\n${li(1, "·", "one <b>bold</b>")}${li(2, "o", "one a")}${li(3, "§", "deep")}${li(1, "·", "two")}<p class=MsoNormal>Between</p>\n${li(1, "3.", "three", "l1")}${li(2, "a.", "three a", "l1")}${li(1, "4.", "four", "l1")}<!--EndFragment--></body></html>`);
    await sleep(400);
    const got = await d.evaluate(() => { const tree = (e) => [...e.children].map((c) => (/^(ul|ol|li)$/i.test(c.tagName) ? `${c.tagName.toLowerCase()}${c.tagName === "OL" && c.start !== 1 ? c.start : ""}(${tree(c)})` : c.textContent.trim())).filter(Boolean).join(","); return tree(document.querySelector(".ProseMirror")); });
    check("Word's lists come in as lists, with their levels and numbers", got.startsWith("Intro,ul(li(one bold,ul(li(one a,ul(li(deep))))),li(two)),Between,ol3(li(three,ol(li(three a))),li(four))"), got);
    await shot(d, "word"); await saved(d);
  });

  // ---- keys ----
  await part("an input method's Enter leaves the box open", async () => {
    await d.click(".nb-navsec .ib[aria-label='New folder']"); await d.locator(".ask-catch input").fill("にほん");
    const press = (init) => d.evaluate((i) => { const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...i }); document.querySelector(".ask-catch input").dispatchEvent(e); }, init);
    await press({ isComposing: true, keyCode: 229 }); await sleep(300);
    const open = await d.locator(".ask-catch").count();
    await press({ keyCode: 13 }); await sleep(600);
    check("an input method's Enter leaves the box open, and the next Enter takes the name", open === 1 && await d.locator(".ask-catch").count() === 0, { open });
  });
  await part("the tool Code shows no keys of another action", async () => {
    const tip = await d.evaluate(() => [...document.querySelectorAll(".nb-tool[aria-label=Code]")].map((e) => e.dataset.tip));
    check("the tool Code shows no keys of another action", tip.every((t) => t === "Code"), tip);
  });

  // ---- a message with a long word; a damaged file ----
  await part("a message with a long word stays inside the window", async () => {
    const name = `${"a".repeat(140)}.docx`;
    await d.evaluate((n) => { const t = new DataTransfer(); t.items.add(new File(["not a document"], n)); for (const type of ["dragenter", "dragover", "drop"]) document.querySelector(".n-list").dispatchEvent(new DragEvent(type, { dataTransfer: t, bubbles: true, cancelable: true })); }, name);
    await d.locator(".toast").first().waitFor(); await sleep(500);
    const got = await d.evaluate(() => [...document.querySelectorAll(".toast")].map((t) => ({ right: t.getBoundingClientRect().right, x: t.querySelector(".t-x").getBoundingClientRect().right, text: t.textContent, over: t.scrollWidth > t.clientWidth, w: innerWidth })));
    check("a message with a long word stays inside the window, with its Close button", got.every((t) => t.x <= t.w && t.right <= t.w && !t.over), got);
    check("a damaged file is said in plain words", got.some((t) => /The file is damaged/.test(t.text)) && !got.some((t) => /https?:/.test(t.text)), got.map((t) => t.text));
    await shot(d, "toast"); for (const x of await d.locator(".toast .t-x").all()) await x.click().catch(() => {});
  });

  // ---- Files ----
  await part("the choices for a file show whole", async () => {
    await d.locator(".nb-footicons [aria-label=Files]:visible").first().click();
    await d.locator(".fb").getByText("Docs", { exact: true }).first().click(); await d.locator(".fb").getByText("one.md").first().click();
    await d.locator(".ctx").waitFor(); await sleep(250);
    for (const font of ["sans", "round", "serif", "mono"]) {
      await d.evaluate((f) => { document.documentElement.style.setProperty("--font", { sans: "sans-serif", round: "system-ui", serif: "serif", mono: "monospace" }[f]); }, font);
      const got = await d.evaluate(() => [...document.querySelectorAll(".ctx .ctx-l, .ctx .ctx-l small")].map((e) => [e.textContent, e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]));
      check(`the choices for a file show whole (${font})`, got.length >= 2 && got.every(([, x, y]) => x <= 0 && y <= 1), got);
      if (font === "sans" || font === "mono") await shot(d, `file-menu-${font}`);
    }
    await d.evaluate(() => document.documentElement.style.removeProperty("--font"));
    await d.keyboard.press("Escape"); await sleep(250); await d.reload(); await d.waitForSelector(".nb-tab:not(.tab-off)");
  });

  // ---- structure ----
  await part("the open notes and Settings have a sound structure", async () => {
    const wrong = () => d.evaluate(() => [...document.querySelectorAll("[role=tablist]")].flatMap((l) => [...l.querySelectorAll("button, a, input")].filter((e) => e.getAttribute("role") !== "tab" && !e.closest("[aria-hidden=true]")).map((e) => e.className)));
    const open = await d.evaluate(() => ({ items: document.querySelectorAll(".nb-tabs[role=list] > [role=listitem]").length, now: document.querySelectorAll(".nb-tabs [aria-current=true]").length, close: document.querySelectorAll(".nb-tabs [role=listitem] > .nb-tab-x[aria-label^=Close]").length }));
    check("the open notes are a list, each with its Close, one of them current", open.items >= 1 && open.now === 1 && open.close === open.items && !(await wrong()).length, { open, wrong: await wrong() });
    await d.keyboard.press("Control+,"); await d.locator(".set .set-nav").waitFor(); await sleep(500);
    check("the list of Settings pages holds only tabs", !(await wrong()).length && await d.locator(".set-nav [role=tab]").count() > 4, await wrong());
    await shot(d, "settings"); await d.keyboard.press("Escape");
  });

  // ---- Back closes what's open ----
  await part("Back closes the search panel", async () => {
    await d.locator(".nb-top-searchbtn").click(); await d.locator(".nb-spanel-catch").waitFor(); await d.keyboard.type("Lo"); await sleep(200);
    const at = d.url(); await d.evaluate(() => history.back()); await sleep(400);
    check("Back closes the search panel and stays in Notes", await d.locator(".nb-spanel-catch").count() === 0 && await d.locator(".nb").count() === 1 && d.url() === at);
    await d.locator(".nb-top-searchbtn").click(); await d.locator(".nb-spanel-catch").waitFor(); await d.keyboard.press("Escape"); await sleep(400);
    check("Escape closes it too", await d.locator(".nb-spanel-catch").count() === 0);
  });

  // ---- a narrow window ----
  await part("the sidebar button has room of its own", async () => {
    const p = await page(800, 800);
    for (const view of ["panel", "browse", "tree"]) {
      await p.evaluate((v) => { for (const k of Object.keys(localStorage)) if (/view$/i.test(k)) localStorage.setItem(k, v); localStorage.setItem("notes:view", v); }, view);
      await p.reload(); await p.waitForSelector(".nb");
      for (const w of [760, 800, 860, 899, 900, 1280]) {
        await p.setViewportSize({ width: w, height: 800 }); await sleep(450);
        const got = await p.evaluate(() => { const s = document.querySelector(".nb-top-side")?.getBoundingClientRect(); if (!s) return null;
          const seen = (e) => { const r = e.getBoundingClientRect(); return r.width && !e.closest(".gone") ? r : null; };
          const hit = [...document.querySelectorAll(".nb-lhead-d .nb-lname, .nb-lhead-d .nb-count, .nb-lhead-d .ib, .nb-viewseg, .nb-tab, .n-navhead *")].filter((e) => { const r = seen(e); return r && r.left < s.right + 2 && r.right > s.left && r.top < s.bottom && r.bottom > s.top; }).map((e) => e.className || e.tagName);
          const n = document.querySelector(".nb-lhead-d .nb-lname")?.getBoundingClientRect(); return { hit, button: [s.left, s.right], name: n && [n.left, n.right], view: [...document.querySelector(".nb").classList].filter((c) => /browse|tree|float|stack|side/.test(c)).join(" ") }; });
        check(`the sidebar button has room of its own (${view}, ${w} wide)`, !got || !got.hit.length, got);
        if (w === 800) await shot(p, `narrow-${view}`);
      }
    }
    await p.context().close();
  });

  // ---- a phone ----
  await part("Back on a phone", async () => {
    const p = await page(390, 844, PHONE);
    await toList(p);
    await p.locator("button[aria-label=Folders]").first().tap(); await sleep(500); await p.locator(".nb-drawact", { hasText: "Settings" }).tap(); await p.locator(".set-list").waitFor(); await sleep(600);
    for (let i = 0; i < 3; i++) { await p.locator(".set-row").nth(i).tap(); await sleep(600); await p.locator(".set-back").tap(); await sleep(600); }
    let backs = 0; while (backs < 6 && await p.locator(".set").count()) { backs++; await p.evaluate(() => history.back()); await sleep(700); }
    check("one Back closes Settings after three pages", backs === 1 && await p.locator(".nb").count() === 1, { backs });
    if (await p.locator(".nb-backonly").isVisible()) await toList(p);
    await p.locator(".n-items .n-item", { hasText: "From Word" }).first().tap(); await p.locator(".nb-page").waitFor(); await sleep(600);
    const find = async () => { if (await p.locator(".nb-findbtn").isVisible().catch(() => false)) await p.locator(".nb-findbtn").tap(); else { await p.locator("[aria-label='More for this note']").tap(); await p.locator(".ctx").getByText(/^Find/).first().tap(); } await p.locator(".nb-findbar").waitFor(); await sleep(400); };
    await find(); await shot(p, "phone-find-1"); await p.evaluate(() => history.back()); await sleep(600); await shot(p, "phone-find-2");
    check("Back closes Find and stays in the note", await p.locator(".nb-findbar").count() === 0 && await p.locator(".nb-page").isVisible());
    await find(); await p.locator(".nb-backonly").tap(); await sleep(600);
    check("leaving the note closes Find", await p.locator(".nb-findbar").count() === 0);
    await p.context().close();
  });
  await part("the rows of Settings keep their words apart", async () => {
    for (const [w, h, text] of [[360, 380], [640, 360], [360, 640], [360, 640, 150], [360, 380, 150]]) {
      const p = await page(w, h, { ...PHONE, text });
      await toList(p);
      await p.locator("button[aria-label=Folders]").first().tap(); await sleep(500); await p.locator(".nb-drawact", { hasText: "Settings" }).tap(); await p.locator(".set-list").waitFor(); await sleep(600);
      const got = await p.evaluate(() => { const l = document.querySelector(".set-list"), rows = [...l.querySelectorAll(".set-row")], r = rows.map((x) => x.getBoundingClientRect()), t = rows.map((x) => x.querySelector(".set-row-t").getBoundingClientRect()); return { over: rows.filter((x) => x.scrollHeight > x.offsetHeight).length, pads: t.map((x, i) => [Math.round(x.top - r[i].top), Math.round(r[i].bottom - x.bottom)]), scrolls: l.scrollHeight > l.clientHeight, css: getComputedStyle(l).overflowY }; });
      check(`the rows of Settings keep their words apart (${w}x${h}${text ? `, text ${text}%` : ""})`, !got.over && got.pads.every(([a, z]) => a >= 8 && z >= 8), got);
      await shot(p, `setlist-${w}x${h}${text ? "-big" : ""}`);
      await p.context().close();
    }
  });
  await part("phone: messages and the file's choices", async () => {
    const p = await page(360, 740, PHONE);
    await p.evaluate(() => { const t = new DataTransfer(); t.items.add(new File(["x"], `${"b".repeat(120)}.docx`)); for (const type of ["dragenter", "dragover", "drop"]) document.querySelector(".n-list").dispatchEvent(new DragEvent(type, { dataTransfer: t, bubbles: true, cancelable: true })); });
    if (await p.locator(".toast").first().waitFor({ timeout: 4000 }).then(() => 1, () => 0)) { await sleep(500); const r = await box(p, ".toast .t-x"); check("a phone's message keeps its Close button on the screen", r.r <= 360, r); await shot(p, "phone-toast"); await p.locator(".toast .t-x").first().tap(); await sleep(400); }
    await toList(p);
    await p.locator("button[aria-label=Folders]").first().tap(); await sleep(500); await p.locator(".nb-drawact", { hasText: "Files" }).tap();
    await p.locator(".fb").getByText("Docs", { exact: true }).first().tap(); await p.locator(".fb").getByText("one.md").first().tap(); await p.locator(".ctx").waitFor(); await sleep(600);
    const got = await p.evaluate(() => [...document.querySelectorAll(".ctx .ctx-l, .ctx .ctx-l small")].map((e) => [e.textContent, e.scrollWidth - e.clientWidth]));
    check("the choices for a file show whole on a phone", got.length >= 2 && got.every(([, x]) => x <= 0), got); await shot(p, "phone-file-menu");
    await p.context().close();
  });

  // ---- an account ----
  await part("Change password is as wide as its words", async () => {
    const p = await page(1280, 800, { url: withAuth }), pass = `${Math.random()}Aa!${Math.random()}`;
    const ok = await p.evaluate(async (password) => { const r = await fetch("api/auth/setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "someone", password }) }); return [r.status, await r.text()]; }, pass);
    await p.reload(); await sleep(800);
    if (!await p.locator(".nb").count()) { await p.locator("input[autocomplete=username]").fill("someone"); await p.locator("input[type=password]").first().fill(pass); await p.keyboard.press("Enter"); await p.waitForSelector(".nb"); }
    await p.keyboard.press("Control+,"); await p.locator(".set-navb", { hasText: "Account" }).click(); await sleep(500);
    const w = await p.evaluate(() => { const b = [...document.querySelectorAll(".set button")], g = (t) => b.find((x) => x.textContent.trim() === t)?.getBoundingClientRect(); const a = g("Change password"), s = g("Sign out"); return a && s && { change: a.width, left: a.left - s.left, h: a.height - s.height, gap: s.top - a.bottom }; });
    check("Change password is as wide as its words", w && w.change < 220 && w.left === 0 && w.h === 0, { w, ok }); await shot(p, "account");
    await p.context().close();
  });

  // ---- pictures of the colours that were hard to read, light; and dark (only with a folder for them) ----
  if (out) {
    for (const atm of ["Gold", "Meadow", "Lagoon", "Mint"]) { const p = await page(900, 520, { theme: { atm } }); await p.click(".nb-navsec .ib[aria-label='New folder']", { timeout: 6000 }).catch(async () => { await p.locator(".nb-top-side").click(); await sleep(400); await p.click(".nb-navsec .ib[aria-label='New folder']"); }); await p.locator(".ask-catch input").fill("Recipes"); await sleep(400); await shot(p, `colour-${atm}`); await p.context().close(); }
    const k = await page(1280, 720, { theme: { mode: "dark" } });
    await k.locator(".n-items .n-item, .nb-tree .n-item").first().click({ button: "right" }); await k.locator(".ctx button", { hasText: /^More/ }).first().click(); await k.locator(".ctx-sub button", { hasText: /^Save as/ }).click(); await sleep(400); await shot(k, "dark-saveas"); await k.keyboard.press("Escape"); await sleep(300); if (await k.locator(".ctx").count()) await k.keyboard.press("Escape"); await sleep(300);
    await k.locator(".nb-footicons [aria-label=Files]:visible").first().click(); await k.locator(".fb").getByText("Docs", { exact: true }).first().click(); await k.locator(".fb").getByText("one.md").first().click(); await sleep(400); await shot(k, "dark-file-menu");
    await k.context().close();
  }
  await b.close();
})().catch((e) => { results.run = "FAILED " + e.stack; }).finally(() => {
  for (const k of kids) k.kill();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  if (errs.length) results["page errors"] = "FAILED " + JSON.stringify([...new Set(errs)]);
  console.log(JSON.stringify(results, null, 1));
  process.exit(Object.values(results).some((r) => r !== "ok") ? 1 : 0);
});
