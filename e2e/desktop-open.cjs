// The desktop app, in Electron with no screen: a book or PDF opened with Notes from the file manager always opens in the
// reader, also when only a note's own window is open, and a file that can't be opened is told about. Uses a home folder
// of its own. Fails (exit 1) on a failed check. Needs Linux, dist/ (npm run build) and, in desktop/, npm ci and then
// node node_modules/electron/install.js (Electron itself).
//   node e2e/desktop-open.cjs
const { _electron } = require("playwright"), { spawn } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, ".."), home = fs.mkdtempSync(path.join(os.tmpdir(), "notes-open-")), exe = path.join(ROOT, "desktop/node_modules/electron/dist/electron");
const args = (x = []) => [path.join(ROOT, "desktop/main.js"), "--no-sandbox", "--ozone-platform=headless", "--disable-gpu", `--user-data-dir=${home}/data`, ...x];
const env = { HOME: home, XDG_CONFIG_HOME: `${home}/.config`, XDG_RUNTIME_DIR: home, PATH: process.env.PATH, LANG: "en_US.UTF-8", DBUS_SESSION_BUS_ADDRESS: "disabled:" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, got) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + JSON.stringify(got)}`); };
// the smallest PDF there is: one empty page
function pdf(file) {
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>"];
  let s = "%PDF-1.4\n"; const at = objs.map((o, i) => { const n = s.length; s += `${i + 1} 0 obj${o}endobj\n`; return n; }), x = s.length;
  fs.writeFileSync(file, `${s}xref\n0 4\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 4/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
  return file;
}
(async () => {
  const one = pdf(`${home}/One.pdf`), big = `${home}/Big.pdf`;
  fs.writeFileSync(big, ""); fs.truncateSync(big, 501 * 1024 * 1024);
  const launch = (x) => _electron.launch({ executablePath: exe, args: args(x), env, timeout: 60000 });
  let app = await launch();
  const main = async () => { for (let i = 0; i < 100; i++) { const w = app.windows().find((p) => !/#note=/.test(p.url())); if (w) return w; await sleep(200); } throw new Error("no main window"); };
  const reader = async () => { try { await (await main()).waitForSelector(".obk", { timeout: 20000 }); return true; } catch { return false; } };
  // the same program started again with a file, as the file manager does: it hands the file to the one that runs
  const openWith = (f) => new Promise((done) => { const p = spawn(exe, args([f]), { env, stdio: "ignore" }); p.on("exit", done); setTimeout(() => p.kill(), 15000); });
  const closeMain = async () => { const w = await main(); const gone = w.waitForEvent("close"); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((b) => !b.webContents.getURL().includes("#note=")).close()); await gone; };
  try {
    let w = await main();
    await w.waitForSelector(".nb, .pick", { timeout: 60000 });
    if (!(await w.locator(".nb").count())) { await w.locator(".pick", { hasText: "No server needed" }).first().click(); await sleep(800); const go = w.getByRole("button", { name: /continue|start|use|next/i }).first(); if (await go.count()) await go.click().catch(() => {}); }
    await w.waitForSelector(".nb", { timeout: 30000 });
    await openWith(one); check("with Notes open", await reader());
    await openWith(big); check("one that is too large is told about", await w.getByText("It's larger than 500 MB.").waitFor({ timeout: 15000 }).then(() => true, () => false));
    await w.evaluate(() => window.notesApp.noteWindow("00000000-0000-4000-8000-000000000001")); await sleep(3000);
    for (const n of ["once", "twice"]) { await closeMain(); await openWith(one); check(`with only a note's own window open, ${n}`, await reader()); }
    w = await main(); await w.reload(); await openWith(one); check("just as the page loads again", await reader());
    await app.close();
    app = await launch([one]); check("Notes started by it", await reader());
  } finally { await app.close().catch(() => {}); fs.rmSync(home, { recursive: true, force: true }); }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
