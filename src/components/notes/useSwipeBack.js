// A phone: swiping an open note away to go back to the list, and how the two pages and their bars follow.
import { computed, nextTick, ref } from "vue";
import { motionMs } from "../../core/motion.js";

export function useSwipeBack({ screen, win }) {
  const { dir, stack, still, lvl, root, readEl, listEl } = screen;

  /* (R) the page that leaves must be gone when the move ends: end the move on a timer, not on the browser's own
     "transition ended" signal, which the Android WebView can skip (the old page then stayed on screen, half faded) */
  const pushMs = () => { const ms = motionMs(dir.value === "fwd" ? 320 : 256) + 30; return { enter: ms, leave: ms }; };
  const push = computed(() => (stack.value && !peeking.value && !peekQuiet.value ? (dir.value === "fwd" ? "m-push-fwd" : "m-push-back") : "n-none"));
  // (R) A phone: swipe an open note to the right to go back. The note follows the finger with the list showing under
  // it (a little to the left and dimmed, coming forward as the note goes), the same picture as the Back button's slide.
  // Let go past a third of the way, or with a flick, and the note slides out; otherwise it springs back. Not while
  // typing (the keyboard is up), selecting text, or in something that scrolls sideways (a table, code, a diagram).
  const peeking = ref(false), peekQuiet = ref(false), peekHold = ref(false);
  // (R) while a page leaves, the bar that comes stays unseen under the one going (which stays solid): they swap in the one
  // task that takes the leaving page away, so no frame shows both bars, or neither
  const barHold = ref(0);
  // only for the Back and open slides: a swipe's end swaps the bars itself (peekEnd)
  // (R: only the note moves) a note sliding in over the list, or away off it, carries its own ground under its page, as in
  // a swipe, so the list under it never shows through the note: the ground starts under the bar, which stays put
  function groundTop(el) {
    const g = el?.querySelector?.(":scope > .nb-peekground"), bar = el?.querySelector?.(":scope > .n-rbar"); if (!g || !bar) return;
    g.style.top = `${Math.round(bar.getBoundingClientRect().bottom)}px`;
    const t = getComputedStyle(document.body, "::before"); g.style.setProperty("--peek-tex", t.display === "none" ? "0" : t.opacity);
  }
  const groundGone = (el) => { const g = el?.querySelector?.(":scope > .nb-peekground"); if (g && !peekEls) g.style.top = ""; };
  // (review 2b) on Back the bars swap when the note's slide really starts: the slide waits a frame or more for the screen
  // to take it over, and until then the note's bar stays on top, so the list's bar never shows before the note moves
  function barGo(el) {
    groundTop(el); if (push.value === "n-none") return;
    el.dataset.barHold = "1";
    const on = () => { if (el.dataset.barHold === "1" && !el.dataset.barOn) { el.dataset.barOn = "1"; barHold.value++; } };
    if (push.value !== "m-push-back" || still()) return on();
    requestAnimationFrame(() => {
      const a = [...el.children].filter((c) => !c.matches(".n-rbar, .nb-peekground")).flatMap((c) => c.getAnimations()).find((x) => x.playState !== "finished");
      if (a && a.pending) { a.ready.then(on, on); setTimeout(on, 200); } else on();
    });
  }
  function barGone(el) { if (el.dataset.barHold !== "1") return; delete el.dataset.barHold; if (el.dataset.barOn) { delete el.dataset.barOn; barHold.value = Math.max(0, barHold.value - 1); } }
  let peek = null;
  const peekOn = () => !!peek; // (a finger is down on the note)
  const NOSWIPE = "pre, table, .nb-tools, input:focus, textarea:focus, select, .nb-drawn, .ctx, [data-noswipe], .tableWrapper, .nb-find";
  function peekStart(e) {
    if (!stack.value || lvl.value !== 2 || peeking.value || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (e.target.closest?.(NOSWIPE) || document.documentElement.classList.contains("kb-open") || (window.visualViewport && window.visualViewport.height < innerHeight - 120)) return;
    peek = { x: t.clientX, y: t.clientY, dx: 0, on: false, v: 0, lt: performance.now(), lx: t.clientX };
  }
  function peekMove(e) {
    if (!peek) return;
    const t = e.touches[0], rtl = document.documentElement.dir === "rtl";
    const dx = (t.clientX - peek.x) * (rtl ? -1 : 1), dy = t.clientY - peek.y;
    if (!peek.on) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { peek = null; return; }
      if (dx < 14 || dx < Math.abs(dy) * 1.6) return;
      const sel = getSelection(); if (sel && !sel.isCollapsed) { peek = null; return; }
      peek.on = true; peek.x += 14 * (rtl ? -1 : 1); peeking.value = true;
    }
    e.preventDefault();
    const now = performance.now(), W = root.value.clientWidth;
    peek.v = ((t.clientX - peek.lx) * (rtl ? -1 : 1)) / Math.max(1, now - peek.lt); peek.lt = now; peek.lx = t.clientX;
    peek.dx = Math.max(0, Math.min(W, (t.clientX - peek.x) * (rtl ? -1 : 1)));
    peekPaint(peek.dx / W, rtl);
  }
  // (R "only the note swipes away, not the top bar") the finger moves the note's page only, as the Back button does: the
  // panes stay where they are, the one top bar stays put (the note's fades as the list's comes in, in the same place), the
  // list's page comes in from under the note, and the note's page carries its own ground so nothing shows through it
  // Each frame sets only what moves or fades, on the few elements that do (a value set on the whole app made every frame
  // restyle the whole note: a long note's swipe ran at a few frames a second on a slow phone)
  let peekEls = null;
  function peekFind() {
    const r = readEl.value, l = listEl.value; if (!r || !l) return null;
    const body = l.querySelector(":scope > .nb-pullbody"), lhead = body?.querySelector(":scope > .n-lhead");
    const ground = r.querySelector(":scope > .nb-peekground"), rbar = r.querySelector(":scope > .n-rbar");
    const els = {
      read: [...r.children].filter((x) => x !== rbar && x !== ground), rbar, ground,
      list: [...l.children].filter((x) => x !== body && !x.matches(".nb-fab, .nb-fab2")).concat(body ? [...body.children].filter((x) => x !== lhead) : []),
      lhead, lheadKids: lhead ? [...lhead.children] : [], fabs: [...l.querySelectorAll(":scope > :is(.nb-fab, .nb-fab2)")],
    };
    if (ground) {
      if (rbar) ground.style.top = `${Math.round(rbar.getBoundingClientRect().bottom)}px`;
      // the note's own ground is the wallpaper and its texture, as they are behind it at rest (the texture's strength comes
      // from the page's own layer, so it matches in every look)
      const t = getComputedStyle(document.body, "::before"); ground.style.setProperty("--peek-tex", t.display === "none" ? "0" : t.opacity);
    }
    return els;
  }
  function peekPaint(p, rtl = document.documentElement.dir === "rtl") {
    const el = root.value; if (!el) return;
    peekEls ??= peekFind(); if (!peekEls) return;
    const W = el.clientWidth, s = rtl ? -1 : 1, x = `${s * p * W}px 0`, clamp = (v) => String(Math.max(0, Math.min(1, v)));
    for (const e of peekEls.read) e.style.translate = x;
    // (R; layout audit L-1) the list under it stays put, full width and solid: only the note moves
    // (R) the top bar never fades, and it changes with the move, not after: it shows what letting go now would give, the
    // list's once the note is a third of the way out (letting go there closes it), the note's again if the finger goes back
    const toList = p >= 1 / 3;
    if (peekEls.lhead) peekEls.lhead.style.visibility = toList ? "" : "hidden";
    if (peekEls.rbar) peekEls.rbar.style.visibility = toList ? "hidden" : "";
    for (const e of peekEls.fabs) e.style.opacity = clamp((p - 0.4) * 1.7);
    const g = peekEls.ground;
    if (g) { g.style[rtl ? "right" : "left"] = `${p * W}px`; g.style.setProperty("--peek-sh", `${Math.round((1 - p) * 22)}%`); }
  }
  const peekClear = () => {
    const els = peekEls; peekEls = null; if (!els) return;
    for (const e of [...els.read, ...els.list, ...els.lheadKids, ...els.fabs, els.rbar, els.lhead, els.ground].filter(Boolean)) { e.style.translate = ""; e.style.opacity = ""; }
    if (els.lhead) els.lhead.style.visibility = "";
    if (els.rbar) els.rbar.style.visibility = "";
    if (els.ground) for (const k of ["left", "right", "top"]) els.ground.style[k] = "";
  };
  // the rest of the way (or back), on the finger's own curve, frame by frame
  function peekTo(from, to, ms) {
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    return new Promise((res) => {
      if (!ms) { peekPaint(to); return res(); }
      const t0 = performance.now();
      const step = (now) => { const t = Math.min(1, (now - t0) / ms); peekPaint(from + (to - from) * ease(t)); if (t < 1) requestAnimationFrame(step); else res(); };
      requestAnimationFrame(step);
    });
  }
  async function peekEnd() {
    if (!peek) return;
    const { on, dx, v } = peek; peek = null;
    if (!on) return;
    const W = root.value.clientWidth, p = dx / W;
    const go = p > 1 / 3 || v > 0.5;
    const ms = still() ? 0 : Math.round((go ? 1 - p : p) * 300 + 80);
    await peekTo(p, go ? 1 : 0, ms);
    if (go) {
      // the note is off the screen: the bars swap in this one frame (the list's shows, the note's goes)
      if (peekEls?.lhead) peekEls.lhead.style.visibility = "";
      if (peekEls?.rbar) peekEls.rbar.style.visibility = "hidden";
      // the note is gone: the list takes its place with no second move, and the panes stay as they are (full width) until
      // the note's pane has gone (it left the list at half the screen for a frame or two: the two panes side by side)
      peekQuiet.value = true; dir.value = "back";
      win.nlevel = 1;
      // the panes stay as they are until the note's pane is really gone from the screen (on a slow phone its leave can end
      // after a fixed wait, and for that one frame the two panes sat side by side)
      await nextTick();
      await new Promise((res) => { const t0 = performance.now(); const step = () => { const r = readEl.value; if (!r || !r.getClientRects().length || performance.now() - t0 > 2000) res(); else requestAnimationFrame(step); }; requestAnimationFrame(step); });
      peeking.value = false; peekClear();
      await nextTick(); peekQuiet.value = false;
    } else {
      // sprung back: the list goes away under the note at once, with no leave of its own (it played one, its title fading
      // out over the note's)
      // (the panes stay laid over each other, and the note's ground stays under it, until the list has gone: side by side
      // for a frame, the list showed at half the screen)
      peekQuiet.value = true; peekHold.value = true; peeking.value = false;
      await nextTick();
      await new Promise((res) => { const t0 = performance.now(); const step = () => { const l = listEl.value; if (!l || !l.getClientRects().length || performance.now() - t0 > 2000) res(); else requestAnimationFrame(step); }; requestAnimationFrame(step); });
      peekHold.value = false; peekClear();
      await nextTick(); peekQuiet.value = false;
    }
  }

  return { peeking, peekQuiet, pushMs, push, peekHold, barHold, groundTop, groundGone, barGo, barGone, peekStart,
    peekMove, peekEnd, peekOn };
}
