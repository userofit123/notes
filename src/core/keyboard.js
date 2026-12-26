// Is the on-screen keyboard open? The phone's formatting bar shows only then, sitting on the keyboard (R: "if the
// keyboard is not open, hide it"). In the Android app the keyboard shrinks the page and NotesBarsPlugin says so
// (androidApp.js: keyboardFromApp); in a phone's browser the visible part of the page gets shorter (visualViewport),
// and --kb is how much (the bar sits that far up).
import { reactive } from "vue";

export const keyboard = reactive({ open: false, fromApp: false });
const root = () => document.documentElement;
function look() {
  const v = window.visualViewport;
  const kb = v ? Math.max(0, Math.round(innerHeight - v.height - v.offsetTop)) : 0;
  root().style.setProperty("--kb", `${kb}px`);
  if (!keyboard.fromApp) keyboard.open = kb > 80;
}
export function keyboardFromApp(open) { keyboard.fromApp = true; keyboard.open = !!open; root().classList.toggle("kb-open", !!open); }
if (typeof window !== "undefined") {
  // the screen checks (e2e/touch.cjs) open and close a keyboard the way the Android app reports one
  if (/[?&]e2e\b/.test(location.search)) window.notesKeyboard = keyboardFromApp;
  window.visualViewport?.addEventListener("resize", look);
  window.visualViewport?.addEventListener("scroll", look);
  look();
}
