// The desktop app (Linux, Windows, Mac): Notes in a window of its own. It can keep its notes on this computer (its own
// server, local-server.js) or connect to a Notes server elsewhere; the page decides (src/core/accounts.js).
const { app, BrowserWindow, ipcMain, nativeTheme, shell, clipboard, Menu, screen, Notification, Tray, nativeImage, globalShortcut, dialog } = require("electron");
const QUICK_KEY = "CommandOrControl+Alt+N"; // a new note from anywhere (below)
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const local = require("./local-server.js");
const linuxInstall = require("./linux-install.js");
const linuxAutostart = require("./linux-autostart.js");

const NAME = "Notes";
app.setName(NAME);
if (process.platform === "win32") app.setAppUserModelId("app.notes.desktop");
// One copy at a time: opening it again brings the open window forward.
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let localServer = null; // { url, token } while the local server runs
const startHidden = process.argv.includes("--hidden");

const INDEX = app.isPackaged ? path.join(process.resourcesPath, "web", "index.html") : path.join(__dirname, "..", "dist", "index.html");
const appIndex = require("url").pathToFileURL(INDEX).href;

// Where the window was, so it opens there again.
const BOUNDS = () => path.join(app.getPath("userData"), "window.json");
function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(BOUNDS(), "utf8"));
    const on = screen.getAllDisplays().some((d) => b.x < d.workArea.x + d.workArea.width && b.x + b.width > d.workArea.x && b.y < d.workArea.y + d.workArea.height && b.y + b.height > d.workArea.y);
    return on ? b : { width: b.width, height: b.height, maximized: b.maximized };
  } catch { return { width: 1200, height: 800 }; }
}
function keepBounds() {
  if (!win || win.isDestroyed()) return;
  try { fs.writeFileSync(BOUNDS(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch {}
}

// Links to other sites open in the system's browser, never inside the app. When nothing takes the address, it is copied
// and the page says so.
async function openOutside(url) {
  if (!/^(https?|mailto):/i.test(url)) return;
  try { return await shell.openExternal(url); } catch { /* the ways below */ }
  if (process.platform === "linux") {
    for (const [cmd, ...args] of [["xdg-open", url], ["gio", "open", url]]) {
      const opened = await new Promise((done) => {
        const p = spawn(cmd, args, { detached: true, stdio: "ignore" });
        p.on("error", () => done(false));
        p.on("exit", (code) => done(code === 0));
      });
      if (opened) return;
    }
  }
  clipboard.writeText(url);
  if (win && !win.isDestroyed()) win.webContents.send("open-failed", url);
}

function createWindow() {
  const b = savedBounds();
  win = new BrowserWindow({
    ...b, minWidth: 380, minHeight: 500, show: false, title: NAME,
    icon: path.join(__dirname, "icon.png"),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#111218" : "#faf7ff",
    autoHideMenuBar: true,
    // No system title bar: the app's own top bar is the window's bar (dragged to move it, its window buttons at the
    // end, src/components/app/WindowButtons.vue), like the other apps it sits beside.
    frame: false,
    // backgroundThrottling off: a note typed just before hiding the window is still saved and sent on time
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  });
  if (b.maximized) win.maximize();
  // started with the computer: out of the way (only by the clock when it keeps running there)
  win.once("ready-to-show", () => { if (!startHidden) win.show(); else if (!tray) win.minimize(); });
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
  // The page never leaves the app's own file: anything else opens in the browser.
  win.webContents.on("will-navigate", (e, url) => { if (url.split(/[?#]/)[0] !== appIndex) { e.preventDefault(); openOutside(url); } });
  for (const ev of ["resize", "move", "maximize", "unmaximize"]) win.on(ev, keepBounds);
  // the page's window buttons show maximise or restore, and dim with the window
  const tell = () => { if (win && !win.isDestroyed()) win.webContents.send("win-state", { max: win.isMaximized() || win.isFullScreen(), focused: win.isFocused() }); };
  for (const ev of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "focus", "blur"]) win.on(ev, tell);
  // Kept running: closing the window only hides it (Quit is in the icon's menu by the clock).
  win.on("close", (e) => { if (settings().keepRunning && tray && !quitting) { e.preventDefault(); win.hide(); win.webContents.send("win-hidden"); } });
  win.on("closed", () => { win = null; openReady = false; });
  win.webContents.on("did-navigate", () => { openReady = false; }); // (a page loaded again says it is ready again)
  win.loadFile(INDEX);
}

// Right-click in text (R: a red-underlined word showed no corrections): the spelling suggestions for a misspelt word,
// Add to dictionary, and Cut, Copy, Paste and Select all; Copy for selected text elsewhere. Electron shows no menu of its
// own, and the app's own menus (folders, notes) stop this one where they open.
// (R) The app's own page draws one menu for everything (the item's, the note's, the app's): here it only gets the
// spelling suggestions for the word under the pointer, and asks for the edits a page can't do itself.
const ctxPages = new Set();
ipcMain.on("ctx-on", (e) => { if (fromApp(e)) ctxPages.add(e.sender.id); });
ipcMain.on("edit", (e, a, w) => {
  if (!fromApp(e)) return;
  const wc = e.sender;
  if (["cut", "copy", "paste", "selectAll"].includes(a)) wc[a]();
  else if (a === "replace" && typeof w === "string" && w.length < 200) wc.replaceMisspelling(w);
  else if (a === "addWord" && typeof w === "string" && w.length < 200) wc.session.addWordToSpellCheckerDictionary(w);
});
function textMenu(wc) {
  wc.on("context-menu", (e, p) => {
    if (ctxPages.has(wc.id)) { wc.send("ctx", { misspelledWord: p.misspelledWord || "", dictionarySuggestions: (p.dictionarySuggestions ?? []).slice(0, 6) }); return; }
    const items = [];
    if (p.misspelledWord) {
      const sug = (p.dictionarySuggestions ?? []).slice(0, 6);
      for (const w of sug) items.push({ label: w, click: () => wc.replaceMisspelling(w) });
      if (!sug.length) items.push({ label: "No suggestions", enabled: false });
      items.push({ label: "Add to dictionary", click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: "separator" });
    }
    if (p.isEditable) {
      const f = p.editFlags ?? {};
      items.push({ label: "Cut", role: "cut", enabled: !!f.canCut }, { label: "Copy", role: "copy", enabled: !!f.canCopy }, { label: "Paste", role: "paste", enabled: !!f.canPaste },
        { type: "separator" }, { label: "Select all", role: "selectAll" });
    } else if (p.selectionText?.trim()) items.push({ label: "Copy", role: "copy" });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(wc) ?? undefined });
  });
}
app.on("web-contents-created", (e, wc) => textMenu(wc));
// (R) No Chromium spell checker (spellcheck: false above): on Linux it fetched its dictionaries from Google. Notes checks
// spelling itself, with the dictionaries it carries (src/core/spell.js).
app.whenReady().then(() => {
  const { session } = require("electron"), s = session.defaultSession;
  try { s.setSpellCheckerEnabled(false); } catch (e) { console.log("spell", e.message); }
  try { s.setSpellCheckerLanguages([]); } catch (e) { console.log("spell langs", e.message); }
});

// A note in a window of its own (its menu's "Open in a new window"): the same page, showing just that note.
const notesWindows = new Set();
function openNoteWindow(id) {
  const w = new BrowserWindow({
    width: 760, height: 820, minWidth: 380, minHeight: 400, show: false, title: NAME, icon: path.join(__dirname, "icon.png"),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#111218" : "#faf7ff", autoHideMenuBar: true, frame: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  });
  notesWindows.add(w);
  w.once("ready-to-show", () => w.show());
  w.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
  w.webContents.on("will-navigate", (e, url) => { if (url.split(/[?#]/)[0] !== appIndex) { e.preventDefault(); openOutside(url); } });
  const tell = () => { if (!w.isDestroyed()) w.webContents.send("win-state", { max: w.isMaximized() || w.isFullScreen(), focused: w.isFocused() }); };
  for (const ev of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "focus", "blur"]) w.on(ev, tell);
  w.on("closed", () => notesWindows.delete(w));
  w.loadFile(INDEX, { hash: "note=" + id });
}
ipcMain.on("note-window", (e, id) => { if (fromApp(e) && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(id))) openNoteWindow(id); });

// ----- files on this computer, shown in Notes without moving them (src/core/linked.js) -----
// Notes only ever reads or writes what the person picked: files they chose, and what's inside folders they chose. Those
// are kept in settings.json (linkedFiles, linkedFolders), so a linked note still opens after a restart.
const { FILE_EXT, BOOK_EXT, SHOWN, allowedPath, readPart } = require("./files-allowed.js");
const FILE_MAX = 30_000_000;
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const allowed = (p, kind = "file") => allowedPath(p, settings(), kind);
const statOf = (p) => { const st = fs.statSync(p); return { size: st.size, mtime: Math.round(st.mtimeMs) }; };
const remember = (key, list) => saveSettings({ [key]: [...new Set([...(settings()[key] ?? []), ...list])].slice(-500) });
// (R) One file dialog for every way in: Import files, Import a folder, Link files and Link a folder all open this same
// system dialog, starting where the last one was left. copy: files to import (their bytes come back with them, and
// nothing is remembered as linked); accept: the kinds Import files takes (".md,.epub,…", as an <input accept>).
const IMPORT_MAX = 1_000_000_000;
const LINK_EXT = ["md", "markdown", "txt", "text", "html", "htm", "docx", "odt", "rtf", "pdf", "doc", "log", "csv", "json", "xml", "yaml", "yml",
  // (R) books (src/lib/books.js BOOK_EXTS): a linked book opens in the reader, read from where it is
  "epub", "mobi", "prc", "pdb", "azw", "azw3", "kf8", "fb2", "fbz", "fb2.zip", "cbz", "cbr", "cb7", "xtc", "xtch", "htmlz", "txtz", "kfx", "kpf", "azw8", "lit", "lrf", "lrx", "chm", "snb", "tcr", "djvu", "djv"];
function pickerOptions({ folder = false, copy = false, accept = "" } = {}) {
  const start = settings().pickDir;
  const o = { properties: folder ? ["openDirectory"] : ["openFile", "multiSelections"], ...(start && real(start) ? { defaultPath: start } : {}) };
  if (!folder) {
    const exts = copy ? [...new Set(String(accept).split(",").map((x) => x.trim()).filter((x) => x.startsWith(".")).map((x) => x.slice(1).toLowerCase()))] : LINK_EXT;
    o.filters = [{ name: "Notes, documents and books", extensions: exts }, ...(copy ? [{ name: "All files", extensions: ["*"] }] : [])];
  }
  return o;
}
ipcMain.handle("files-pick", async (e, { folder = false, copy = false, accept = "" } = {}) => {
  if (!fromApp(e)) return [];
  const w = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(w, pickerOptions({ folder, copy, accept }));
  if (r.canceled || !r.filePaths.length) return [];
  const picked = r.filePaths.map(real).filter(Boolean);
  if (picked.length) saveSettings({ pickDir: path.dirname(picked[0]) });
  if (copy && !folder) {
    // (a copy: read once, here, and handed over; Notes is given no lasting access to the file)
    const out = [];
    for (const p of picked) { try { const st = fs.statSync(p); if (st.isFile() && st.size <= IMPORT_MAX) out.push({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)), size: st.size, mtime: Math.round(st.mtimeMs) }); } catch {} }
    return out;
  }
  remember(folder ? "linkedFolders" : "linkedFiles", picked);
  return picked.map((p) => ({ path: p, name: path.basename(p), dir: folder, ...(folder ? {} : statOf(p)) }));
});
ipcMain.handle("files-roots", (e) => (fromApp(e) ? (settings().linkedFolders ?? []).filter((d) => real(d)).map((d) => ({ path: d, name: path.basename(d) || d })) : []));
ipcMain.handle("files-list", (e, dir) => {
  const d = fromApp(e) ? allowed(dir, "dir") : null;
  if (!d) return null;
  const items = [];
  for (const x of fs.readdirSync(d, { withFileTypes: true })) {
    if (x.name.startsWith(".")) continue;
    const p = path.join(d, x.name);
    try { const st = fs.statSync(p); if (st.isDirectory()) items.push({ path: p, name: x.name, dir: true }); else if (st.isFile() && SHOWN(x.name)) items.push({ path: p, name: x.name, dir: false, size: st.size, mtime: Math.round(st.mtimeMs) }); } catch {}
  }
  return items.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true })).slice(0, 2000);
});
ipcMain.handle("files-read", (e, p) => {
  const f = fromApp(e) ? allowed(p) : null;
  if (!f) return null;
  const st = statOf(f);
  if (st.size > FILE_MAX) throw new Error("It's larger than 30 MB.");
  return { bytes: new Uint8Array(fs.readFileSync(f)), ...st };
});
// (R) a part of a book, [start, end): { bytes, size, mtime } (end = start: only its size and when it changed), read
// in pieces so a big book opens at once (src/core/linked.js bookFrom; desktop/files-allowed.js readPart)
ipcMain.handle("files-read-part", (e, p, start, end) => {
  const f = fromApp(e) ? allowed(p) : null;
  return f && BOOK_EXT.test(f) ? readPart(f, start, end) : null;
});
ipcMain.handle("files-write", async (e, p, bytes, mtime) => {
  let write;
  try { write = (await local.serverPart("write.js")).replaceFile; } catch (err) { return { ok: false, error: String(err.message) }; }
  // (nothing is waited for from here on, so the file can't change between the look at it and the write)
  const f = fromApp(e) ? allowed(p) : null;
  if (f && BOOK_EXT.test(f) && !FILE_EXT.test(f)) return { ok: false, error: "not-allowed" }; // (books are only read)
  if (!f || !(bytes instanceof Uint8Array) || bytes.length > FILE_MAX) return { ok: false, error: "not-allowed" };
  const now = statOf(f);
  if (mtime && Math.abs(now.mtime - mtime) > 1) return { ok: false, error: "changed", mtime: now.mtime };
  try { write(f, Buffer.from(bytes)); } catch (err) { return { ok: false, error: String(err.message) }; } // (keeps its permissions and owner)
  return { ok: true, ...statOf(f) };
});

// Start with the computer. Windows and Mac: the system's login items. Linux: a file in ~/.config/autostart.
const startFile = () => process.env.APPIMAGE ?? process.execPath;
function getAutostart() {
  if (process.platform === "linux") return linuxAutostart.isOn();
  return app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
}
function setAutostart(on) {
  if (process.platform === "linux") linuxAutostart.set(on, startFile());
  else app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] });
  return getAutostart();
}

// This app's own settings on this computer (settings.json): keepRunning.
const SETTINGS = () => path.join(app.getPath("userData"), "settings.json");
function settings() { try { return JSON.parse(fs.readFileSync(SETTINGS(), "utf8")) ?? {}; } catch { return {}; } }
function saveSettings(s) { try { fs.writeFileSync(SETTINGS(), JSON.stringify({ ...settings(), ...s })); } catch {} }
let quitting = false;
app.on("before-quit", () => { quitting = true; });

// Kept running: an icon by the clock (the tray). Its menu opens the app, a new note or Settings, handles updates
// (the page tells their state: "tray-state") and quits.
let tray = null;
function showWindow() { if (!win) return createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
// { version, latest, behind, busy, can, state, next, pct, auto: { check, download } } from src/core/tray.js
let trayInfo = {};
// A menu choice for the page; open (a new note, Settings) brings the window forward first.
function toPage(a, v, open = false) {
  if (open || !win) showWindow();
  const send = () => win?.webContents.send("tray", { a, v });
  if (win?.webContents.isLoading()) win.webContents.once("did-finish-load", send); else send();
}
function trayMenu() {
  const u = trayInfo, auto = u.auto ?? {};
  const pct = u.pct >= 0 ? ` ${Math.round(u.pct * 100)}%` : "…";
  const upd = u.state === "ready" ? { label: `Install ${u.next || "the update"} and restart`, click: () => toPage("install") }
    : u.state === "downloading" ? { label: `Downloading ${u.next || "the update"}${pct}`, enabled: false }
    : u.busy ? { label: "Checking for updates…", enabled: false }
    : u.state === "failed" ? { label: "The download failed: try again", click: () => toPage("download") }
    : u.behind && u.can ? { label: `Download ${u.latest}`, click: () => toPage("download") }
    : u.behind ? { label: `Get ${u.latest} from its page`, click: () => toPage("get") }
    : { label: "Check for updates", click: () => toPage("check") };
  return [
    { label: `Open ${NAME}`, click: showWindow },
    { label: "New note", accelerator: QUICK_KEY, registerAccelerator: false, click: () => toPage("new", null, true) },
    { label: "Settings", click: () => toPage("settings", null, true) },
    { type: "separator" },
    { label: `${NAME} ${u.version || app.getVersion()}${u.latest && !u.behind && !u.state ? " (up to date)" : ""}`, enabled: false },
    upd,
    { label: "Auto check for updates", type: "checkbox", checked: auto.check !== false, click: (m) => toPage("auto-check", m.checked) },
    ...(u.can ? [{ label: "Auto download updates", type: "checkbox", checked: auto.download !== false, click: (m) => toPage("auto-download", m.checked) }] : []),
    { label: "Update settings…", click: () => toPage("about", null, true) },
    { type: "separator" },
    { label: "Quit", click: () => { quitting = true; app.quit(); } },
  ];
}
const setTrayMenu = () => tray?.setContextMenu(Menu.buildFromTemplate(trayMenu()));
ipcMain.on("tray-state", (e, s) => { if (!fromApp(e) || !s || typeof s !== "object") return; trayInfo = s; setTrayMenu(); });
function setTray(on) {
  if (!on) { tray?.destroy(); tray = null; return; }
  if (tray) return;
  try {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "icon.png")).resize({ width: 18, height: 18 }));
    tray.setToolTip(NAME);
    setTrayMenu();
    tray.on("click", showWindow);
  } catch { tray = null; } // a desktop with no tray: the window then closes as usual (keepRunning needs somewhere to come back from)
}

