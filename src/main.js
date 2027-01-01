import "./core/polyfills.js";
import "./core/stale.js"; // a page left open across an update loads the new build
import "./core/inputMethod.js"; // before anything listens for keys
import "./core/swUpdate.js"; // the web app shows a new build as soon as the server has it
import "./core/androidApp.js"; // the Android app's bridge, before accounts.js looks for it
import "./core/accounts.js"; // before anything reads this device's copy: puts the open account's things in place (apps only)
import { createApp } from "vue";
import App from "./App.vue";
import { vTrap } from "./core/trap.js";
import "./style.css";
import "./core/theme.js";
import "./core/tip.js";
import "./core/strayDrops.js"; // a file dropped beside everything never opens in place of Notes

// Focus rings are for the keyboard (base.css): <html> carries "kbd" from a press of Tab until the next tap or click.
const root = document.documentElement;
addEventListener("keydown", (e) => { if (e.key === "Tab") root.classList.add("kbd"); }, true);
addEventListener("pointerdown", () => root.classList.remove("kbd"), true);

// Fields use 14px text (tokens.css), and Safari on an iPhone or iPad zooms the page into any field under 16px when it
// gets the focus. maximum-scale=1 stops that zoom there, while pinching to zoom still works (iOS ignores the limit for
// the user's own gestures); other browsers would honour it and lose pinch zoom, so iOS only.
if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
  const vp = document.querySelector("meta[name=viewport]");
  if (vp && !/maximum-scale/.test(vp.content)) vp.content += ", maximum-scale=1";
}

// Errors nothing else catches (a timer, a promise, an event handler) go to this device's error log, Settings > About
// (best-practice audit BP-9). Vue's own are caught by App.vue.
import { logError } from "./core/errorLog.js";
addEventListener("error", (e) => { if (e.error || e.message) logError("Unexpected error", e.error ?? e.message); });
addEventListener("unhandledrejection", (e) => logError("Unexpected error", e.reason));

createApp(App).directive("trap", vTrap).mount("#app");
// (R8) a pane that's scrolling shows its scrollbar (src/styles/shared.css), for a moment after it stops
{ const t = new WeakMap(); addEventListener("scroll", (e) => { const el = e.target; if (!(el instanceof Element)) return; el.dataset.scrolling = ""; clearTimeout(t.get(el)); t.set(el, setTimeout(() => delete el.dataset.scrolling, 900)); }, { capture: true, passive: true }); }
