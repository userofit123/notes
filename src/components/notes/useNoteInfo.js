// About the open note: its details beside it or in a window, and whether it's saved.
import { computed, ref, watch } from "vue";
import { phone } from "../../core/device.js";
import { useBack } from "../../core/back.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { nameOf } from "../../lib/notebook.js";
import { linksTo } from "../../lib/noteLinkFind.js";
import { toast, dismissToast } from "../../stores/notes.js";
import { thisDevice } from "../../core/accounts.js";
import { motionMs } from "../../core/motion.js";
import { notebook, noteById, wordless, waitsOn, bookWaits, isShut } from "../../stores/notebook.js";
import { noServer } from "../../core/server.js";

export function useNoteInfo({ screen, panes, folderList, noteList, noteActions, win, offlineOf }) {
  const { desk, overlay, still, note } = screen;
  const { PANE_MS, PANE_EASE } = panes;
  const { folderName, pathName } = folderList;
  const { titleOf } = noteList;
  const { whereName } = noteActions;

  const STATE = { saving: ["sync", "Saving…"], saved: ["check", "Saved"], here: ["sync", "Waiting for the server", "Your changes are kept on this device and go to the server when it answers"],
    file: ["sync", "Not on your server yet", "This book's file is only on this device so far. It goes to your server when it can"],
    password: ["lock", "Waiting for its password", "Your changes are kept on this device and go to the server once you type it"],
    answer: ["info", "Waiting for your answer", "The Notes password is gone from your server. Your changes are kept on this device until you choose what to do"],
    failed: ["info", "Not saved", "This device has no room or doesn't let Notes keep notes. Copy the text to keep it."] };
  // (R) Details. On a computer, the open note's details sit in a panel beside it (its menu, the ⓘ button or Ctrl+.); a
  // note's menu anywhere else (the sidebar, a list, a tile) opens them in a small window, for any note. A phone: a sheet.
  const DETS = "notes:details";
  const detailsPanel = ref(localStorage.getItem(DETS) === "1");
  const detailsPop = ref(null);
  function setDetailsPanel(on) { detsFrom = detsCol()?.getBoundingClientRect().left ?? null; detailsPanel.value = !!on; localStorage.setItem(DETS, on ? "1" : "0"); }
  function showDetails(n, inBar) { if (inBar && desk.value && !overlay.value && n.id === win.nitem) setDetailsPanel(!detailsPanel.value); else detailsPop.value = n.id; }
  const stateOf = (n) => (!n?.dirty ? (bookWaits(n) ? "file" : "saved") : notebook.state === "failed" ? "failed" : waitsOn(n) ?? (notebook.state === "here" ? "here" : "saving"));
  // (R, Round B) "Linked from": the notes whose words link to this one, most recently edited first
  const linkedFrom = (n) => linksTo(notebook.notes, n.id, isShut).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).map((x) => ({ id: x.id, name: nameOf(x), folder: folderName(x.folder) ?? "" }));
  const detailsOf = (n) => ({ note: n, server: whereName.value, device: thisDevice, folder: pathName(n.folder) ?? "", offline: !!offlineOf(n).value, state: stateOf(n), linked: linkedFrom(n) });
  // (R8) on a phone the sheet has a handle and a drag down closes it, like the menu sheets
  const detBox = ref(null);
  const detSwipe = useSheetSwipe(() => (phone.value ? detBox.value : null), () => { detailsPop.value = null; }, { handle: ".nb-dets-h" });
  const popNote = computed(() => (detailsPop.value ? noteById(detailsPop.value) : null));
  useBack(() => !!detailsPop.value, () => { detailsPop.value = null; });
  // the panel comes in from the right edge and goes back out to it; the note beside it only gets narrower or wider
  // the Details panel slides in from the window's right edge and back out (it keeps its width; the note gives it room)
  // (audit L-12) the Details panel slides in one piece; the note beside it changes width once (when the panel comes, and
  // when it has gone), not in every frame, so its words aren't laid out again and again while it moves
  const detsAway = (el) => `${(getComputedStyle(el).direction === "rtl" ? -1 : 1) * el.getBoundingClientRect().width}px`;
  // The note's page glides from where it was to its new place in the same move (its lines are laid out once)
  let detsFrom = null;
  const detsCol = () => document.querySelector(".nb > .n-read .nb-page");
  function glideCol() {
    const c = detsCol(), from = detsFrom; detsFrom = null; if (!c || from == null) return;
    const dx = from - c.getBoundingClientRect().left;
    if (Math.abs(dx) > 0.5) c.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: motionMs(PANE_MS), easing: PANE_EASE });
  }
  function detsIn(el, done) { if (still()) return done(); glideCol(); el.animate([{ transform: `translateX(${detsAway(el)})` }, { transform: "none" }], { duration: motionMs(PANE_MS), easing: PANE_EASE }).finished.then(done, done); }
  function detsOut(el, done) {
    if (still()) return done();
    // the panel leaves the layout at once (the note takes its room in this frame) and slides away over it
    const r = el.getBoundingClientRect(), away = detsAway(el);
    Object.assign(el.style, { position: "fixed", top: r.top + "px", left: r.left + "px", width: r.width + "px", height: r.height + "px", zIndex: 5, margin: 0,
      isolation: "isolate" });
    const r2 = el.getBoundingClientRect(); if (Math.abs(r2.left - r.left) > 0.5 || Math.abs(r2.top - r.top) > 0.5) Object.assign(el.style, { left: 2 * r.left - r2.left + "px", top: 2 * r.top - r2.top + "px" });
    // (review 8) it looks as it does at rest, as one piece: the piece of wallpaper (and texture) that lay under it, then its
    // own tint, go with it, so nothing of the note shows through and nothing turns flat while it leaves
    const under = (cls, bg) => { const d = document.createElement("div"); d.className = cls; d.setAttribute("aria-hidden", "true");
      Object.assign(d.style, { position: "absolute", left: -r.left - 1 + "px", top: -r.top + "px", width: innerWidth + "px", height: innerHeight + "px", zIndex: -1, pointerEvents: "none", ...bg }); return d; };
    el.prepend(under("nb-under", { background: "var(--wall)" }), under("lp-tex", {}), under("nb-under", { background: "var(--side-bg, transparent)", left: 0, top: 0, width: "100%", height: "100%" }));
    glideCol();
    el.animate([{ transform: "none" }, { transform: `translateX(${away})` }], { duration: motionMs(PANE_MS), easing: PANE_EASE, fill: "forwards" }).finished.then(done, done);
  }
  // (R3) The open note's own state: "Saved" once this note is on the server, whatever else is still waiting. (Before, the
  // whole notebook's state showed in every note, so one folder not yet sent made every note say it.)
  const noteDirty = computed(() => !!note.value?.dirty);
  const noteStateKey = computed(() => (notebook.state === "failed" && noteDirty.value ? "failed" : !noteDirty.value ? (bookWaits(note.value) ? "file" : "saved") : waitsOn(note.value) ?? (notebook.state === "here" ? "here" : "saving")));
  const state = computed(() => STATE[noteStateKey.value]);
  // (audit A-12) a screen reader hears when saving stops working ("Not saved", "Waiting for the server") and when it's
  // fine again ("Saved"); not every save as you type
  const saveSay = ref("");
  // (audit A-23) the window's title names the open note
  watch(() => (note.value ? titleOf(note.value) : ""), (t) => { document.title = t ? `${t} · Notes` : "Notes"; }, { immediate: true });
  watch(noteStateKey, (k, was) => { if (!["saved", "saving"].includes(k)) saveSay.value = STATE[k][1]; else if (k === "saved" && was !== "saving") saveSay.value = "Saved"; });
  // The server hasn't answered for a few seconds: one calm line says so (and that nothing is lost); it goes when it answers.
  const awayLong = ref(false);
  let awayT = /** @type {any} */ (0);
  watch(() => notebook.away, (t) => { clearTimeout(awayT); awayLong.value = false; if (t) awayT = setTimeout(() => (awayLong.value = !!notebook.away), Math.max(0, 5000 - (Date.now() - t))); }, { immediate: true });
  // (audit C-18a, CS-11) the server out of reach is said as a notice like the others: in the notices' corner (never over the
  // note's bar or the list's first row), with a close button; it goes by itself when the server is back. The default
  // nickname isn't a name: "your server"
  let awayToast = null;
  watch(() => awayLong.value && !noServer(), (on) => {
    if (on) awayToast = toast(`Can't reach ${/^this server$/i.test(whereName.value) ? "your server" : whereName.value}`, { message: "Your changes are kept here and go to the server when it's back.", level: "warn", life: 864e5, key: "away" });
    else if (awayToast) { dismissToast(awayToast); awayToast = null; }
  });
  // (M-25) a new note with nothing in it yet has nothing saved to speak of
  const blankNote = (n) => !n || wordless({ ...n, body: String(n.body ?? "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ") });
  const LINKSTATE = { reading: "Opening the file…", linked: "Linked to the file", saved: "Saved to the file", saving: "Saving to the file…", readonly: "Read only", changed: "Changed elsewhere", failed: "Not saved", away: "On another device" };

  return { setDetailsPanel, detailsPanel, showDetails, noteStateKey, detailsPop, detailsOf, detBox, detSwipe,
    popNote, detsIn, detsOut, state, saveSay, blankNote, LINKSTATE };
}