// Only the app's own page may ask these.
const fromApp = (e) => e.senderFrame?.url?.split(/[?#]/)[0] === appIndex;
// the app's own window buttons (frame: false above)
ipcMain.on("win", (e, a) => {
  const w = fromApp(e) ? BrowserWindow.fromWebContents(e.sender) : null;
  if (!w) return;
  if (a === "minimize") w.minimize();
  else if (a === "maximize") { if (w.isFullScreen()) w.setFullScreen(false); else if (w.isMaximized()) w.unmaximize(); else w.maximize(); }
  else if (a === "close") w.close();
});
ipcMain.on("win-state", (e) => { const w = fromApp(e) ? BrowserWindow.fromWebContents(e.sender) : null; e.returnValue = w ? { max: w.isMaximized() || w.isFullScreen(), focused: w.isFocused() } : null; });
ipcMain.on("local-server", (e) => { e.returnValue = fromApp(e) ? localServer : null; });
ipcMain.handle("local-signin", async (e) => { if (!fromApp(e)) return null; try { localServer = await local.signIn(); return localServer; } catch { return null; } });
ipcMain.on("theme", (e, t) => { if (fromApp(e) && ["dark", "light", "system"].includes(t)) nativeTheme.themeSource = t; });
ipcMain.handle("autostart", (e, on) => (!fromApp(e) ? false : on === undefined ? getAutostart() : setAutostart(!!on)));
ipcMain.handle("version", () => app.getVersion());
ipcMain.handle("keep-running", (e, on) => {
  if (!fromApp(e)) return false;
  if (on !== undefined) { saveSettings({ keepRunning: !!on }); setTray(!!on); }
  return !!settings().keepRunning;
});

// ----- updates from the project's GitHub releases (electron-updater) -----
// The page decides when (src/core/update.js): it asks for the download once a newer version is out, and the
// person's "Restart to update" installs it. Never on its own at quit: on Linux's deb and rpm the system asks for the
// password then, which nobody expects on closing an app. The Mac app isn't signed, so it can't replace itself there:
// the page offers the release page instead.
const canUpdate = app.isPackaged && process.platform !== "darwin";
let updater = null;
function getUpdater() {
  if (!canUpdate) return null;
  if (!updater) {
    ({ autoUpdater: updater } = require("electron-updater"));
    updater.autoDownload = false;
    updater.logger = { info: (m) => updateLog(m), warn: (m) => updateLog(`warn: ${m}`), error: (m) => updateLog(`error: ${m}`), debug: () => {} };
    updater.autoInstallOnAppQuit = false;
    updater.on("download-progress", (p) => {
      win?.setProgressBar(p.total > 0 ? p.percent / 100 : -1);
      win?.webContents.send("update-progress", p.total > 0 ? p.percent / 100 : -1);
    });
  }
  return updater;
}
// What the updater did, kept in update.log beside the app's settings (the last 200 lines), to see why an update failed.
function updateLog(line) {
  try {
    const f = path.join(app.getPath("userData"), "update.log");
    const old = fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").slice(-199) : [];
    fs.writeFileSync(f, [...old, `${new Date().toISOString()} ${String(line).slice(0, 500)}`].join("\n"));
  } catch {}
}
// held here: a notification that is garbage-collected loses its click
let updateNotice = null;
function updateReady(version) {
  win?.setProgressBar(-1);
  // only when the window is out of sight (closed to the icon, or minimised): open, its update bar says it
  if (!Notification.isSupported() || (win && win.isVisible() && !win.isMinimized())) return;
  updateNotice = new Notification({ title: `${NAME} ${version} is ready`, body: "Open Notes and choose Restart to update.", icon: path.join(__dirname, "icon.png") });
  updateNotice.on("click", showWindow);
  updateNotice.show();
}
ipcMain.on("update-can", (e) => { e.returnValue = fromApp(e) && canUpdate; });
// The release's own list of files and their SHA-512s, from the last look: the Linux install checks the file against
// it as root (linux-install.js, security audit M-3).
let lastInfo = null;
const releaseSha512 = (file) => (lastInfo?.files ?? []).find((f) => path.basename(String(f.url ?? "")) === path.basename(file))?.sha512 ?? null;
function sameAsRelease(file) {
  const want = releaseSha512(file);
  try { return !!want && require("crypto").createHash("sha512").update(fs.readFileSync(file)).digest("base64") === want; } catch { return false; }
}
ipcMain.handle("update-download", async (e) => {
  const u = fromApp(e) ? getUpdater() : null;
  if (!u) return null;
  try {
    const r = await u.checkForUpdates();
    lastInfo = r?.updateInfo ?? null;
    const v = r?.updateInfo?.version ?? null;
    if (!v || !r.isUpdateAvailable) return null;
    win?.webContents.send("update-found", v); // the page says "Downloading" only now
    await u.downloadUpdate();
    updateReady(v);
    return v;
  } catch (err) { win?.setProgressBar(-1); throw new Error(String(err?.message ?? err).slice(0, 200), { cause: err }); }
});
// "Restart to update": one press installs it and starts the new version. The old one lets go of everything that
// could hold it (the one-window lock, so the new one isn't turned away as a second copy; the icon by the clock) and,
// once the installer has run, leaves for sure. If the install can't run (the system's password prompt was closed, the
// file is gone), it says why and stays as it was.
ipcMain.handle("update-install", async (e) => {
  const u = fromApp(e) ? getUpdater() : null;
  if (!u) return { ok: false, error: "This copy of Notes can't update itself." };
  // Linux .rpm or .deb: installed here, like the person's other apps: the system's password prompt, the package
  // manager, then the new version starts. A closed prompt changes nothing (the update stays ready); only a real failure
  // hands the file to the system's software installer, saying why.
  const pkg = process.platform === "linux" ? u.downloadedUpdateHelper?.file : null;
  if (pkg && /\.(rpm|deb)$/i.test(pkg)) {
    const r = await linuxInstall.install(pkg, { sha512: releaseSha512(pkg), log: updateLog });
    if (r.ok) {
      updateLog("installed, starting the new version");
      quitting = true;
      app.releaseSingleInstanceLock();
      setTray(false);
      // (not app.relaunch(): it starts the app with no_new_privs, and the next update's password prompt then refuses,
      // linux-install.js: noNewPrivs)
      const [prog, args] = linuxInstall.relaunchCmd({ exe: process.execPath, args: process.argv.slice(1), pid: process.pid });
      updateLog(`starting the new version: ${prog} ${args.join(" ")}`);
      try { spawn(prog, args, { detached: true, stdio: "ignore" }).unref(); } catch (err) { updateLog(`couldn't start it again: ${err?.message ?? err}`); }
      setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) w.destroy(); app.exit(0); }, 100);
      return { ok: true };
    }
    if (r.cancelled) { updateLog("install cancelled at the password prompt"); return { ok: false, cancelled: true }; }
    if (r.restart) { updateLog(`install refused: ${r.error}`); return { ok: false, error: r.error }; }
    // (a file that isn't the release's is never handed to the software installer either)
    if (r.mismatch || !sameAsRelease(pkg)) { updateLog(`install refused: ${r.error}`); return { ok: false, error: r.mismatch ? r.error : "The downloaded update can't be checked. Download it again." }; }
    updateLog(`install failed: ${r.error}`);
    const opened = fs.existsSync(pkg) ? await shell.openPath(pkg).catch((err) => String(err?.message ?? err)) : "gone";
    if (!opened) { updateLog(`handed to the software installer: ${pkg}`); return { ok: false, handed: true, error: r.error }; }
    return { ok: false, error: r.error };
  }
  let failed = null;
  const onError = (err) => { failed = err; };
  u.on("error", onError);
  quitting = true;
  app.releaseSingleInstanceLock();
  const hadTray = !!tray;
  setTray(false);
  try { u.quitAndInstall(false, true); } catch (err) { failed = err; }
  u.removeListener("error", onError);
  if (failed || !u.quitAndInstallCalled) {
    quitting = false;
    app.requestSingleInstanceLock();
    if (hadTray) setTray(true);
    updateLog(`install failed: ${String(failed?.message ?? failed ?? "not started")}`);
    return { ok: false, error: String(failed?.message ?? "The installer didn't start.").replace(/^Error: /, "").slice(0, 200) };
  }
  updateLog("installing, restarting");
  // the updater quits the app itself; whatever might still hold it, it goes now
  setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) w.destroy(); app.exit(0); }, 1500);
  return { ok: true };
});

