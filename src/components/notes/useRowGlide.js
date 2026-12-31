// The list's and the tree's rows: each row that stays glides to its new place when the list changes, a leaving row keeps
// its place while it fades. (audit BP-12) taken out of NotesApp.vue, as it was there.
import { motionMs, EASE } from "../../core/motion.js";

export function useRowGlide({ root, navScroll }) {
  // (audit P-H4) a leaving row keeps its place while it fades: its place is read for all rows in one pass before the list
  // changes (reading it row by row, between the writes, made the first search key stall for seconds on a phone)
  const rowPlace = new WeakMap();
  // (review 3) where each row is on screen: its place in the list plus any move it's still making (a row still gliding from
  // the last change starts the next glide from where it's seen, never from its place in the list)
  const rowShift = (el) => { const t = getComputedStyle(el).transform; if (!t || t === "none") return [0, 0]; const m = new DOMMatrix(t); return [m.m41, m.m42]; };
  function readRows() { const r = root.value; if (!r) return; for (const el of r.querySelectorAll(".n-items > *, .nb-tree > *")) { const [sx, sy] = rowShift(el); rowPlace.set(el, [el.offsetTop + sy, el.offsetHeight, el.offsetLeft + sx]); } }
  const rowGlide = new WeakMap();
  // (audit L-15) rows that stay slide to their new place in one batch: every new place is read first, then each row moves
  // (the list's own move step read and wrote each row in turn, a layout per row: ~150 ms before the first frame on delete)
  function glideRows(sel = ".n-items > *") {
    const r = root.value, ms = motionMs(220); if (!r || !ms || navScroll.value?.classList.contains("unfolding")) return;
    const moves = [];
    // (review) only rows on screen (where they were or where they go) glide; a row out of sight is simply in its new place
    // (a long list moved every row below in every frame, and a slow computer dropped frames for rows nobody saw)
    const vh = innerHeight;
    for (const el of r.querySelectorAll(sel)) {
      const was = rowPlace.get(el); if (!was || el.classList.contains("nbl-leave-active")) continue;
      const dy = was[0] - el.offsetTop, dx = was[2] - el.offsetLeft;
      if (Math.abs(dy) > 0.5 || Math.abs(dx) > 0.5) moves.push([el, dx, dy]);
    }
    // every place read first, then the writes (a cancel between two reads made the next read lay the page out again)
    // (a row still sliding from the last change is drawn moved: its place in the list is its rect less that move)
    const seen = moves.map(([el, , dy]) => { const t = el.getBoundingClientRect(), sy = rowShift(el)[1], top = t.top - sy, bot = t.bottom - sy; return bot + Math.max(dy, 0) >= 0 && top + Math.min(dy, 0) <= vh; });
    for (let i = moves.length - 1; i >= 0; i--) if (!seen[i]) { rowGlide.get(moves[i][0])?.cancel(); moves.splice(i, 1); }
    for (const [el, dx, dy] of moves) { rowGlide.get(el)?.cancel(); rowGlide.set(el, el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: ms, easing: EASE.inOut2 })); }
  }
  const pinLeave = (el) => { const [t, h] = rowPlace.get(el) ?? [el.offsetTop, el.offsetHeight]; el.style.top = `${t}px`; el.style.height = `${h}px`; };
  return { readRows, glideRows, pinLeave, rowPlace };
}
