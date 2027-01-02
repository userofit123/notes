// (R) The outline, like Google Docs: the open note's headings beside it, and where you are in them.
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { below, openMenu } from "../../core/menu.js";
import { motionMs } from "../../core/motion.js";

export function useOutline({ screen, panes, noteList }) {
  const { note, readEl, readW, desk, overlay, beside, area, still } = screen;
  const { glideSet, PANE_MS, PANE_EASE } = panes;
  const { shut } = noteList;

  // ---- (R) The outline, like Google Docs: the note's headings (H1 to H3; # to ### in Markdown), as you type. On a
  // computer a slim column at the left of the note (the ≡ button in the note's bar, Ctrl+Shift+O; kept per device), the
  // section in sight marked as you scroll; on a phone a list from the same button in the note's bar. A click goes there.
  const OUTLINE = "notes:outline";
  const outlineOn = ref(localStorage.getItem(OUTLINE) !== "0");
  const setOutline = (on) => { outlineOn.value = !!on; localStorage.setItem(OUTLINE, on ? "1" : "0"); };
  const plainText = (h) => h.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
  const heads = computed(() => {
    const n = note.value;
    if (!n || shut(n) || n.thin || !n.body) return [];
    const out = [];
    // (R) a note switched from Markdown to rich keeps its Markdown words until it is first edited (opening a note never
    // writes it), so a rich note's headings are read from its Markdown then, not only from <h1>..<h3>
    if (n.type === "plain" || !/^\s*</.test(n.body)) {
      let fence = false;
      n.body.split("\n").forEach((line, i) => {
        if (/^\s*(```|~~~)/.test(line)) fence = !fence;
        const m = !fence && line.match(/^(?:\s{0,3}(?:>|[-*+]|\d+[.)])\s+)*(#{1,3})\s+(.+?)\s*#*\s*$/);
        if (m) out.push({ lvl: m[1].length, text: m[2].replace(/[*_`]/g, ""), line: i });
      });
    } else for (const m of n.body.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) { const t = plainText(m[2]); if (t) out.push({ lvl: +m[1], text: t }); }
    const top = Math.min(...out.map((h) => h.lvl));
    return out.map((h, i) => ({ ...h, i, depth: h.lvl - top }));
  });
  let readRo = null;
  watch(readEl, (el) => { readRo?.disconnect(); if (!el) return; readRo = new ResizeObserver(([x]) => glideSet(readW, x.contentRect.width)); readRo.observe(el); });
  onUnmounted(() => readRo?.disconnect());
  // the column needs room beside the note (the note keeps 440px or more); a narrower note opens the outline as a list
  // from its button, as a phone does
  const outlineRoom = computed(() => readW.value >= 232 + 440 || (showOutlineWas && readW.value >= 232 + 400));
  let showOutlineWas = false;
  const showOutline = computed(() => (showOutlineWas = desk.value && !overlay.value && outlineOn.value && heads.value.length > 0 && !beside.value && outlineRoom.value));
  const outAt = ref(0);
  // where each heading is on the page: the drawn headings, or a Markdown note's lines (measured in a copy of its box)
  function headTops() {
    const box = readEl.value; if (!box) return [];
    const base = box.getBoundingClientRect().top - box.scrollTop;
    const body = box.querySelector(".nb-page .nb-body");
    const md = area.value?.topAt && box.contains(area.value.el) ? area.value : null;
    if (body && !md) return [...body.querySelectorAll("h1, h2, h3")].map((h) => h.getBoundingClientRect().top - base);
    if (!md) return [];
    // (a Markdown note: a heading's place is its line's, from the editor's own measure)
    const lines = md.value.split("\n"), starts = []; let at = 0; for (const l of lines) { starts.push(at); at += l.length + 1; }
    return heads.value.map((h) => md.topAt(starts[h.line] ?? 0) - base);
  }
  const BARS = () => (readEl.value?.querySelector(".n-rbar")?.offsetHeight ?? 0) + (readEl.value?.querySelector(".nb-tools:not(.docked)")?.offsetHeight ?? 0) + 16;
  function goHead(h) {
    const box = readEl.value, y = headTops()[h.i];
    if (!box || y == null) return;
    box.scrollTo({ top: Math.max(0, y - BARS()), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    outAt.value = h.i;
    const ta = area.value;
    if (ta?.hasFocus?.()) { const at = ta.value.split("\n").slice(0, h.line).join("\n").length + (h.line ? 1 : 0); ta.setSelectionRange(at, at); }
  }
  let outFrame = 0;
  function trackHead() {
    if (outFrame || !heads.value.length) return;
    outFrame = requestAnimationFrame(() => {
      outFrame = 0;
      const box = readEl.value; if (!box) return;
      const line = box.scrollTop + BARS() + 8, tops = headTops();
      if (!tops.length) return; // the note isn't drawn yet: keep the first heading marked
      let at = 0; tops.forEach((t, i) => { if (t <= line) at = i; });
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) at = tops.length - 1; // the end of the note: its last heading
      outAt.value = at;
    });
  }
  watch(() => [note.value?.id, heads.value.length], () => { outAt.value = 0; nextTick(trackHead); });
  // (R) the outline button is on every note, so the bar never changes; a note with no headings says so
  const outlineMenu = (e) => openMenu(e, [{ head: "Outline" }, ...(heads.value.length ? [] : [{ note: "No headings yet. Start a line with a heading (Heading 1 to 3, or # in Markdown) and it shows here." }]), ...heads.value.map((h) => ({ ol: true, lvl: h.depth, on: h.i === outAt.value, label: h.text, run: () => goHead(h) }))], below(e));
  // the outline comes in from the left edge as the note moves over for it, and goes back the same way
  function olIn(el, done) { if (still()) return done(); el.animate([{ opacity: 0, transform: "translateX(-12px)" }, { opacity: 1, transform: "none" }], { duration: motionMs(PANE_MS), easing: PANE_EASE }).finished.then(done, done); }
  function olOut(el, done) { if (still()) return done(); el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-12px)" }], { duration: motionMs(PANE_MS * 0.7), easing: PANE_EASE, fill: "forwards" }).finished.then(done, done); }

  return { heads, outlineRoom, setOutline, outlineOn, outlineMenu, BARS, showOutline, outAt, goHead, trackHead, olIn,
    olOut };
}
