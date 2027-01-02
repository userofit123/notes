// A phone's note bar: which buttons fit on it, by the screen's width.
import { nextTick, onUnmounted, ref, watch } from "vue";
import { theme } from "../../core/theme.js";

export function useNoteBar({ screen }) {
  const { root, stack } = screen;

  // (review, R) the phone's note bar has the same buttons on every note: which ones fit is decided by the screen's width
  // alone, never by how long the note's place or edit time is (those are cut with … instead). On narrower screens the
  // least-used buttons move into ⋮, one at a time: Outline, then Pin, then View, then Open notes.
  const barFold = ref(0);
  // (review) the widths below were set for the edit time as it is drawn with the app's own fonts (BAR_REF px for the longest
  // one). A computer or phone whose fonts draw it wider (another font setting, or its own fallback fonts) needs that much
  // more room before a button stays on the bar, so the time is never cut. Measured once per font, never per note.
  const BAR_REF = 100;
  let barFont = "", barText = 0;
  function barLongest() {
    const cs = getComputedStyle(document.documentElement);
    const font = `400 ${cs.getPropertyValue("--fs-label").trim() || "12px"} ${cs.fontFamily}`;
    if (font === barFont) return barText;
    const c = (/** @type {any} */ (barLongest).c ??= document.createElement("canvas").getContext("2d")); c.font = font;
    const day = new Date(2026, 8, 30).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    barFont = font; barText = Math.max(...["Edited 59 min ago", "Edited 23 h ago", "Edited Yesterday", `Edited ${day}`].map((t) => c.measureText(t).width));
    return barText;
  }
  function fitBar() {
    const w = root.value?.clientWidth ?? innerWidth, more = Math.max(0, Math.ceil(barLongest() - BAR_REF)) + 84; // (R) + the find button (its 44px, and the room the place and edit time keep)
    barFold.value = !stack.value ? 0 : w >= 412 + more ? 0 : w >= 372 + more ? 1 : w >= 300 + more ? 2 : w >= 270 + more ? 3 : 4;
  }
  const fontsCame = () => { barFont = ""; if (stack.value) fitBar(); };
  document.fonts?.addEventListener?.("loadingdone", fontsCame);
  onUnmounted(() => document.fonts?.removeEventListener?.("loadingdone", fontsCame));
  watch(() => theme.fnt, () => { barFont = ""; nextTick(() => { if (stack.value) fitBar(); }); });

  return { barFold, fitBar };
}
