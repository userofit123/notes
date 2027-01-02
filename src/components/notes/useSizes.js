// How wide the folders and the list are on a computer: dragged, by key, and kept on this device.
import { computed, ref } from "vue";

export function useSizes({ screen }) {
  const { desk, navEl, root, browse } = screen;

  // The list of notes is as wide as the window allows (wider on a big screen), or as wide as it was dragged to.
  const LISTW = "notes:listw";
  const listW = ref(Number(localStorage.getItem(LISTW)) || 0);
  // (R2) The folders' column (Panels and Tree alike) is as wide as its edge was dragged to (280px at first; 220 to 440)
  const NAVW = "notes:navw";
  // (R) never narrower than the view switch over it, with its margins (220 + 10 each side), so the switch is never cut
  const NAV_MIN = 240;
  const navW = ref(Math.max(0, Number(localStorage.getItem(NAVW)) || 0) && Math.max(240, Number(localStorage.getItem(NAVW))));
  const listStyle = computed(() => (desk.value ? { ...(listW.value ? { "--nb-listw": `${listW.value}px` } : {}), ...(navW.value ? { "--nb-navw": `${navW.value}px` } : {}) } : null));
  let navSizing = null;
  const keepNavW = () => { if (navW.value) localStorage.setItem(NAVW, String(navW.value)); else localStorage.removeItem(NAVW); };
  function navSizeStart(e) {
    if (e.button !== 0) return;
    navSizing = { x: e.clientX, w: navEl.value.getBoundingClientRect().width, rtl: getComputedStyle(root.value).direction === "rtl" };
    e.preventDefault();
    const h = e.currentTarget; h.setPointerCapture(e.pointerId); h.classList.add("on");
    const up = () => { removeEventListener("pointermove", navSizeMove); if (navSizing) { navSizing = null; h.classList.remove("on"); keepNavW(); } };
    addEventListener("pointermove", navSizeMove); addEventListener("pointerup", up, { once: true });
  }
  function navSizeMove(e) { if (navSizing) navW.value = Math.round(Math.min(440, Math.max(NAV_MIN, navSizing.w + (e.clientX - navSizing.x) * (navSizing.rtl ? -1 : 1)))); }
  function navSizeEnd(e) { if (!navSizing) return; navSizing = null; e.currentTarget.classList.remove("on"); keepNavW(); }
  function navSizeKey(e) {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
    if (!step) return;
    e.preventDefault();
    navW.value = Math.round(Math.min(440, Math.max(NAV_MIN, (navW.value || navEl.value.getBoundingClientRect().width) + step))); keepNavW();
  }
  const navSizeReset = () => { navW.value = 0; keepNavW(); };
  // a name cut with "…" shows whole in a tooltip (only when it's cut)
  function fullName(e) { const el = e.currentTarget; if (el.scrollWidth > el.clientWidth + 1) el.dataset.tip = el.textContent.trim(); else delete el.dataset.tip; }
  let sizing = null;
  function sizeStart(e) {
    if (e.button !== 0) return;
    const list = root.value.querySelector(".n-list");
    sizing = { x: e.clientX, w: list.getBoundingClientRect().width, rtl: getComputedStyle(root.value).direction === "rtl" };
    e.preventDefault(); // no text selection or native drag starts under the handle
    const h = e.currentTarget; h.setPointerCapture(e.pointerId); h.classList.add("on");
    // (gate) the drag follows the pointer on the window too: a redraw can take the handle's pointer capture mid-drag
    const up = () => { removeEventListener("pointermove", sizeMove); if (sizing) { sizing = null; h.classList.remove("on"); localStorage.setItem(LISTW, String(listW.value)); } };
    addEventListener("pointermove", sizeMove); addEventListener("pointerup", up, { once: true });
  }
  function sizeMove(e) {
    if (!sizing) return;
    const want = sizing.w + (e.clientX - sizing.x) * (sizing.rtl ? -1 : 1);
    // (R) in Explorer the column is the folders' width and the list's together: dragging changes the list's share
    listW.value = Math.round(Math.min(560, Math.max(260, want - (browse.value ? navPx() : 0))));
  }
  const navPx = () => navW.value || parseFloat(getComputedStyle(root.value).getPropertyValue("--nb-navw")) || 280;
  function sizeEnd(e) { if (!sizing) return; sizing = null; e.currentTarget.classList.remove("on"); localStorage.setItem(LISTW, String(listW.value)); }
  function sizeKey(e) {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
    if (!step) return;
    e.preventDefault();
    const now = listW.value || root.value.querySelector(".n-list").getBoundingClientRect().width - (browse.value ? navPx() : 0);
    listW.value = Math.round(Math.min(560, Math.max(260, now + step))); localStorage.setItem(LISTW, String(listW.value));
  }
  const sizeReset = () => { listW.value = 0; localStorage.removeItem(LISTW); };

  return { listW, navPx, navW, listStyle, navSizeStart, navSizeMove, navSizeEnd, navSizeKey, navSizeReset, fullName,
    sizeStart, sizeMove, sizeEnd, sizeKey, sizeReset };
}
