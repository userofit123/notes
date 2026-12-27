import { keyboardFromApp } from "./keyboard.js";
import { backNow } from "./back.js";
// Inside the Android app (android/, Capacitor): the same window.notesApp bridge the desktop app gives
// (desktop/preload.js), made here from Capacitor's plugins, so accounts.js works the same on both. Imported first
// (main.js), before accounts.js looks for it. Does nothing in a browser or the desktop app.
// The phone's own account has no server: its notes are kept in the app itself (stores/notebook.js, core/notebookDb.js).
const cap = typeof window !== "undefined" ? window.Capacitor : null;
const P = (name) => cap?.Plugins?.[name];

if (cap?.getPlatform?.() === "android" && !window.notesApp) {
  window.notesApp = {
    android: true,
    // links to other sites open in the phone's browser, over the app
    openLink: (url) => P("Browser")?.open({ url }),
  };

  // The page runs behind clear status and navigation bars (NotesBarsPlugin), so its own background shows under the
  // clock and the navigation buttons. It pads itself by the bars' sizes: --nst / --nsb / --nsl / --nsr (tokens.css).
  const pad = ({ top, bottom, left = 0, right = 0, ime }) => {
    if (ime !== undefined) keyboardFromApp(ime);
    const r = document.documentElement.style;
    r.setProperty("--nst", top + "px"); r.setProperty("--nsb", bottom + "px"); r.setProperty("--nsl", left + "px"); r.setProperty("--nsr", right + "px");
  };
  // (R) Back: one step at a time (a sheet or menu, the sidebar, the note, then each folder up to All notes), and
  // only from All notes does it leave the app
  P("App")?.addListener?.("backButton", () => { if (!backNow()) P("App")?.exitApp?.(); });
  P("NotesBars")?.addListener?.("insets", pad);
  P("NotesBars")?.insets?.().then(pad, () => {});
  // The clock and the navigation buttons go light on a dark look and dark on a light one (theme.js).
  window.notesBars = (bg, dark) => {
    const c = /^#[0-9a-f]{3}$/i.test(bg) ? "#" + [...bg.slice(1)].map((x) => x + x).join("") : bg;
    if (/^#[0-9a-f]{6}$/i.test(c)) P("NotesBars")?.set?.({ bg: c, dark })?.catch?.(() => {});
  };
}
