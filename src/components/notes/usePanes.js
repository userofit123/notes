// The sidebar sliding in and out, and the switch between Tree, Panels and Explorer.
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { motionMs, EASE } from "../../core/motion.js";

export function usePanes({ screen, sizes, tabsFit, win }) {
  const { root, still, viewbarEl, readEl, readW, hereEl, desk, hereW, lheadEl, lheadW, overlay, drawer, float, view,
    VIEW } = screen;
  const { listW, navPx } = sizes;

  const SIDE = "notes:side";
  const sideHidden = ref(localStorage.getItem(SIDE) === "hidden");
  // (R3) The sidebar is one block: the tree; the folders and their notes; the explorer. ☰ slides the whole block out to
  // the left and back in, as one piece: what's in it never moves, fades or redraws, and the note beside only gets wider
  // or narrower. A keyboard shortcut is instant. (Each pane is pushed out by its margin in turn, first one then the next,
  // along one shared timing, so together they move as one block.)
  let animTimer = null, sliding = [];
  const gliding = ref(false), sideSlide = ref(false);
  // (R) while the panes slide, sizes read from the page (the note's width, the list header's, the tab row's) wait until the
  // slide ends: each change redrew the whole notes screen under the moving panes, on every frame, which stalled the slide
  const afterGlide = new Map();
  const glideSet = (r, v) => { if (gliding.value) afterGlide.set(r, v); else r.value = v; };
  watch(gliding, (g) => { if (g) return; for (const [r, v] of afterGlide) typeof r === "function" ? r() : (r.value = v); afterGlide.clear(); });
  const PANE_MS = 220, PANE_EASE = EASE.inOut2; // (audit C-3) the motion tokens' on-screen move
  const sidePanes = () => [...(root.value?.querySelectorAll(":scope > :is(.n-nav, .n-list)") ?? [])].filter((el) => !el.classList.contains("gone") && !el.classList.contains("nb-drawer") && el.getBoundingClientRect().width > 0);
  function settle(ms) { clearTimeout(animTimer); gliding.value = true; animTimer = setTimeout(() => (gliding.value = false), ms + 60); }
  async function slideSide(instant = false) {
    for (const a of sliding) a.cancel();
    sliding = [];
    root.value?.classList.remove("sliding");
    const hiding = !sideHidden.value;
    if (instant || still()) { sideSliding = false; return flipSide(); }
    // (review) what waits for the slide (the tabs' fit, the widths the bars read, the list's wide layout) waits for its
    // real end, not a fixed time: the slide can start a few frames late and take longer on a slow computer
    clearTimeout(animTimer); gliding.value = true; sideSlide.value = true; sideSliding = true;
    if (!hiding) {
      flipSide(); await nextTick();
      // (review) everything takes its final layout now, while the panes are still out of view (the list's header on one
      // line or two, the note bar's widths, the tabs' fit), so nothing changes after the slide's last frame
      slimSide.value = false; await nextTick();
      settleSizes(); await nextTick();
    }
    const panes = sidePanes(), ws = panes.map((el) => el.getBoundingClientRect().width), W = ws.reduce((t, w) => t + w, 0) || 1;
    let at = 0;
    sliding = panes.map((el, i) => {
      const a = at / W, b = (at + ws[i]) / W, off = `${-ws[i]}px`;
      at += ws[i];
      // the margin pulls the pane (and the panes after it) in; once a pane is fully out of view it keeps going left
      // with the block (translate), so every pane stays joined to its neighbour the whole way, both ways
      // (R) all of it moves by layout (margin and left), none by the compositor's own moves (translate): on a real
      // screen those two run apart, which let the tabs start before the sidebar; this way every part moves in one step
      const rest = `${-(W - at)}px`;
      let kf = [{ marginInlineStart: "0px", left: "0px", offset: 0 }, { marginInlineStart: "0px", left: "0px", offset: a }, { marginInlineStart: off, left: "0px", offset: b }, { marginInlineStart: off, left: rest, offset: 1 }];
      if (!hiding) kf = kf.reverse().map((k) => ({ ...k, offset: 1 - k.offset }));
      return el.animate(kf, { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: "both" });
    });
    // the view switch over the leftmost column goes and comes with it
    const vb = viewbarEl.value;
    if (vb && panes.length) {
      const b0 = ws[0] / W, off = `${-ws[0]}px`;
      let kf = [{ marginLeft: "0px", offset: 0 }, { marginLeft: off, offset: b0 }, { marginLeft: off, offset: 1 }];
      if (!hiding) kf = kf.reverse().map((k) => ({ ...k, offset: 1 - k.offset }));
      if (!hiding) vb.style.display = "";
      sliding.push(vb.animate(kf, { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: "both" }));
    }
    // the tab row: with the sidebar away it starts after ☰ (52px), with it in view at 8px. It moves there along the
    // same slide, in the last 44px of it, so the tabs glide to their place and never jump at the end
    const top = root.value?.querySelector(":scope > .nb-top");
    if (top && panes.length && W > 44) {
      const c = (W - 44) / W;
      let kf = [{ paddingInlineStart: "8px", offset: 0 }, { paddingInlineStart: "8px", offset: c }, { paddingInlineStart: "52px", offset: 1 }];
      if (!hiding) kf = kf.reverse().map((k) => ({ ...k, offset: 1 - k.offset }));
      sliding.push(top.animate(kf, { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: "both" }));
    }
    const run = sliding;
    // (review) showing it, the panes are drawn first where the slide starts (that first frame can take a while: the list
    // is drawn then), and only then do all the parts set off together: started at once, the slide was most of the way
    // done by the time that frame showed, so it looked like a snap
    // (review) while it slides, the panes are layers of their own and the note keeps its drawing to itself, so each frame
    // costs less and more of them reach the screen
    root.value?.classList.add("sliding");
    for (const a of run) a.pause();
    if (!hiding) {
      // (three frames: the screen can show a frame a step after it's made, and the panes' first drawing is the slow one)
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      if (run !== sliding) return;
    }
    // (review) every part is moved together, frame by frame, by the time gone, but never more than an eighth of the way in
    // one frame: on a slow computer (or a busy moment) each frame takes longer, and the slide still shows at least 8 steps
    // (a little slower) instead of jumping most of the way at once. At full speed nothing changes (each step is about a 13th)
    await new Promise((done) => {
      let t = 0, last = performance.now();
      const step = (now) => {
        if (run !== sliding) return done();
        t = Math.min(PANE_MS, t + Math.min(now - last, PANE_MS / 8)); last = now;
        for (const a of run) a.currentTime = t;
        if (t >= PANE_MS) done(); else requestAnimationFrame(step);
      };
      requestAnimationFrame((now) => { last = now; requestAnimationFrame(step); });
    });
    if (run !== sliding) return; // (pressed again meanwhile: that one carries on from here)
    // (review) the last step is drawn first; the work that waited for the slide (the list's wide layout, the tabs' fit)
    // comes in the frame after it, so the slide never stands still just short of its end
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (run !== sliding) return;
    if (hiding) { flipSide(); await nextTick(); }
    for (const a of run) a.cancel();
    sliding = [];
    root.value?.classList.remove("sliding");
    // (the sizes read while it moved were in-between ones: they're dropped, and the final ones read now, the same as
    // what showing already set, so nothing changes now)
    afterGlide.clear();
    sideSliding = false; sideSlide.value = false; gliding.value = false;
    if (!sideHidden.value) slimSide.value = false;
    settleSizes();
  }
  // the sizes the bars and the list header are laid out by, read from the page at once (the same as the watchers read)
  function settleSizes() {
    const box = (el) => { if (!el) return null; const cs = getComputedStyle(el), r = el.getBoundingClientRect(); return r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth); };
    const rw = box(readEl.value); if (rw != null) readW.value = rw;
    const he = hereEl.value && (desk.value && hereEl.value.parentElement ? hereEl.value.parentElement : hereEl.value); const hw = box(he); if (hw != null) hereW.value = Math.round(hw);
    const lw = box(lheadEl.value); if (lw != null) lheadW.value = Math.round(lw);
    // (R) the tabs follow the room they have on every frame of the slide, so they're read as it goes, not ahead of it
    if (!sideSliding) tabsFit();
  }
  function toggleSide(e) {
    if (overlay.value) { drawer.value = !drawer.value; return; }
    slideSide(!e?.type || e.type === "keydown");
  }
  // A view switch changes what's in the block, in place: the new view's panes are there at once and what's in them fades
  // in; the switch itself, the foot (Files, Settings) and the top bar don't change. Where the block's width changes (the
  // tree is narrower), its edge moves to the new width, with the note beside it; nothing comes in from a side.
  // (audit L15/L16) The sidebar's right edge moves by moving a pane, never by changing its width, so what's in it never
  // reflows. The notes' column beside the leftmost one slides in from under it, or back under it. Explorer (one pane)
  // keeps its width and is cut along its right edge, with the note beside it following that edge. (The sliding column
  // is cut where the leftmost one ends, so it never shows through the frosted column above it.)
  function moveEdge(pane, dx, closing) {
    const under = pane.previousElementSibling?.classList.contains("n-nav") && !pane.previousElementSibling.classList.contains("gone");
    let kf = under
      ? [{ marginInlineStart: "0px", clipPath: "inset(0 0 0 0)" }, { marginInlineStart: `${-dx}px`, clipPath: `inset(0 0 0 ${dx}px)` }]
      : [{ marginInlineEnd: "0px", clipPath: "inset(0 0 0 0)" }, { marginInlineEnd: `${-dx}px`, clipPath: `inset(0 ${dx}px 0 0)` }];
    if (!closing) kf = kf.reverse();
    if (under) { const nav = pane.previousElementSibling; nav.style.zIndex = "4"; nav.style.position = "relative"; setTimeout(() => { nav.style.zIndex = ""; nav.style.position = ""; }, PANE_MS + 40); }
    return pane.animate(kf, { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: closing ? "forwards" : "none" });
  }
  async function switchDesk(v) {
    if (sideHidden.value) { setView(v); slideSide(); return; }
    // (R "just do it like when i go from tab 2 to tab 1, the sidebar adjusts but shows") every switch is the one from
    // Panels to Tree: the sidebar stays in view the whole time, its left edge and the view switch over it never move, and
    // only its right edge moves when the width changes (Tree is the leftmost column alone; Panels is it plus the notes'
    // column; Explorer is one pane as wide as those two). What's inside changes in place, with no fade: nothing in the
    // sidebar goes blank or comes back. Narrower: the edge folds in first, then the new view is there; wider: the new view
    // is there at once and the edge opens out to the right
    const total = (els) => els.reduce((t, el) => t + el.getBoundingClientRect().width, 0);
    const was = sidePanes(), Tb = total(was);
    const listPx = listW.value || parseFloat(getComputedStyle(root.value).getPropertyValue("--nb-listw")) || 300;
    const Ta = v === "tree" ? navPx() : navPx() + listPx;
    if (!still() && was.length && Ta < Tb - 1) {
      settle(PANE_MS * 2);
      const last = was.at(-1), w = last.getBoundingClientRect().width, to = Math.max(0, w - (Tb - Ta));
      await moveEdge(last, w - to, true).finished.catch(() => {});
      setView(v); await nextTick();
      for (const a of last.getAnimations()) a.cancel();
      return;
    }
    setView(v);
    await nextTick();
    if (still()) return;
    const panes = sidePanes(), Tn = total(panes);
    settle(PANE_MS);
    // wider than before (from Tree): the sidebar's right edge glides out from where it was
    if (Tn > Tb + 1 && panes.length) {
      const last = panes.at(-1), w = last.getBoundingClientRect().width, from = Math.max(0, w - (Tn - Tb));
      moveEdge(last, w - from, false);
    }
  }
  function flipSide() {
    sideHidden.value = !sideHidden.value; localStorage.setItem(SIDE, sideHidden.value ? "hidden" : "shown");
  }
  // the folders aren't beside the notes (a phone, a narrower window, or hidden): a folder's subfolders show above its notes
  // (the list's own layout for a hidden sidebar changes once the slide that shows the sidebar has ended, not as it starts:
  // changing it then redraws the list under the moving panes and stalls the slide)
  const slimSide = ref(sideHidden.value);
  // (review) while the sidebar slides in, the list keeps its slim layout; it widens when the slide has really ended (a fixed
  // timer fired in the middle of the slide once the slide started later and ran longer, and that relayout stalled it)
  let sideSliding = false;
  watch(sideHidden, (h) => { if (h) slimSide.value = true; else if (!sideSliding) slimSide.value = false; });
  const slim = computed(() => desk.value && (float.value || slimSide.value));
  function setView(v, from) {
    view.value = v; localStorage.setItem(VIEW, v); if (v !== "panel" && win.nlevel === 0) win.nlevel = 1;
  }
  const onView = (e) => setView(e.detail);
  addEventListener("notes:view", onView); // (Settings, Notes)
  onUnmounted(() => removeEventListener("notes:view", onView));
  const pendingView = ref(null); // (R) the switch's highlight moves on the press, with the change, not after it
  const viewShown = computed(() => pendingView.value ?? view.value);
  function switchView(v) {
    if (v === view.value) return;
    if (overlay.value && desk.value) drawer.value = false; // (D-11) the drawer makes way for the new view
    if (desk.value) { pendingView.value = v; return switchDesk(v).finally(() => { if (pendingView.value === v) pendingView.value = null; }); }
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";
    setView(v);
    if (still) return;
    // (audit P-L3) a phone: the new look fades in where the old one was (a page cross-fade wasn't run while the menu
    // closed, so the list just swapped). The list's place doesn't move; only its contents change.
    nextTick(() => {
      const body = root.value?.querySelector(".n-list .nb-pullbody") ?? root.value?.querySelector(".n-list");
      body?.animate([{ opacity: 0, transform: "scale(.985)" }, { opacity: 1, transform: "none" }], { duration: motionMs(200), easing: EASE.out });
    });
  }

  return { sideHidden, gliding, sideSlide, switchView, slideSide, toggleSide, switchDesk, PANE_MS, PANE_EASE,
    glideSet, slim, viewShown };
}
