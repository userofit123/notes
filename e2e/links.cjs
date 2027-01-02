// Linked folders and notes (R: "should not say delete note, it should say unlink"): files on the server shown in Notes
// without being copied in. Against a fresh server started with NOTES_FILES naming a folder this check fills itself.
// A release fails (exit 1) if any check fails or the page throws. What it checks, on a phone and on a computer:
//  - every menu of a linked note and a linked folder says Unlink, and none says Delete
//  - unlinking a note asks first and says the file stays; the note leaves Notes, isn't in Recently deleted, and the
//    file on the disk is byte for byte as it was
//  - unlinking a folder does the same for the folder and every file in it
//   NOTES_URL=http://localhost:8105/ LINK_DIR=/the/folder/in/NOTES_FILES LINK_ROOT=Docs node e2e/links.cjs
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const URL = (process.env.NOTES_URL ?? "http://localhost:8105/").replace(/\/?$/, "/");
const DIR = process.env.LINK_DIR, ROOT = process.env.LINK_ROOT ?? "Docs";
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hashAll = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => fs.statSync(path.join(d, f)).isFile()).sort().map((f) => f + ":" + crypto.createHash("sha256").update(fs.readFileSync(path.join(d, f))).digest("hex")).join("\n");

(async () => {
  for (const [sub, files] of [["phone", ["Soup.md", "Bread.md"]], ["desk", ["Stew.md", "Cake.md"]]]) {
    fs.mkdirSync(path.join(DIR, sub, "inner"), { recursive: true });
    fs.writeFileSync(path.join(DIR, sub, files[0]), `# ${files[0]}\n\nWords of the first file.\n`);
    fs.writeFileSync(path.join(DIR, sub, "inner", files[1]), `# ${files[1]}\n\nWords of the second file.\n`);
  }
  fs.mkdirSync(path.join(DIR, "deep", "a", "b"), { recursive: true }); fs.writeFileSync(path.join(DIR, "deep", "a", "b", "Leaf.md"), "# Leaf\n");
  const before = hashAll(DIR);
  const put = (p, body) => fetch(URL + "api/notebook/" + p, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const ids = { phone: crypto.randomUUID(), desk: crypto.randomUUID() };
  for (const k of ["phone", "desk"]) await put("folder", { id: ids[k], name: `Linked ${k}`, parent: null, link: { where: "server", root: ROOT, path: "/" + k, name: k } });

  const b = await chromium.launch();
  for (const phone of [true, false]) {
    const tag = phone ? "390" : "1440", k = phone ? "phone" : "desk";
    const c = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 860 } });
    const p = await c.newPage();
    p.on("pageerror", (e) => errs.push(`${tag}: ${e.message}`));
    const t = (l) => (phone ? l.tap() : l.click());
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1500);
    if (!phone) { await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await sleep(400); }
    else { await p.locator(".nb-side-btn:visible").first().tap(); await sleep(800); }
    await t(p.locator(".n-nav :is(button, .n-src)", { hasText: `Linked ${k}` }).first()); await sleep(2500);
    const labels = async () => p.evaluate(() => [...document.querySelectorAll(".ctx button, .ctx [role=menuitem]")].map((x) => x.textContent.trim()));
    // the folder's ⋮ in the sidebar (a phone: in the drawer; a computer: on its row)
    if (phone) { await p.locator(".nb-side-btn:visible").first().tap(); await sleep(800); }
    // a phone: a long press on the folder's row (its ⋮ is for a pointer)
    const cdp = phone ? await c.newCDPSession(p) : null;
    const hold = async (l) => { const r = await l.boundingBox(); const at = { x: r.x + r.width / 2, y: r.y + r.height / 2 }; await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }); await sleep(750); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); };
    const folderMenu = async () => { if (phone) await hold(p.locator(".n-nav .n-src.nb-fold", { hasText: `Linked ${k}` }).first()); else { await p.locator(".n-nav .n-src.nb-fold", { hasText: `Linked ${k}` }).first().hover(); await sleep(250); await p.locator(`.n-nav [aria-label="More for Linked ${k}"]`).first().click(); } };
    await folderMenu(); await sleep(600);
    const fmenu = await labels(); await p.keyboard.press("Escape"); await sleep(400);
    if (phone && (await p.locator(".n-nav.nb-drawer").count())) { await p.mouse.click(380, 400); await sleep(700); }
    check(`${tag}: a linked folder's menu says Unlink, not Delete`, fmenu.some((x) => /^Unlink (this )?folder/.test(x)) && !fmenu.some((x) => /Delete/.test(x)), fmenu);
    // a linked note: its menu from the row and from the note
    const row = p.locator(".n-list .n-item", { hasText: phone ? "Soup" : "Stew" }).first();
    await row.waitFor({ timeout: 8000 }).catch(() => {});
    // (review) a phone: choosing linked notes, the bar's button says Unlink (not Delete)
    if (phone) {
      await hold(row); await sleep(600);
      await p.locator(".ctx button:visible, .ctx [role=menuitem]:visible", { hasText: /^Select$/ }).first().tap({ timeout: 3000 }).catch(() => {}); await sleep(600);
      const barBtn = await p.evaluate(() => [...document.querySelectorAll(".nb-selbar button")].at(-1)?.getAttribute("aria-label") ?? null);
      check(`${tag}: choosing linked notes, the bar's button says Unlink, not Delete`, barBtn === "Unlink", barBtn);
      await p.locator(".nb-selbar button").first().dispatchEvent("click").catch(() => {}); await sleep(700);
    }
    await t(row); await sleep(1500);
    const nmenu = [];
    await t(p.locator('[aria-label="More for this note"]:visible').first()); await sleep(500);
    nmenu.push(...(await labels()));
    const more = p.locator(".ctx button:visible", { hasText: /^More for this note$/ });
    if (await more.count()) { await t(more.first()); await sleep(500); nmenu.push(...(await labels())); }
    check(`${tag}: a linked note's menu says Unlink, not Delete`, nmenu.some((x) => /^Unlink note/.test(x)) && !nmenu.some((x) => /^Delete note/.test(x)), nmenu);
    // unlink it
    await t(p.locator(".ctx button:visible", { hasText: /^Unlink note/ }).first()); await sleep(500);
    const askText = await p.evaluate(() => document.querySelector(".ask, [role=alertdialog], .ask-catch")?.textContent ?? "");
    await t(p.locator(".ask-catch button, .ask button", { hasText: /^Unlink note$/ }).first()); await sleep(2000);
    const gone = !(await p.locator(".n-list .n-item", { hasText: phone ? "Soup" : "Stew" }).count());
    check(`${tag}: unlinking a note asks first, says the file stays, and takes it out of Notes`, /stays/.test(askText) && gone, { askText: askText.slice(0, 200), gone });
    // (review) it stays out: after a reload, on another device (a fresh browser), when the folder is read again
    {
      const c2 = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 860 } });
      const p2 = await c2.newPage(); p2.on("pageerror", (e) => errs.push(`${tag} (other device): ${e.message}`));
      const t2 = (l) => (phone ? l.tap() : l.click());
      await p2.goto(URL + "?e2e"); await p2.waitForSelector(".nb"); await sleep(1500);
      if (!phone) { await p2.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await sleep(400); } else { await p2.locator(".nb-side-btn:visible").first().tap(); await sleep(800); }
      await t2(p2.locator(".n-nav :is(button, .n-src)", { hasText: `Linked ${k}` }).first()); await sleep(3000);
      const backOther = await p2.locator(".n-list .n-item", { hasText: phone ? "Soup" : "Stew" }).count();
      await c2.close();
      await p.reload(); await p.waitForSelector(".nb"); await sleep(1500);
      if (!phone) { await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await sleep(400); } else { await p.locator(".nb-side-btn:visible").first().tap(); await sleep(800); }
      await t(p.locator(".n-nav :is(button, .n-src)", { hasText: `Linked ${k}` }).first()); await sleep(3000);
      const backHere = await p.locator(".n-list .n-item", { hasText: phone ? "Soup" : "Stew" }).count();
      check(`${tag}: an unlinked note stays out after a reload and on another device`, !backHere && !backOther, { backHere, backOther });
    }
    // unlink the folder
    if (phone) { await p.locator(".nb-side-btn:visible").first().tap(); await sleep(800); }
    await folderMenu(); await sleep(600);
    await t(p.locator(".ctx button:visible", { hasText: /^Unlink (this )?folder/ }).first()); await sleep(500);
    await t(p.locator(".ask-catch button, .ask button", { hasText: /^Unlink folder$/ }).first()); await sleep(2500);
    const folderGone = !(await p.evaluate((k) => [...document.querySelectorAll(".n-nav *")].some((e) => e.children.length === 0 && e.textContent.trim() === `Linked ${k}`), k));
    const trash = await (await fetch(URL + "api/notebook/trash")).json().catch(() => ({}));
    const inTrash = JSON.stringify(trash).match(/Soup|Bread|Stew|Cake|Linked (phone|desk)/g) ?? [];
    check(`${tag}: unlinking a folder takes it out of Notes, and nothing unlinked waits in Recently deleted`, folderGone && !inTrash.length, { folderGone, inTrash });
    await c.close();
  }
  // (review ui1 7 and 9) the Files page: Back goes up one folder at a time (2771819: b went to a, then out of the place
  // altogether), and it speaks of importing (never "copying") a folder
  {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const p = await c.newPage();
    p.on("pageerror", (e) => errs.push(`files back: ${e.message}`));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1200);
    await p.locator(".nb-side-btn:visible").first().tap(); await sleep(700);
    await p.locator(".n-nav button", { hasText: "Files" }).first().tap(); await sleep(1000);
    const where = () => p.evaluate(() => { const fb = document.querySelector(".fb"); if (!fb) return "closed"; const c = [...fb.querySelectorAll(".fb-crumbs .nb-crumb")].map((e) => e.textContent.trim()).filter(Boolean); return c.length ? c.join(" > ") : "places"; });
    const go = (n) => p.evaluate((n) => { const x = [...document.querySelectorAll(".fb button")].find((b) => b.innerText.split("\n")[0].trim() === n); x?.click(); return !!x; }, n);
    const seq = [];
    for (const n of [ROOT, "deep", "a", "b"]) { await go(n); await sleep(700); }
    seq.push(await where());
    const words = await p.evaluate(() => document.querySelector(".fb")?.innerText ?? "");
    for (let i = 0; i < 4; i++) { await p.evaluate(() => window.notesBack?.()); await sleep(600); seq.push(await where()); }
    const ends = seq.map((x) => x.split(" > ").pop());
    check("390: Back in Files goes up one folder at a time (b, a, deep, the place, then the list of places)", ends[0] === "b" && ends[1] === "a" && ends[2] === "deep" && ends[3] === ROOT && seq[4] !== seq[3], seq);
    check("390: Files speaks of importing a folder, never copying it", /Import this folder/.test(words) && !/Copy this folder|Copying|copied into Notes/.test(words), words.slice(0, 160));
    await c.close();
  }
  // a linked note that was open when the page is loaded again shows its file's words; a yes to writing a file another way
  // holds while the file is open, through other notes and back
  {
    const dir = path.join(DIR, "again"); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "Paper.txt"), Buffer.from("caf\xe9 words\n", "latin1")); fs.writeFileSync(path.join(dir, "Other.txt"), "other words\n");
    await put("folder", { id: crypto.randomUUID(), name: "Linked again", parent: null, link: { where: "server", root: ROOT, path: "/again", name: "again" } });
    const c = await b.newContext({ viewport: { width: 1440, height: 860 } }), p = await c.newPage();
    p.on("pageerror", (e) => errs.push(`again: ${e.message}`));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb"); await sleep(1500);
    await p.locator(".nb-viewseg:visible [role=radio]").nth(1).click(); await sleep(400);
    await p.locator(".n-nav :is(button, .n-src)", { hasText: "Linked again" }).first().click(); await sleep(2500);
    const row = (n) => p.locator(".n-list .n-item", { hasText: n }).first(), asks = () => p.locator(".ask-catch button:visible", { hasText: /^Save to the file$/ });
    const text = p.locator(".nb-plain .cm-content:visible").first();
    const type = async (x) => { await text.click(); await p.keyboard.press("Control+End"); await p.keyboard.type(x); await sleep(2600); };
    await row("Paper").dblclick(); await sleep(1500);
    await type("\u044f"); const first = await asks().count(); if (first) await asks().first().click(); await sleep(1500);
    await row("Other").dblclick(); await sleep(1200); await row("Paper").dblclick(); await sleep(1200);
    await type("\u0436"); const second = await asks().count(), disk = fs.readFileSync(path.join(dir, "Paper.txt"), "utf8");
    check("a yes to writing the file another way holds while it's open, through another note and back", first === 1 && second === 0 && /\u044f\s*\u0436|\u0436/.test(disk), { first, second, disk });
    await p.reload(); await p.waitForSelector(".nb"); await sleep(3000);
    const shown = { text: await text.innerText({ timeout: 3000 }).catch(() => null), page: await p.evaluate(() => document.querySelector(".nb-thin")?.innerText ?? "") };
    check("a linked note that was open shows its file's words after a reload", !!shown.text?.includes("caf\u00e9 words") && !shown.page, shown);
    // (words the file didn't take, as with a server that can't be reached, are still there after a reload)
    await p.route(/files\/(write|save|upload)/, (r) => r.abort()); await type(" keepsake"); await sleep(2500);
    const state = await p.evaluate(() => document.querySelector(".nb")?.innerText.match(/Not saved[^\n]*|couldn.t[^\n]*/)?.[0] ?? "");
    await p.reload(); await p.waitForSelector(".nb"); await sleep(3500);
    const has = { state, open: (await text.innerText({ timeout: 3000 }).catch(() => "")).includes("keepsake"), list: await p.evaluate(() => /not saved to the file/.test(document.querySelector(".n-list")?.innerText ?? "")), disk: fs.readFileSync(path.join(dir, "Paper.txt"), "utf8").includes("keepsake") };
    check("words a linked file didn't take are still there after a reload", !has.disk && (has.open || has.list), has);
    await c.close(); fs.rmSync(dir, { recursive: true });
  }
  await b.close();
  check("the files on the disk are byte for byte as they were", hashAll(DIR) === before, { before, after: hashAll(DIR) });
  const failed = Object.entries(results).filter(([, v]) => v !== "ok");
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`);
  if (errs.length) console.log("page errors:\n" + errs.join("\n"));
  process.exit(failed.length || errs.length ? 1 : 0);
})().catch((e) => { for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`); console.error(e.message.split("\n")[0]); process.exit(1); });
