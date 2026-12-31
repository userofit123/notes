// (R) "why does import files, import folder, link files, link folders open different file browsers?" In the real desktop
// app (Electron, under Xvfb on Linux): each of the four buttons in Files is pressed, and the app's main process records
// the system dialog it opens (the dialog itself is answered by the check, as a person would answer it).
//  - All four open the one system dialog (dialog.showOpenDialog), in the app's window, never the page's own file chooser.
//  - Each starts where the last pick was made.
//  - What each does stays as it was: Import files makes notes (copies, nothing linked), Link files links the file,
//    Import a folder copies the folder in, Link a folder links it; the kinds of file each offers are unchanged.
// Usage: node e2e/desktop-pickers.cjs <the desktop folder> [<playwright-core>]. Exit 1 if a check fails.
const path = require("path");
const fs = require("fs");
const os = require("os");
const dir = path.resolve(process.argv[2] ?? path.join(__dirname, "..", "desktop"));
const { _electron } = require(process.argv[3] ?? "playwright-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = {};
const check = (name, ok, got) => { results[name] = ok; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : "  " + JSON.stringify(got ?? null))); };

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pickers-home-"));
  // what the person picks: two folders of files, as on a computer
  const docs = path.join(home, "Documents"), books = path.join(home, "Shelf");
  fs.mkdirSync(path.join(docs, "Inner"), { recursive: true }); fs.mkdirSync(books, { recursive: true });
  fs.writeFileSync(path.join(docs, "Copied note.md"), "# Copied note\n\nimported words\n");
  fs.writeFileSync(path.join(docs, "Linked note.md"), "# Linked note\n\nlinked words\n");
  fs.writeFileSync(path.join(docs, "Inner", "Deep note.md"), "deep words\n");
  fs.writeFileSync(path.join(books, "Shelf note.md"), "shelf words\n");
  const answers = [
    { a: "Import files", files: [path.join(docs, "Copied note.md")] },
    { a: "Import a folder", files: [docs] },
    { a: "Link files", files: [path.join(docs, "Linked note.md")] },
    { a: "Link a folder", files: [books] },
  ];
  const app = await _electron.launch({ executablePath: require(path.join(dir, "node_modules", "electron")), args: ["--no-sandbox", dir],
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), ELECTRON_DISABLE_SECURITY_WARNINGS: "1" }, timeout: 60000 });
  // the main process: every system file dialog is written down and answered with the next pick
  await app.evaluate(({ dialog }, list) => {
    globalThis.__calls = []; globalThis.__answers = list;
    dialog.showOpenDialog = async (w, o) => { const opts = o ?? w; globalThis.__calls.push({ opts, inWindow: !!(o && w) }); const next = globalThis.__answers.shift(); return next ? { canceled: false, filePaths: next } : { canceled: true, filePaths: [] }; };
  }, answers.map((x) => x.files));
  const w = await app.firstWindow();
  await sleep(5000);
  const pickHere = w.getByRole("button", { name: /this computer|on this device/i }).first();
  if (await pickHere.count()) { await pickHere.click(); await sleep(2500); }
  await w.waitForSelector(".nb", { timeout: 30000 });
  // the page's own file chooser (an <input type=file>): written down, and answered like the dialog
  const pageChoosers = [];
  w.on("filechooser", async (fc) => { pageChoosers.push(fc.isMultiple() ? "files" : "file"); const next = answers.find((x) => x.page)?.files ?? []; await fc.setFiles(next.filter((f) => fs.statSync(f).isFile())).catch(() => {}); });
  const openFiles = async () => {
    if (await w.locator(".fb").isVisible().catch(() => false)) return;
    await w.locator(".nb-newmore").first().click(); await sleep(500);
    await w.locator(".ctx button, .ctx [role=menuitem]").filter({ hasText: "Browse files" }).first().click(); await sleep(1000);
    const tab = w.locator(".fb-tabs button", { hasText: /On your computer/ });
    if (await tab.count()) { await tab.click(); await sleep(300); }
  };
  const notes = () => w.evaluate(() => [...document.querySelectorAll(".n-list :is(.n-item, .nb-tile)")].map((x) => x.textContent.replace(/\s+/g, " ").trim().slice(0, 60)));
  const seen = {};
  for (const x of answers) {
    await openFiles();
    const before = { calls: (await app.evaluate(() => globalThis.__calls.length)), page: pageChoosers.length };
    x.page = true; // (an old build's page chooser gets this pick)
    await w.locator(".fb-act", { hasText: x.a }).click();
    await sleep(3500);
    x.page = false;
    const calls = await app.evaluate(() => globalThis.__calls);
    seen[x.a] = { dialog: calls.length > before.calls ? calls[calls.length - 1] : null, pageChooser: pageChoosers.length > before.page };
    console.log(x.a, JSON.stringify(seen[x.a]));
    if (!seen[x.a].dialog) await app.evaluate(() => { globalThis.__answers.shift(); }); // (that pick wasn't asked for)
    await w.keyboard.press("Escape"); await sleep(800);
  }
  for (const a of Object.keys(seen)) check(`${a}: opens the system file dialog in the app's window, not the page's own chooser`, !!seen[a].dialog?.inWindow && !seen[a].pageChooser, seen[a]);
  const props = (a) => seen[a].dialog?.opts?.properties ?? [];
  check("Import files and Link files: files, several at once", ["Import files", "Link files"].every((a) => props(a).includes("openFile") && props(a).includes("multiSelections")), { i: props("Import files"), l: props("Link files") });
  check("Import a folder and Link a folder: one folder", ["Import a folder", "Link a folder"].every((a) => props(a).includes("openDirectory")), { i: props("Import a folder"), l: props("Link a folder") });
  const starts = Object.keys(seen).map((a) => seen[a].dialog?.opts?.defaultPath ?? null);
  check("Each dialog starts where the last pick was made", starts[1] === docs && starts[2] === home && starts[3] === docs, starts);
  const ext = (a) => seen[a].dialog?.opts?.filters?.[0]?.extensions ?? [];
  check("Import files offers every kind Notes imports (documents and books), and all files", ["md", "docx", "pdf", "epub", "cbz"].every((e) => ext("Import files").includes(e)) && seen["Import files"].dialog?.opts?.filters?.some((f) => f.extensions.includes("*")), seen["Import files"].dialog?.opts?.filters);
  // (0.1.27, ebook-fix) a linked book opens in the reader, so Link files offers books too
  check("Link files offers the documents it did, and books", ["md", "txt", "html", "docx", "odt", "rtf", "pdf", "doc", "epub", "fb2", "cbz", "xtc", "htmlz", "txtz"].every((e) => ext("Link files").includes(e)), ext("Link files"));
  // what each did
  await sleep(1500);
  const sf = fs.readdirSync(path.join(home, ".config")).map((d) => path.join(home, ".config", d, "settings.json")).find((f) => fs.existsSync(f));
  const settings = sf ? JSON.parse(fs.readFileSync(sf, "utf8") || "{}") : {};
  check("Import files made a copy: nothing of it is linked", !(settings.linkedFiles ?? []).some((f) => f.endsWith("Copied note.md")), settings.linkedFiles);
  check("Link files linked the file, and Link a folder the folder", (settings.linkedFiles ?? []).some((f) => f.endsWith("Linked note.md")) && (settings.linkedFolders ?? []).includes(books), settings);
  console.log("notes", JSON.stringify(await notes()));
  await app.close();
  const failed = Object.values(results).filter((v) => !v).length;
  console.log(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log("ERROR", e?.stack ?? e); process.exit(2); });
