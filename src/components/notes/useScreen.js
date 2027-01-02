// The screen: how wide it is and what it shows (a phone's one pane, a computer's panes), which note is open, and its elements.
import { computed, nextTick, ref } from "vue";
import { phone } from "../../core/device.js";
import { noteById, editNote } from "../../stores/notebook.js";

export function useScreen({ props, win }) {
  const blankId = ref(null); // the blank note Notes opened on (startBlank)

  const root = ref(null), width = ref(1200), searchEl = ref(null), titleEl = ref(null), editor = ref(null), area = ref(null), picker = ref(null);
  const nowAt = ref(Date.now());

  const stack = computed(() => phone.value || width.value < 720);
  // A computer: one top bar across the window (where you are, search, the view, Settings, New note, the window's
  // buttons), the folders down the side, then the notes and the open note. Under 1200px the folders slide over the
  // notes from the top bar's ☰ instead of taking room beside them; wider, ☰ shows or hides them (this device remembers).
  const desk = computed(() => !stack.value && !props.solo);
  // (R2) under 900px the folders slide over the notes; wider, each view's sidebar sits beside the note
  const float = computed(() => desk.value && width.value < 900);
  const overlay = computed(() => stack.value || float.value);
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";
  // The view, this device's own: the folders down the side ("panel"), or folders and notes as tiles, one folder at a time
  // ("browse", like a file browser), with the path to it along the top.
  const VIEW = "notes:view";
  const view = ref(["browse", "tree"].includes(localStorage.getItem(VIEW)) ? localStorage.getItem(VIEW) : "panel");
  const browse = computed(() => view.value === "browse");
  // A computer's sidebar can also be one column, a tree of folders with their notes in them ("tree"); then there is no
  // list of notes beside it, except while searching. (A phone, or a narrow window, shows the list as usual.)
  const tree = computed(() => view.value === "tree" && desk.value);
  // From the sidebar's switch. A computer: the panes change width into their new places (glide), the open note stays as
  // it is. A phone: the whole list cross-fades from one look to the other (M-7).
  const viewbarEl = ref(null);
  const note = computed(() => noteById(win.nitem));
  // On a phone the folders are a sidebar that slides over the notes (the button at the top left), not a page of their own.
  const drawer = ref(false);
  const lvl = computed(() => { const l = win.nlevel === 2 && !note.value ? 1 : win.nlevel; return browse.value || stack.value ? Math.max(1, l) : l; });
  const dir = ref("fwd");
  const navScroll = ref(null);
  const navEl = ref(null), sideBtn = ref(null), topSideBtn = ref(null);
  // Pull to refresh (phone, as in Calendar): a pull down from the top of the list draws it down after the finger, with the
  // refresh icon turning in the room above; let go far enough and the list springs back while the icon spins until the
  // notes are fetched again and a newer Notes has been looked for (and taken, when there is one).
  const listEl = ref(null), pullBody = ref(null);
  const besideRoom = computed(() => !stack.value && !props.solo && width.value >= 1100);
  const beside = computed(() => (besideRoom.value && win.split && win.split !== win.nitem && noteById(win.split) ? win.split : null));

  // ---- the open note ----
  // (R) View mode: a note shown as it reads, nothing to write in (no cursor, no formatting bar), links open on a click.
  // The button beside Pin, or Ctrl+E (as in Obsidian), switches it; it stays as it was when another note opens. For a
  // Markdown note, viewing is its preview.
  const VIEWING = "notes:viewing";
  const viewing = ref(localStorage.getItem(VIEWING) === "1");
  function setViewing(v) {
    const was = viewing.value; viewing.value = !!v; localStorage.setItem(VIEWING, viewing.value ? "1" : "0");
    // (audit E-11) back from View on a computer, the writing goes on where it was (it went nowhere: the focus was on the page)
    if (was && !viewing.value && desk.value) nextTick(() => { const a = document.activeElement; if (!a || a === document.body || !a.isConnected) (editor.value ? editor.value.focusKeep() : area.value?.focus({ preventScroll: true })); });
  }
  const preview = computed({ get: () => viewing.value, set: setViewing }); // a Markdown note shown as it will look
  const source = ref(false); // a rich note's Markdown, to read and copy
  const save = (patch) => editNote(note.value.id, patch);
  const readEl = ref(null), readW = ref(0);
  const plainWriting = () => !!(note.value?.type === "plain" && !preview.value && !source.value && area.value);
  const hereEl = ref(null), hereW = ref(0), hereFold = ref(0), hereTopIcon = ref(false), hereNoEdit = ref(false), hereOnly = ref(false);
  // the list's header: hide the sort's words when the name, the count and the full sort button don't fit together
  // (R2) What gives way in the list's header when it's short of room, one step at a time, measured before the frame is
  // drawn: first the sort's words, then the count (never shown cut off), and only then is the name cut.
  const lheadEl = ref(null), lheadLevel = ref(0), lheadW = ref(0);

  return { width, root, nowAt, still, viewbarEl, readEl, readW, hereEl, desk, hereW, lheadEl, lheadW, overlay,
    drawer, float, view, VIEW, note, tree, stack, lvl, browse, dir, listEl, navEl, sideBtn, topSideBtn, navScroll,
    blankId, titleEl, lheadLevel, searchEl, source, area, editor, viewing, setViewing, plainWriting, preview, picker,
    besideRoom, save, beside, hereFold, hereOnly, hereTopIcon, hereNoEdit, pullBody };
}
