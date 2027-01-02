// The phone's (and a narrow window's) sidebar: its slide in and out with the dim, a finger dragging or flicking it
// shut, and the blur that comes only once it's still. (audit BP-12) taken out of NotesApp.vue, as it was there.
import { computed, nextTick, ref } from "vue";

export function useDrawer({ drawer, navEl, root, stack, overlay }) {
  // A flick or a drag toward its own edge closes the sidebar; it follows the finger meanwhile.
  let swipe = null, drawerDone = null;
  function swipeStart(e) {
    if (!drawer.value || swipe || (e.pointerType === "mouse" && e.button !== 0)) return;
    // (review) times are the touch's own (when the finger moved), not when the code got to it: on a slow phone the moves
    // reach the code tens of ms late and bunched, which read a quick flick as slow
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, dx: 0, on: false, trail: [] };
  }
  function swipeMove(e) {
    if (!swipe || e.pointerId !== swipe.id) return;
    const rtl = getComputedStyle(navEl.value).direction === "rtl";
    const dx = (e.clientX - swipe.x) * (rtl ? -1 : 1), dy = e.clientY - swipe.y;
    if (!swipe.on) {
      if (Math.abs(dx) < 8 || Math.abs(dy) > Math.abs(dx)) { if (Math.abs(dy) > 10) swipe = null; return; }
      swipe.on = true; navEl.value.setPointerCapture?.(e.pointerId); navEl.value.classList.add("dragging");
      // (review) the speed counts from where the finger came down too: a quick flick whose moves arrive together (a busy
      // frame) still reads as fast
      swipe.trail.push([swipe.t, 0]);
      // (review) a finger that catches the sidebar while it's still sliding takes it from where it is: the slide stops there
      // (and counts as done), so letting go then closes it or springs it back like any other drag
      const nav = navEl.value;
      if (nav.getAnimations().length) {
        const w0 = nav.offsetWidth || 1; swipe.base = -(1 - shownPart(nav)) * w0;
        nav.getAnimations().forEach((a) => a.cancel()); scrimEl.value?.getAnimations().forEach((a) => a.cancel());
        nav.classList.remove("closing"); scrimEl.value?.classList.remove("closing"); if (scrimEl.value) scrimEl.value.style.opacity = "";
        const d = drawerDone; drawerDone = null; d?.();
      }
    }
    swipe.dx = Math.min(0, dx + (swipe.base || 0));
    // (review) the finger's last moves, for how fast it was going when let go (not its speed over the whole drag)
    const now = e.timeStamp;
    // (review) over the last 150ms, the finger coming down included: on a slow phone a 60px flick's moves come 30-55ms apart,
    // and 90ms held only its last two (0.34 px a ms, read as slow, where the whole flick went 0.45)
    swipe.trail.push([now, swipe.dx]); while (swipe.trail.length > 2 && now - swipe.trail[0][0] > 150) swipe.trail.shift();
    const w = navEl.value.offsetWidth || 1;
    navEl.value.style.translate = `${(rtl ? -1 : 1) * swipe.dx}px 0`;
    navEl.value.parentElement?.style.setProperty("--nb-scrim", String(1 + swipe.dx / w));
    const dim = root.value?.querySelector(".nb-scrim"); if (dim) dim.style.translate = `${(rtl ? -1 : 1) * swipe.dx}px 0`;
  }
  function swipeEnd(e) {
    if (!swipe || e.pointerId !== swipe.id) return;
    // the last move, where the finger left (the browser taking the touch over says no place: 0, 0, which read as a drag all
    // the way across, and shut the sidebar)
    if (swipe.on && e.type !== "pointercancel") swipeMove(e);
    const { dx, on, trail } = swipe; swipe = null;
    if (!on) return;
    const el = navEl.value, w = el.offsetWidth || 1, rtl = getComputedStyle(el).direction === "rtl";
    // (review) still moving: no blur and a near-solid ground until it has come to rest (frosted only once it's open again)
    el.classList.add("moving"); el.classList.remove("dragging");
    // (review) closed when let go past a third of its width, or flicked shut (fast, over the last moves); else back open
    // (review) the flick first, as phones' own drawers do: fast toward shut over the last moves (0.35 px a ms) closes it,
    // however short; then the distance (past a third)
    // (the fastest from any of those moves to where the finger left, so a finger that stops before lifting reads as slow)
    const now = e.timeStamp, kept = trail.filter(([t]) => now - t <= 150).slice(0, -1);
    const speed = kept.reduce((m, [t, x]) => Math.max(m, (x - dx) / Math.max(16, now - t)), 0);
    const close = (speed > 0.35 && -dx > 8) || -dx > w / 3;
    // (M-1) the sidebar goes on from where the finger let go, not from fully open: the rest of the way out (or back in),
    // in time for the distance left, and the dim with it; then it's taken away with nothing more to play
    const scrim = root.value?.querySelector(".nb-scrim"), from = Math.max(0, Math.min(1, 1 + dx / w));
    const left = close ? from : 1 - from, still = document.documentElement.dataset.motion === "off";
    const ms = still ? 0 : Math.max(90, Math.round(left * (close ? 200 : 280) * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-scale")) || 1)));
    const end = `${close ? (rtl ? 100 : -100) : 0}% 0`;
    const a = el.animate([{ translate: el.style.translate || "0 0" }, { translate: end }], { duration: ms, easing: close ? "cubic-bezier(.23, 1, .32, 1)" : "cubic-bezier(.32, .72, 0, 1)", fill: "forwards" });
    scrim?.animate([{ opacity: from, translate: scrim.style.translate || "0 0" }, { opacity: close ? 0 : 1, translate: close ? `${(rtl ? 1 : -1) * w}px 0` : "0 0" }], { duration: ms, easing: close ? "cubic-bezier(.23, 1, .32, 1)" : "cubic-bezier(.32, .72, 0, 1)", fill: "forwards" });
    a.finished.then(() => {
      el.style.translate = ""; el.parentElement?.style.removeProperty("--nb-scrim"); if (scrim) scrim.style.translate = "";
      if (close) { quietLeave.value = true; drawer.value = false; nextTick(() => { quietLeave.value = false; el.classList.remove("moving"); el.getAnimations().forEach((x) => x.cancel()); }); }
      else {
        el.getAnimations().forEach((x) => x.cancel()); scrim?.getAnimations().forEach((x) => x.cancel());
        el.classList.remove("moving"); el.classList.add("frosting"); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove("frosting")));
      }
    }).catch(() => {});
  }
  const quietLeave = ref(false); // the sidebar was already swiped out: it goes without its own close
  // (review) A phone's sidebar opens on the drawer curve and closes quicker on a fast-start curve (an exit is quicker than
  // an entrance), the dim on the very same timing, so both finish together. Turned around part way (a tap while it
  // moves, Back), it goes on from where it is, in time for the way left. While it moves it has no blur (Android draws a
  // moving blur apart from the panel); once still, the blur is turned on under a near-solid ground first, then the ground
  // fades to frosted.
  const scrimEl = ref(null), drawerDim = ref(false);
  // (review) closing takes as long as 0.1.23's did on screen (shut about 165ms after the tap), fast at the start and easing
  // out, but every frame smaller than the one before and the first under a quarter of the way (0.1.23's first frame was a third)
  const OPEN_MS = 320, CLOSE_MS = 150, OPEN_EASE = "cubic-bezier(.32, .72, 0, 1)", CLOSE_EASE = "cubic-bezier(.3, .6, .5, 1)";
  const shownPart = (el) => {
    // how far out the sidebar is now (0 shut, 1 open), from where it's drawn (mid-animation too)
    const t = (getComputedStyle(el).translate || "").split(" ")[0], w = el.offsetWidth || 1;
    const x = !t || t === "none" ? 0 : t.endsWith("%") ? (parseFloat(t) / 100) * w : parseFloat(t) || 0;
    return Math.max(0, Math.min(1, 1 - Math.abs(x) / w));
  };
  // (audit L-6) while a phone's sidebar slides, a list's rows aren't drawn in more steps (that waits for the slide's end)
  const drawerMoving = ref(false); let drawerMovingT = /** @type {any} */ (0);
  function moveDrawer(el, open, done) {
    const scrim = scrimEl.value, rtl = getComputedStyle(el).direction === "rtl";
    const motion = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-scale")) || 1;
    const off = document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const turning = el.classList.contains("moving");
    const from = turning ? shownPart(el) : open ? 0 : 1;
    const dimFrom = turning && scrim ? Number(getComputedStyle(scrim).opacity) : from;
    el.getAnimations().forEach((a) => a.cancel()); scrim?.getAnimations().forEach((a) => a.cancel());
    el.classList.remove("frosting");
    el.classList.add("moving"); el.classList.toggle("closing", !open); scrim?.classList.toggle("closing", !open);
    const left = open ? 1 - from : from;
    const ms = off ? 0 : Math.max(open ? 140 : 110, Math.round((open ? OPEN_MS : CLOSE_MS) * left * motion));
    const at = (p) => `${(rtl ? 1 : -1) * (1 - p) * 100}% 0`;
    const easing = open ? OPEN_EASE : CLOSE_EASE;
    if (off) { el.style.opacity = ""; }
    const a = el.animate(off ? [{ opacity: open ? 0 : 1 }, { opacity: open ? 1 : 0 }] : [{ translate: at(from) }, { translate: at(open ? 1 : 0) }], { duration: off ? 120 : ms, easing, fill: "forwards" });
    // (R) the dim's edge is the panel's edge: the same move, in pixels of the panel's width
    const w = el.offsetWidth || 1, dimAt = (p) => `${(rtl ? 1 : -1) * (1 - p) * w}px 0`;
    scrim?.animate(off ? [{ opacity: dimFrom }, { opacity: open ? 1 : 0 }] : [{ opacity: dimFrom, translate: dimAt(from) }, { opacity: open ? 1 : 0, translate: dimAt(open ? 1 : 0) }], { duration: off ? 120 : ms, easing, fill: "forwards" });
    drawerDone = open ? done : null;
    drawerMoving.value = true; clearTimeout(drawerMovingT); drawerMovingT = setTimeout(() => { drawerMoving.value = false; }, (off ? 120 : ms) + 80);
    // (review L-6) closing: the panel is drawn once fully off the screen before it's taken away (taking it away can be a
    // long frame on a slow phone, and the last few pixels of the slide stayed on the screen for it)
    const afterPaint = (f) => (open || off ? f() : requestAnimationFrame(() => requestAnimationFrame(f)));
    a.finished.then(() => afterPaint(() => {
      if (el.getAnimations().some((x) => x !== a && x.playState === "running")) return; // turned around meanwhile
      drawerDone = null;
      el.style.translate = open ? "" : el.style.translate; if (scrim && open) { scrim.style.opacity = ""; scrim.style.translate = ""; }
      el.classList.remove("moving", "closing"); scrim?.classList.remove("closing");
      // come to rest open: the blur goes on under the near-solid ground, then the ground fades to frosted
      if (open) { el.classList.add("frosting"); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove("frosting"))); }
      else drawerDim.value = false;
      el.getAnimations().forEach((x) => x.cancel()); scrim?.getAnimations().forEach((x) => x.cancel());
      done();
    })).catch(() => { /* turned around: the next move carries on */ });
  }
  const drawerHooks = computed(() => (!stack.value ? { name: "nb-drawer", css: overlay.value && !quietLeave.value } : {
    css: false,
    // (R) before the sidebar is first painted it already sits off the screen, near-solid and with no blur, and the dim is
    // clear: on a real phone the slide's first frame can come a frame late (the phone's own drawing starts it), and
    // without this that frame showed the sidebar's box, and the dim, in their open place
    onBeforeEnter: (el) => { el.classList.add("moving"); el.style.translate = getComputedStyle(el).direction === "rtl" ? "100% 0" : "-100% 0"; if (scrimEl.value) { scrimEl.value.style.opacity = "0"; scrimEl.value.style.translate = `${getComputedStyle(el).direction === "rtl" ? "" : "-"}${el.offsetWidth || Math.min(innerWidth * 0.86, 320)}px 0`; } drawerDim.value = true; },
    onEnter: (el, done) => moveDrawer(el, true, done),
    onLeave: (el, done) => { if (quietLeave.value) { drawerDim.value = false; done(); return; } moveDrawer(el, false, done); },
  }));
  return { swipeStart, swipeMove, swipeEnd, quietLeave, scrimEl, drawerDim, drawerMoving, drawerHooks, shownPart, moveDrawer };
}
