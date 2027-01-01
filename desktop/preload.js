const { contextBridge, ipcRenderer } = require("electron");

// What the page can ask the desktop app (window.notesApp), only in the app's own page (a file). Nothing else from
// Electron is reachable.
if (window === window.top && location.protocol === "file:") contextBridge.exposeInMainWorld("notesApp", {
  desktop: true,
  platform: process.platform,
  // The window has no system title bar (desktop/main.js): the page draws its window buttons. win("minimize" |
  // "maximize" (or restore) | "close"); winState() is { max, focused }, and on("win-state") tells each change.
  frameless: true,
  win: (a) => ipcRenderer.send("win", a),
  // a note in a window of its own
  noteWindow: (id) => ipcRenderer.send("note-window", id),
  // files on this computer, picked by the person (src/core/linked.js)
  files: {
    pick: (opts) => ipcRenderer.invoke("files-pick", opts),
    roots: () => ipcRenderer.invoke("files-roots"),
    list: (dir) => ipcRenderer.invoke("files-list", dir),
    read: (p) => ipcRenderer.invoke("files-read", p),
    readPart: (p, start, end) => ipcRenderer.invoke("files-read-part", p, start, end),
    write: (p, bytes, mtime) => ipcRenderer.invoke("files-write", p, bytes, mtime),
  },
  // (R) right-click in text: the page shows its own menu, with the app's spelling suggestions for the word under the
  // pointer (ctx: { misspelledWord, dictionarySuggestions }), and asks the app to cut, copy, paste or fix a word
  ctxOn: (cb) => { ipcRenderer.send("ctx-on"); ipcRenderer.on("ctx", (_, p) => cb(p)); },
  edit: (a, w) => ipcRenderer.send("edit", a, typeof w === "string" ? w : null),
  winState: () => ipcRenderer.sendSync("win-state"),
  // The local account's server on this computer: { url, token }, or null (src/core/accounts.js).
  local: ipcRenderer.sendSync("local-server"),
  // A new key for the local account when its key stopped working: { url, token }, or null.
  localSignIn: () => ipcRenderer.invoke("local-signin"),
  // "dark", "light" or "system": the title bar follows the app's look.
  theme: (t) => ipcRenderer.send("theme", t),
  autostart: (on) => ipcRenderer.invoke("autostart", on),
  version: () => ipcRenderer.invoke("version"),
  // Closing the window leaves the app running by the clock (true/false); with nothing, whether it does.
  keepRunning: (on) => ipcRenderer.invoke("keep-running", on),
  // Updates from the project's releases (not on the Mac): download the newer version (resolves with it, or null when
  // there's none), then install it, which restarts the app. Progress comes as on("update-progress", 0-1, or -1).
  update: ipcRenderer.sendSync("update-can") ? {
    download: () => ipcRenderer.invoke("update-download"),
    install: () => ipcRenderer.invoke("update-install"),
  } : null,
  // The icon by the clock: its menu shows the update's state (src/core/tray.js) and its choices come as on("tray",
  // { a, v }).
  trayState: (s) => ipcRenderer.send("tray-state", s),
  // (R) a PDF or a book opened with Notes from the computer's file manager: { name, bytes } for each, at start
  // too; or { name, problem: "large" | "unreadable" } for one that can't be opened
  onOpenFile: (cb) => { ipcRenderer.on("open-file", (_e, f) => cb(f)); ipcRenderer.send("open-file-ready"); },
  on: (what, cb) => {
    if (!["open-failed", "update-progress", "win-state", "win-hidden", "tray", "update-found"].includes(what)) return;
    ipcRenderer.on(what, (_e, data) => cb(data));
  },
});
