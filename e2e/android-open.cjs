// (review) "Open with Notes" and Send on a real Android system (an emulator, .github/workflows/android-open.yml): for each
// kind, Android offers Notes for the file, Notes shows it at once without adding it, and "Save to Notes" copies it into
// Notes (it's listed, and opens). A file that only says it's a book by its name (.pdb as chemical/x-pdb, an XTC as a
// plain file, a zipped FB2 as a zip) is read by its first bytes; one that isn't a book is named as such, not added.
// Needs: adb with the emulator up, the debug app installed, the samples in /sdcard/Download (Checks, the android-open job).
const { execFileSync } = require("child_process");
const { _android } = require("playwright-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const APP = "app.notes.android", ACT = `${APP}/.MainActivity`;
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8" }).trim();
const sh = (cmd) => adb("shell", cmd);
const results = {};
// (a press done in the page itself: the web view reports its own size to Playwright differently from what it draws, so
// a pointer press can land "outside the screen")
const press = (loc) => loc.evaluate((e) => e.click());
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null); };
const BOOKS = ".n-list :is(.n-item, .nb-tile).n-book, .n-list .nb-tile:has(.bkc-tile)";
// back to the list (a phone shows one page at a time), and how many books it lists
const listed = async (p) => { for (let i = 0; i < 3 && (await p.locator(".n-rbar .nb-backonly").isVisible().catch(() => false)); i++) { await press(p.locator(".n-rbar .nb-backonly")); await sleep(1200); } return p.locator(BOOKS).count(); };
const uriOf = (name) => { const out = sh(`content query --uri content://media/external/file --projection _id --where "_display_name='${name}'"`); const id = /_id=(\d+)/.exec(out)?.[1]; return id ? `content://media/external/file/${id}` : null; };
(async () => {
  sh(`am start -W -n ${ACT}`); await sleep(6000);
  // (Playwright's own Android link to the app's web view: the general browser link asks the web view for things it
  // doesn't do, like where downloads go, and stops)
  const [dev] = await _android.devices();
  if (!dev) throw new Error("no Android device");
  // (what the page says, to read when a check fails)
  const said = [], heard = new WeakSet();
  const page = async () => { const p = await (await dev.webView({ pkg: APP }, { timeout: 30000 })).page(); p.setDefaultTimeout(15000);
    if (!heard.has(p)) { heard.add(p); p.on("console", (m) => { if (m.type() === "error" || /^Notes:/.test(m.text())) said.push(`${m.type()}: ${m.text().slice(0, 400)}`); }); p.on("pageerror", (e) => said.push(`pageerror: ${e.message.slice(0, 300)}`)); }
    return p; };
  const screen = (p) => p.evaluate(() => ({ text: (document.querySelector(".n-read, .obk, .bk")?.innerText ?? document.body.innerText).replace(/\s+/g, " ").slice(0, 240), parts: [".obk", ".bk", ".bk-foot", ".bk-cant", ".bk-wait", ".n-read", ".toasts .toast"].filter((q) => document.querySelector(q)) })).catch((e) => String(e));
  let p = await page();
  // the first start: keep the notes on this device
  if (await p.locator(".pick").count()) { await press(p.locator(".pick").nth(1)); await sleep(2500); }
  await p.waitForSelector(".nb");
  const cases = [
    { file: "The Mill on the River.epub", type: "application/epub+zip", book: true },
    { file: "The Sample Document.pdf", type: "application/pdf", book: true },
    { file: "Picture Story.cbz", type: "application/vnd.comicbook+zip", book: true },
    { file: "Page Pictures.xtc", type: "application/octet-stream", book: true },
    { file: "Zipped Mill.fb2.zip", type: "application/zip", book: true },
    { file: "Not a book.pdb", type: "chemical/x-pdb", book: false },
  ];
  let count = await listed(p);
  for (const k of cases) {
    const uri = uriOf(k.file);
    if (!uri) { check(`${k.file}: on the device`, false, "not found by the media store"); continue; }
    const offers = sh(`pm query-activities --brief -a android.intent.action.VIEW -d '${uri}' -t '${k.type}'`);
    check(`${k.file} (${k.type}): Android offers Notes to open it`, offers.includes(APP), offers.slice(0, 300));
    sh(`am start -W -a android.intent.action.VIEW -d '${uri}' -t '${k.type}' --grant-read-uri-permission -n ${ACT}`); await sleep(5000);
    p = await page();
    if (!k.book) {
      const toast = await p.evaluate(() => document.querySelector(".toasts")?.textContent ?? "");
      const shown = await p.locator(".obk").count();
      check(`${k.file}: not a book, so it's named as such and not shown or added`, !shown && /book/i.test(toast), { shown, toast: toast.slice(0, 200) });
      continue;
    }
    const shown = await p.locator(".obk").waitFor({ state: "visible", timeout: 25000 }).then(() => true, () => false);
    const title = shown ? (await p.locator("#obk-t").textContent()).trim() : null;
    if (shown) { await press(p.locator(".obk-save")); await sleep(600); await press(p.locator(".ctx button", { hasText: "No folder" }).first()); await sleep(5000); }
    const gone = !(await p.locator(".obk").isVisible().catch(() => false));
    const after = await listed(p); k.after = after;
    check(`${k.file}: shown at once without being added, and Save to Notes copies it into Notes`, shown && !!title && after === count + 1 && gone, { shown, title, before: count, after, gone, ...(shown ? {} : { screen: await screen(p), said: said.slice(-6) }) });
    count = after;
  }
  // Send (share) to Notes, from another app
  { const k = cases[0], uri = uriOf(k.file);
    const before = await listed(await page());
    sh(`am start -W -a android.intent.action.SEND -t '${k.type}' --eu android.intent.extra.STREAM '${uri}' --grant-read-uri-permission -n ${ACT}`); await sleep(5000);
    p = await page(); const shown = await p.locator(".obk").waitFor({ state: "visible", timeout: 25000 }).then(() => true, () => false);
    if (shown) { await press(p.locator(".obk-save")); await sleep(600); await press(p.locator(".ctx button", { hasText: "No folder" }).first()); await sleep(5000); }
    const after = await listed(p);
    check(`Send an EPUB to Notes: shown, and Save to Notes copies it in`, shown && after === before + 1, { shown, before, after }); }
  // the copied books open in Notes, with their own copy (not the file they came from)
  { p = await page(); await listed(p); const row = p.locator(BOOKS).filter({ hasText: /EPUB/ }).first();
    await press(row);
    await p.waitForSelector(".bk-foot, .bk-cant", { timeout: 25000 }).catch(() => {});
    const open = await p.evaluate(() => !!document.querySelector(".bk-foot") && !document.querySelector(".bk-cant"));
    check("a copied book opens in Notes", open, { open, ...(open ? {} : { screen: await screen(p), said: said.slice(-6) }) }); }
  await dev.close().catch(() => {});
  const failed = Object.entries(results).filter(([, v]) => v !== "ok");
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : " " + v}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
