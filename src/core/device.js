import { ref } from "vue";
// The phone layout:
// - any screen under 640px wide, and
// - a touch screen whose short side is under 500px, in either orientation (a phone turned sideways is still a phone).
// <html> gets the class "phone" (and "landscape" when it is wider than tall) so styles can follow the same rule.
const mq = matchMedia("(max-width: 640px), (pointer: coarse) and (hover: none) and (max-height: 500px), (pointer: coarse) and (hover: none) and (max-width: 500px)");
// (R) sideways is the phone itself turned, not the page getting short: the keyboard coming up makes the page wider than
// tall, which read as "sideways" and hid the note's top bar while typing. So it's taken from the screen, not the page.
const screenSideways = () => { const sc = globalThis.screen; if (!sc) return false; return sc.orientation?.type ? sc.orientation.type.startsWith("landscape") : sc.width > sc.height; };
export const phone = ref(mq.matches);
export const landscape = ref(screenSideways());
// The window's size, for things sized by hand.
export const vw = ref(innerWidth);
export const vh = ref(innerHeight);
function mark() {
  const h = document.documentElement;
  h.classList.toggle("phone", phone.value);
  h.classList.toggle("landscape", phone.value && landscape.value);
}
mq.addEventListener("change", (e) => { phone.value = e.matches; mark(); });
const turned = () => { const l = screenSideways(); if (l !== landscape.value) { landscape.value = l; mark(); } };
globalThis.screen?.orientation?.addEventListener?.("change", turned); addEventListener("orientationchange", turned); addEventListener("resize", turned, { passive: true });
addEventListener("resize", () => { vw.value = innerWidth; vh.value = innerHeight; }, { passive: true });
mark();
// What this device is called where a note says where it was made or changed ("Linux computer", "Android phone",
// "Browser on Windows"): plain words, nothing that tells one person's device from another's.
const ua = navigator.userAgent || "";
const os = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iPhone" : /Mac/i.test(ua) ? "Mac" : /Win/i.test(ua) ? "Windows" : /Linux|X11|CrOS/i.test(ua) ? "Linux" : "";
const host = typeof window !== "undefined" ? window.notesApp : null;
export const deviceName = host?.android ? "Android phone" : host ? `${os || "This"} computer`.replace("Mac computer", "Mac") : os ? `Browser on ${os}` : "A browser";
// (R) Where something was made or changed, in plain words: "in this browser", "on this phone", "in a browser on
// Linux", "on a Linux computer", "on an Android phone", "on a Mac". Starts in lower case (Cap() for the start of a line).
export function onDevice(name) {
  const n = String(name ?? "").trim();
  if (!n) return "";
  if (n === deviceName) return /^(Browser on|A browser)/.test(n) ? "in this browser" : /phone$/i.test(n) ? "on this phone" : "on this computer";
  if (/^Browser on /.test(n)) return `in a browser on ${n.slice(11)}`;
  if (n === "A browser") return "in a browser";
  if (n === "This computer") return "on a computer";
  return `on ${/^[AEIOU]/i.test(n) ? "an" : "a"} ${n}`;
}
export const Cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