// opened again while it runs (Linux, Windows): the open window comes forward
// (R) "Open with" Notes: a PDF or a book from the file manager opens in the reader (src/core/incoming.js). The file
// comes as the program's argument (at start, or to the copy already running), or as macOS's open-file. Only these
// kinds are read, and nothing larger than a book may be (500 MB); the page says so when a file can't be opened
const OPEN_EXT = /\.(pdf|epub|mobi|prc|pdb|azw|azw3|kf8|fb2|fb2\.zip|fbz|cbz|cbr|cb7|xtc|xtch|htmlz|txtz)$/i;
let openReady = false; // the main window's page is there and listening; until then files wait in openQueue
const openQueue = [];
const opensIn = (argv) => argv.slice(1).filter((a) => !a.startsWith("-") && OPEN_EXT.test(a) && path.isAbsolute(a));
function openWith(files) {
  for (const f of files) openQueue.push(f);
  if (!openReady || !win || win.isDestroyed()) return;
  for (const f of openQueue.splice(0)) {
    let bytes = null, problem = "";
    try {
      const st = fs.statSync(f);
      if (!st.isFile()) continue;
      if (st.size > 500 * 1024 * 1024) problem = "large"; else bytes = fs.readFileSync(f);
    } catch { problem = "unreadable"; }
    win.webContents.send("open-file", { name: path.basename(f), bytes, problem });
  }
}
// (a note's own window loads the same page and says it too: files go to the main window, so only its word counts)
ipcMain.on("open-file-ready", (e) => { if (!fromApp(e) || e.sender !== win?.webContents) return; openReady = true; openWith([]); });
openWith(opensIn(process.argv));
app.on("open-file", (e, f) => { e.preventDefault(); if (OPEN_EXT.test(f)) { openWith([f]); if (app.isReady()) showWindow(); } });
app.on("second-instance", (_e, argv) => { showWindow(); openWith(opensIn(argv)); });
app.on("activate", () => { if (!win) createWindow(); });
app.on("window-all-closed", () => { if (process.platform !== "darwin" && !(settings().keepRunning && tray)) app.quit(); });
app.on("before-quit", () => local.stop());
app.on("will-quit", () => { try { globalShortcut.unregisterAll(); } catch {} });

app.whenReady().then(async () => {
  if (process.platform === "linux" && app.isPackaged) linuxAutostart.repair(startFile());
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  // A new note from anywhere: Ctrl+Alt+N (Command+Option+N on a Mac) brings Notes up on a new note, ready to type in.
  // (If another app holds that key, the icon menu's New note still does it.)
  try { if (!globalShortcut.register(QUICK_KEY, () => toPage("new", null, true))) console.error(`${NAME}: ${QUICK_KEY} is taken by another app`); }
  catch (e) { console.error(`${NAME}: no ${QUICK_KEY}: ${e.message}`); }
  // The local server first, so the page finds it ready (a failure only means "Not connected" for that account).
  try { localServer = await local.start(); } catch (e) { console.error(`${NAME}: the local server didn't start: ${e.message}`); }
  setTray(!!settings().keepRunning);
  createWindow();
});
