// Where you are, along the top: the path and the list's name, and what gives way when there isn't room.
import { computed, onUnmounted, ref, watch } from "vue";
import { below, openMenu } from "../../core/menu.js";
import { ago } from "../../lib/when.js";
import { accounts } from "../../core/accounts.js";
import { notebook } from "../../stores/notebook.js";
import { bookShown, KINDS, sizeText } from "../../lib/books.js";

export function useHeads({ screen, panes, folderList, noteList, noteActions, shutHere, boxName, pick }) {
  const { note, nowAt, desk, hereFold, hereOnly, hereW, hereTopIcon, hereNoEdit, hereEl, lheadW, view, lheadLevel,
    lheadEl, browse } = screen;
  const { glideSet } = panes;
  const { folderPath, pinnedBox, tagBox, everyBox, inFolder } = folderList;
  const { shut, titleOf, list, subList, q, sortBy, sortDir } = noteList;
  const { whereName } = noteActions;

  // a book's line in its bar: its kind and size ("EPUB · 240 KB")
  const bookLine = (n) => { const b = bookShown(n); return b?.kind ? (b.size ? `${KINDS[b.kind].badge} · ${sizeText(b.size)}` : KINDS[b.kind].badge) : ""; };
  const hereEdited = computed(() => (note.value && !shut(note.value) ? `Edited ${ago(note.value.at, nowAt.value).replace(/^Just/, "just")}` : ""));
  // (R, decision 12) where you are starts at the folder, not at the server: the server shows first only once a second
  // one is added. A note in no folder, or the top level, starts at All notes (a click goes to the top)
  const manyServers = computed(() => accounts.list.length > 1);
  const here = computed(() => {
    const head = (rest) => (manyServers.value ? [{ id: null, name: whereName.value, top: true }, ...rest] : rest.length ? rest : [{ id: null, name: "All notes", top: true, all: true }]);
    if (note.value && desk.value) return [...head(folderPath(note.value.folder)), { id: "note:" + note.value.id, name: titleOf(note.value), note: true }];
    if (note.value) return head(folderPath(note.value.folder));
    if (pinnedBox.value) return head([{ id: "pinned", name: "Pinned" }]);
    if (tagBox.value) return head(tagBox.value.split("/").map((p, i, a) => ({ id: "tag:" + a.slice(0, i + 1).join("/"), name: (i ? "" : "#") + p })));
    if (everyBox.value) return head([{ id: "every", name: "All notes" }]);
    return head(folderPath(inFolder.value));
  });
  // (D-6) a deep place shows its first and last two steps, with the ones between behind "…"
  // (R1-7) the steps that fit the room the bar gives them: middle steps fold into "…" before any is cut. After each
  // change the steps are measured; while one is cut, one more folds (all before the frame is drawn).
  // a box's text is cut (to a fraction of a pixel: scrollWidth rounds, and "All not…" showed with 0.4px over)
  function isCut(el) {
    if (!el) return false;
    const r = document.createRange(); r.selectNodeContents(el);
    const cs = getComputedStyle(el), box = el.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return r.getBoundingClientRect().width > box + 0.1; // (text drawn to 1/64 px: a hair over is not cut; 0.4px is)
  }
  let hereRo = null;
  // (R8 P-1) every step that fits shows. When they don't, the folders between the server and the note's own folder fold
  // into "…" one at a time (the outer ones first); then the server shows as its icon; the note's own folder and the note
  // always show (a long name ends in "…" before either goes)
  const hereKeep = computed(() => { const n = here.value.length; return here.value.at(-1)?.note ? n - 2 : n - 1; }); // the step that never folds
  const hereShown = computed(() => {
    const all = here.value, f = Math.min(hereFold.value, Math.max(0, hereKeep.value - 1));
    // (coordinator) the last step when nothing else fits: the note's own folder alone, whole, with the full path behind it
    if (hereOnly.value && all.length > 1) return [{ ...all[hereKeep.value], only: true }];
    if (!f) return all;
    return [all[0], { more: all.slice(1, 1 + f) }, ...all.slice(1 + f)];
  });
  watch([here, hereW], () => { hereFold.value = 0; hereTopIcon.value = false; hereNoEdit.value = false; hereOnly.value = false; });
  watch([hereShown, hereW, hereTopIcon, hereNoEdit], () => {
    const el = hereEl.value; if (!el) return;
    // cut: a step's name is shortened, or the path runs past its own room (under the search box)
    // (a name longer than a step's own most is cut whatever the room: only a step squeezed below that counts)
    const squeezed = (b) => { const m = parseFloat(getComputedStyle(b).maxWidth); return isCut(b.querySelector("bdi") ?? b) && !(m && b.getBoundingClientRect().width >= m - 0.5); };
    const cut = el.scrollWidth > el.clientWidth + 1 || [...el.querySelectorAll(".nb-here-b:not(.nb-here-more)")].some(squeezed);
    if (!cut) return;
    // (coordinator) "Edited …" goes first, before any step folds; then the middle steps; then the server's name; then the
    // note's own folder alone (never a step cut to a letter or two)
    if (desk.value && hereEdited.value && !hereNoEdit.value) hereNoEdit.value = true;
    else if (hereFold.value < hereKeep.value - 1) hereFold.value++;
    else if (!hereTopIcon.value && here.value.length > 1) hereTopIcon.value = true; // then the server shows as its icon only (its name stays in the tip)
    else if (!hereOnly.value && here.value.length > 1) hereOnly.value = true;
  }, { flush: "post" });
  watch(hereEl, (el) => {
    hereRo?.disconnect();
    if (!el) return;
    hereRo = new ResizeObserver(([e]) => { glideSet(hereW, Math.round(e.contentRect.width)); });
    hereRo.observe(desk.value && el.parentElement ? el.parentElement : el); // the bar's room, which "Edited" leaving doesn't change
  });
  onUnmounted(() => hereRo?.disconnect());
  // (R) the layout is this device's own (localStorage above); nothing from another device changes an open window
  // the list's own small header: how many, and in what order
  const countText = computed(() => { if (!notebook.loaded || (notebook.firstPull && !list.value.length)) return ""; if (shutHere.value) return "Locked"; const n = list.value.length, f = subList.value.length; return q.value.trim() ? `${n} found` : [f ? `${f} ${f === 1 ? "folder" : "folders"}` : "", `${n} ${n === 1 ? "note" : "notes"}`].filter(Boolean).join(" · "); });
  let lheadRo = null;
  watch([lheadW, () => boxName.value, () => !!q.value.trim(), () => countText.value, () => sortBy.value, () => sortDir.value, () => view.value], () => { lheadLevel.value = 0; });
  watch([lheadLevel, lheadW, () => boxName.value, () => countText.value, () => view.value], () => {
    const el = lheadEl.value; if (!el) return;
    // (a name cut with "…" is fine once the count is under it: only the header itself running over goes on to hide the count)
    // (review 4) and the name squeezed to a few letters or none counts too: the buttons give way before it does
    const nm = el.querySelector(".nb-lname"), nw = nm ? nm.getBoundingClientRect().width : 0,
      // (review) a squeezed name first gets the tightest row (as in 0.1.23: two lines, the count goes); only a name still
      // squeezed to a letter or two there folds the buttons into ⋮
      small = !!nm && ((lheadLevel.value === 2 && nw + 1 < Math.min(96, nm.scrollWidth)) || (lheadLevel.value === 3 && nw + 1 < Math.min(48, nm.scrollWidth))),
      // (review 5) the buttons folded and the folder's own name still down to a letter or two (Explorer's path): New note
      // goes into the ⋮ too, so the name keeps its first letters and its "…"
      cur = nm?.querySelector?.(".cur"), tiny = lheadLevel.value === 4 && !!cur && cur.clientWidth + 1 < Math.min(48, cur.scrollWidth);
    // (review) Explorer's path, cut or down to the open folder alone, goes on to the tightest row (which drops the count)
    // as in 0.1.25
    const alone = browse.value && lheadLevel.value === 2 && xFold.value >= 3;
    const over = el.scrollWidth > el.clientWidth + 1 || ((lheadLevel.value < 2 || (browse.value && lheadLevel.value < 3)) && isCut(nm)) || alone || small || tiny;
    if (over && lheadLevel.value < (lheadLevel.value === 4 ? (tiny ? 5 : 4) : 4)) lheadLevel.value++;
  }, { flush: "post" });
  watch(lheadEl, (el) => { lheadRo?.disconnect(); if (el) { lheadRo = new ResizeObserver(([e]) => { glideSet(lheadW, Math.round(e.contentRect.width)); }); lheadRo.observe(el); } });
  onUnmounted(() => lheadRo?.disconnect());
  // (R) Explorer: where you are, as a path to click (All notes › … › Parent › Folder); a long path folds its middle
  // into "…" with a menu. Alt+Left, Alt+Up, Backspace and the mouse's Back button go up one level, and a folder you
  // come back to is where you left it (its scroll is kept for this visit).
  const xFold = ref(0), xPathEl = ref(null);
  const xPath = computed(() => {
    const all = inFolder.value ? folderPath(inFolder.value) : [], root = { id: null, name: manyServers.value ? whereName.value : "All notes" };
    // short of room: first the middle folds into "…", then everything but the folder you're in (never cut to a letter or two)
    if (xFold.value >= 3) return { root: null, hidden: [], shown: all.slice(-1) }; // (the Up button beside it still goes up)
    if (xFold.value >= 2) return { root: null, hidden: [root, ...all.slice(0, -1)], shown: all.slice(-1) };
    if (xFold.value >= 1 || all.length > 3) return { root, hidden: all.slice(0, all.length - (xFold.value >= 1 ? 1 : 2)), shown: all.slice(xFold.value >= 1 ? -1 : -2) };
    return { root, hidden: [], shown: all };
  });
  watch([() => inFolder.value, lheadW, () => view.value], () => { xFold.value = 0; });
  watch(xFold, (n) => { if (n >= 3 && browse.value && lheadLevel.value === 2) lheadLevel.value = 3; }, { flush: "post" });
  watch([xFold, () => inFolder.value, lheadW], () => { const el = xPathEl.value; const cur = el?.querySelector('.cur'); if (el && (el.scrollWidth > el.clientWidth + 1 || (cur && cur.scrollWidth > cur.clientWidth + 1)) && xFold.value < 3) xFold.value++; }, { flush: "post" });
  const xPathMenu = (e) => openMenu(e, xPath.value.hidden.map((c) => ({ label: c.name, icon: c.id ? "folder" : "inbox", run: () => pick(c.id) })), below(e));

  return { bookLine, hereEdited, here, hereShown, countText, xPathEl, xPath, xPathMenu };
}
