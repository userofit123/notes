// (audit A-1, A-2, N-8) a dialog or sheet keeps the keyboard inside it while it's open (Tab and Shift+Tab go round its
// own controls, never to the page behind), and when it closes the focus goes back to what opened it, not to the page's
// start. v-trap on the dialog's box; v-trap="false" turns it off (a phone sheet that isn't a dialog). The newest open one
// holds the keyboard; the one under it takes over again when it closes.
const SEL = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const stack = [];
const shown = (x) => x.getClientRects().length && getComputedStyle(x).visibility !== "hidden" && !x.closest("[inert]");
function onKey(e) {
  if (e.key !== "Tab") return;
  const el = stack.at(-1); if (!el) return;
  const all = [...el.querySelectorAll(SEL)].filter(shown); if (!all.length) { e.preventDefault(); el.focus({ preventScroll: true }); return; }
  const now = document.activeElement, first = all[0], last = all.at(-1), inside = el.contains(now);
  if (e.shiftKey && (!inside || now === first || now === el)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (!inside || now === last)) { e.preventDefault(); first.focus(); }
}
export const vTrap = {
  mounted(el, b) {
    if (b.value === false) return;
    el._trap = { from: document.activeElement };
    if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
    if (!stack.length) document.addEventListener("keydown", onKey, true);
    stack.push(el);
    // what the dialog focuses itself (a field) stays; otherwise the dialog itself, so the next Tab starts inside it
    requestAnimationFrame(() => { if (el.isConnected && !el.contains(document.activeElement)) el.focus({ preventScroll: true }); });
  },
  unmounted(el) {
    const t = el._trap; if (!t) return;
    const i = stack.indexOf(el); if (i >= 0) stack.splice(i, 1);
    if (!stack.length) document.removeEventListener("keydown", onKey, true);
    const back = () => { const now = document.activeElement; if ((!now || now === document.body || !now.isConnected || el.contains(now)) && t.from?.isConnected && t.from !== document.body) t.from.focus({ preventScroll: true }); };
    back(); requestAnimationFrame(back);
  },
};
