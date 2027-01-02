// A phone's list and note under a finger: pulled down to get the newest, the + that steps aside, a tap on the bar.
import { computed, onMounted, onUnmounted, ref } from "vue";
import { toast } from "../../stores/notes.js";
import { refreshUpdate } from "../../core/update.js";
import { syncNotebook } from "../../stores/notebook.js";

export function usePull({ screen }) {
  const { stack, root, drawer, readEl, listEl } = screen;

  // (audit P-L18, P-L20) the floating + steps aside while the list scrolls down, so it doesn't sit on rows being read or
  // held, and comes back as soon as the list scrolls up or stops at the top
  const fabAway = ref(false);
  let fabY = 0;
  function fabScroll(e) {
    const el = e.target; if (!(el instanceof Element) || !el.closest?.(".n-list")) return;
    const y = el.scrollTop; if (Math.abs(y - fabY) < 6) return;
    fabAway.value = y > fabY && y > 40; fabY = y;
  }
  onMounted(() => document.addEventListener("scroll", fabScroll, { capture: true, passive: true }));
  // (audit P-M4) a phone: a tap on the empty part of a top bar scrolls that page back to its top
  function barToTop(e) {
    if (!stack.value) return;
    const bar = e.target.closest?.(".n-lhead, .n-rbar"); if (!bar || e.target.closest("button, input, a, label, [role=button]")) return;
    const pane = bar.closest(".n-list, .n-read"); if (!pane) return;
    const sc = [pane, ...pane.querySelectorAll("*")].find((x) => x.scrollHeight > x.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(x).overflowY) && x.scrollTop > 0);
    sc?.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  onMounted(() => root.value?.addEventListener("click", barToTop));
  onUnmounted(() => document.removeEventListener("scroll", fabScroll, { capture: true }));
  const PULL_AT = 64;
  const pull = ref(/** @type {any} */ ({ y: 0, on: false, held: false, turn: 0, at: "list" }));
  let pullFrom = null;
  // (R) the same pull works on an open note: from its top, with the keyboard closed and nothing picked in its text (a
  // drag there is choosing words, not pulling), so it never fires while scrolling the note or dragging over its text
  const keyboardUp = () => { const a = document.activeElement, vv = window.visualViewport; return !!a?.closest?.("input, textarea, [contenteditable=true], [contenteditable='']") && (!vv || vv.height < window.innerHeight * 0.85); };
  function pullStart(e, at = "list") {
    pullFrom = null;
    if (!stack.value || e.touches.length !== 1 || drawer.value) return;
    const sc = at === "note" ? readEl.value : listEl.value;
    if (sc && sc.scrollTop > 0) return;
    if (at === "note" && (keyboardUp() || !(window.getSelection()?.isCollapsed ?? true) || e.target.closest?.(".n-rbar, .nb-find, button, a"))) return;
    pullFrom = { x: e.touches[0].clientX, y: e.touches[0].clientY, sc, at, bar: sc?.querySelector(at === "note" ? ":scope > .n-rbar" : ".n-lhead")?.offsetHeight ?? 0 };
  }
  function pullMove(e) {
    if (!pullFrom) return;
    const t = e.touches[0], dx = t.clientX - pullFrom.x, dy = t.clientY - pullFrom.y;
    if (!pull.value.on) {
      // (M-9) a move down at the top is the pull's from the first pixel, before the browser starts its own scroll
      if (dy > 0 && dy >= Math.abs(dx) && (pullFrom.sc?.scrollTop ?? 0) <= 0 && e.cancelable) e.preventDefault();
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (dy <= 0 || dy < Math.abs(dx) * 1.2 || (pullFrom.sc?.scrollTop ?? 0) > 0 || (pullFrom.at === "note" && !(window.getSelection()?.isCollapsed ?? true))) { pullFrom = null; return; }
      pull.value = { ...pull.value, on: true, at: pullFrom.at, bar: pullFrom.bar }; pullFrom.y = t.clientY; return;
    }
    if (e.cancelable) e.preventDefault();
    const d = Math.max(0, t.clientY - pullFrom.y);
    pull.value = { ...pull.value, y: Math.round(d < PULL_AT * 1.5 ? d * 0.55 : PULL_AT * 0.825 + (d - PULL_AT * 1.5) * 0.25) };
  }
  // (review) let go far enough: the page settles a little lower and stays there, the spinner turning in the room above it
  // (never over the title), until the refresh is done; then both glide back up together. Not far enough: it glides back.
  const PULL_HOLD = 52;
  const pullEase = ref(false);
  let easeT = /** @type {any} */ (0);
  const easeFor = (ms) => { clearTimeout(easeT); pullEase.value = true; easeT = setTimeout(() => { pullEase.value = false; }, ms); };
  function pullEnd() {
    if (!pull.value.on) { pullFrom = null; return; }
    const from = pull.value.y, go = from >= PULL_AT * 0.75;
    pullFrom = null;
    easeFor(go ? 60_000 : 400);
    pull.value = { ...pull.value, y: go ? PULL_HOLD : 0, on: false, turn: Math.round(from * 4) };
    if (go) holdPull();
  }
  async function holdPull() {
    if (pull.value.held) return;
    pull.value = { ...pull.value, held: true };
    const t0 = Date.now();
    try { refreshUpdate().catch(() => {}); await syncNotebook(); }
    catch { toast("Couldn't refresh your notes", { message: "The server isn't answering. You're seeing the notes kept on this device.", level: "warn" }); }
    finally { setTimeout(() => { easeFor(400); pull.value = { ...pull.value, held: false, y: 0 }; }, Math.max(0, 700 - (Date.now() - t0))); }
  }
  // (R) the bars stay where they are: only what is under them follows the finger, and the mark turns just under the bar
  const pullStyle = computed(() => {
    const p = pull.value, k = Math.min(1, p.y / (PULL_AT * 0.75)), top = { top: (p.bar ?? 0) + "px" };
    // (R "only the icon should spin") the disc and its shadow never turn: the turn is the icon's alone (--pull-turn)
    if (p.on) return { ...top, opacity: k, transform: `translate(-50%, ${p.y / 2 - 19}px) scale(${0.6 + 0.4 * k})`, transition: "none", "--pull-turn": `${Math.round(p.y * 4)}deg` };
    return p.held ? { ...top, opacity: 1, transform: `translate(-50%, ${PULL_HOLD / 2 - 19}px)`, "--pull-turn": `${p.turn}deg` } : { ...top, opacity: 0, transform: "translate(-50%, -19px) scale(.6)", "--pull-turn": `${p.turn}deg` };
  });
  const bodyShift = computed(() => (pull.value.y && pull.value.at === "list" ? { "--pull-y": pull.value.y + "px" } : null));
  const noteShift = computed(() => (pull.value.y && pull.value.at === "note" ? { "--pull-y": pull.value.y + "px" } : null));

  return { holdPull, pull, fabAway, pullStart, pullMove, pullEase, pullEnd, pullStyle, bodyShift, noteShift };
}
