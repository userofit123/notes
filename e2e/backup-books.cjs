// Settings > Backup with books, in the real app: what they add is said before, the choice is remembered, a backup with
// them gives them back on another device, and one without leaves a book that says its file isn't there and takes it again.
//   NOTES_URL=<a fresh server with AUTH=off> OTHER_URL=<another> node e2e/backup-books.cjs [folder for pictures]
const pw = require("playwright");
const fs = require("fs"), os = require("os"), path = require("path");
const [A, B] = [process.env.NOTES_URL, process.env.OTHER_URL], shots = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-books-")), results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 400); };
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]/Contents 4 0 R/Resources<<>>>>endobj\n4 0 obj<</Length 28>>stream\n0.2 0.4 0.8 rg 40 40 200 300 re f\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

(async () => {
  const b = await pw[process.env.BROWSER ?? "chromium"].launch();
  const page = async (url, more = {}) => { const p = await (await b.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 }, ...more })).newPage(); p.setDefaultTimeout(15_000); p.on("pageerror", (e) => errs.push(e.message)); await p.goto(url + "?e2e"); await p.waitForSelector(".nb"); return p; };
  const settings = async (p) => { await p.keyboard.press("Control+,"); await p.waitForSelector(".set"); await p.locator(".set [role=tab], .set button", { hasText: /^\s*Backup\s*$/ }).first().click(); await p.waitForSelector("#bk-all"); };
  const shot = async (p, name) => { if (!shots) return; for (const scheme of ["light", "dark"]) { await p.emulateMedia({ colorScheme: scheme }); await p.waitForTimeout(1500); await p.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) }); } };
  const status = (p) => p.locator("section[aria-labelledby=bk-all] [role=status]").allTextContents().then((x) => x.join(" | ").trim());
  const said = async (p, re) => { for (let k = 0; k < 60 && !re.test(await status(p)); k++) await p.waitForTimeout(250); return status(p); };
  const save = async (p, name) => { const [d] = await Promise.all([p.waitForEvent("download"), p.locator("button", { hasText: "Download a backup" }).click()]); const f = path.join(dir, name + path.extname(d.suggestedFilename())); await d.saveAs(f); return { f, name: d.suggestedFilename() }; };
  const p = await page(A);
  await settings(p);
  check("no books: no choice to make", !(await p.locator("text=Without books").count()));
  for (const n of ["Garden book", "Tea book"]) fs.writeFileSync(path.join(dir, n + ".pdf"), PDF);
  await p.locator("input[type=file][multiple]").setInputFiles(["Garden book", "Tea book"].map((n) => path.join(dir, n + ".pdf")));
  await p.waitForSelector("button:has-text('Without books')");
  const row = () => p.locator("section[aria-labelledby=bk-all] .srow").innerText();
  check("how many books there are and how much they add is said first", /2 books, which add \d+ bytes\./.test(await row()), await row());
  await shot(p, "choice");
  const full = await save(p, "with"), a = await said(p, /Saved/);
  check("with books: a .zip, and that is said", /\.zip$/.test(full.name) && /and 2 books\.$/.test(a), [full.name, a]);
  await p.locator("button", { hasText: "Without books" }).click();
  const bare = await save(p, "without"), c = await said(p, /Without books:/);
  check("without books: a .json, and what isn't in it is said", /\.json$/.test(bare.name) && /the files of 2 books aren't in it/.test(c), [bare.name, c]);
  await shot(p, "done");
  await p.reload(); await p.waitForSelector(".nb"); await settings(p);
  check("the choice is remembered", (await p.locator("button", { hasText: "Without books" }).getAttribute("aria-checked")) === "true");
  // another device and server: first without, then with
  const q = await page(B); await settings(q);
  await q.locator("input[type=file]:not([multiple])").setInputFiles(bare.f);
  const r1 = await said(q, /put back/);
  check("put back without books: the books that have no file are counted", /2 books have no file here/.test(r1), r1);
  await shot(q, "restored");
  await q.keyboard.press("Escape"); await q.locator(".n-list .n-item", { hasText: "Garden book" }).first().click();
  await q.waitForSelector(".bk-cant:visible");
  const why = await q.locator(".bk-cant:visible").innerText();
  check("such a book says its file isn't there and how to add it, with no line of code", /file is missing|file isn't/.test(why) && /Add the file/.test(why) && !/note-book/.test(await q.locator("body").innerText()), why);
  await shot(q, "missing");
  if (shots) for (const colorScheme of ["light", "dark"]) {
    const m = await page(B, { ...pw.devices["Pixel 7"], colorScheme });
    await m.locator(".n-list .n-item", { hasText: "Garden book" }).first().tap(); await m.waitForSelector(".bk-cant:visible"); await m.waitForTimeout(700);
    await m.screenshot({ path: path.join(shots, `phone-missing-${colorScheme}.png`) }); await m.context().close();
  }
  fs.writeFileSync(path.join(dir, "Other.pdf"), Buffer.concat([PDF, Buffer.from("% more\n")]));
  await q.locator(".bk-cant:visible input[type=file]").setInputFiles(path.join(dir, "Other.pdf"));
  await q.waitForSelector("text=This looks like a different file. Use it anyway?");
  await shot(q, "different");
  await q.locator("button:visible", { hasText: /^\s*Cancel\s*$/ }).click(); await q.waitForTimeout(500);
  check("another file is asked about first, and Cancel changes nothing", await q.locator(".bk-cant:visible").count() === 1);
  await q.locator(".bk-cant:visible input[type=file]").setInputFiles(path.join(dir, "Garden book.pdf"));
  await q.waitForSelector(".nb-bookpage:not(.asleep) canvas");
  check("the file is added, and the book opens", !(await q.locator(".bk-cant:visible").count()));
  await settings(q); await q.locator("input[type=file]:not([multiple])").setInputFiles(full.f);
  const r2 = await said(q, /book files? came/);
  check("put back with books: the files come too", /came with/.test(r2), r2);
  await q.keyboard.press("Escape"); await q.locator(".n-list .n-item", { hasText: "Tea book" }).first().click();
  await q.waitForSelector(".nb-bookpage:not(.asleep) canvas");
  check("and the book opens", !(await q.locator(".bk-cant:visible").count()));
  if (shots) {
    const d = pw.devices["Pixel 7"], m = await page(A, { ...d });
    await m.evaluate(() => localStorage.setItem("notes:device-prefs", "{}"));
    await m.keyboard.press("Control+,"); await m.waitForSelector(".set"); await m.locator(".set [role=tab], .set button", { hasText: /^\s*Backup/ }).first().click(); await m.waitForSelector("button:has-text('Without books')");
    await shot(m, "phone-choice");
    const gaps = await m.evaluate(() => { const s = document.querySelector("section[aria-labelledby=bk-all]"); return [...s.children].map((e) => { const r = e.getBoundingClientRect(); return [e.className || e.tagName, Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; }); });
    console.log("phone card", JSON.stringify(gaps));
    console.log("computer card", JSON.stringify(await p.evaluate(() => [...document.querySelector("section[aria-labelledby=bk-all]").children].map((e) => { const r = e.getBoundingClientRect(); return [e.className || e.tagName, Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; }))));
  }
  check("no page errors", !errs.length, errs);
  await b.close(); fs.rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); for (const [k, v] of Object.entries(results)) console.log(v, k); process.exit(1); });
