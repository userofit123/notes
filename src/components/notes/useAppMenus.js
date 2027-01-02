// The app's own menus: the list's, the theme's, and the right-click and long press on everything without one of its own.
import { computed, onMounted, onUnmounted } from "vue";
import { phone } from "../../core/device.js";
import { MOD } from "../../core/platform.js";
import { below, openMenu, groups, menu, justOpened } from "../../core/menu.js";
import { haptic } from "../../core/haptic.js";
import { toast } from "../../stores/notes.js";
import { ownChecker } from "../../core/spell.js";
import { DIRS } from "../../lib/settings.js";
import { theme } from "../../core/theme.js";

export function useAppMenus({ screen, panes, folderList, noteList, rename, search, newNotes, pages, folderActions,
  mdHelp, outline, noteMenus, commands, pick, newItems, openFiles, emit }) {
  const { desk, browse, searchEl, view, overlay, editor, viewing, note, source, setViewing, preview, picker, root } = screen;
  const { switchView, switchDesk, sideHidden, toggleSide } = panes;
  const { inFolder, folderOf, canHold } = folderList;
  const { folderRows, sortLabel, sortBy, setOrder, dirWords, sortDir, orderItems, shut } = noteList;
  const { startRename } = rename;
  const { openDq, searching, toggleSearch } = search;
  const { openToday } = newNotes;
  const { bringItem, trashOpen, showFiles } = pages;
  const { newFolder, editing, removeFolder } = folderActions;
  const { mdSpellItemsAt } = mdHelp;
  const { heads, outlineRoom, showOutline, setOutline, outlineOn } = outline;
  const { noteItems } = noteMenus;
  const { palette } = commands;

  // (audit C-16d, CS-12) the same four choices, in the same words and order, as Settings › Appearance › Mode
  // (R) the sidebar foot's theme menu: this device's light or dark look (Settings > Appearance has the same choice)
  const THEME_MODES = [["auto", "Auto", "auto"], ["light", "Light", "sun"], ["dark", "Dark", "moon"], ["schedule", "By the clock", "clock"]];
  const themeIcon = computed(() => (THEME_MODES.find(([v]) => v === theme.mode)?.[2] ?? "clock"));
  const themeMenu = (e) => openMenu(e, [
    ...THEME_MODES.map(([v, label, icon]) => ({ label, icon: theme.mode === v ? "check" : icon, run: () => (theme.mode = v) })),
  ], below(e));
  // the folders as a menu, where there's no room for their own pane (subfolders under theirs)
  const pickMenu = (e) => openMenu(e, [
    { label: "All notes", icon: inFolder.value ? "inbox" : "check", run: () => pick(null) },
    ...folderRows(false).map(({ f, lvl }) => ({ label: "   ".repeat(lvl) + f.name, icon: inFolder.value === f.id ? "check" : "folder", run: () => pick(f.id) })),
    "-",
    { label: "New folder…", icon: "folderplus", run: () => newFolder(null) },
    ...(inFolder.value ? [{ label: "This folder's settings…", icon: "settings", run: () => (editing.value = inFolder.value) },
      { label: "Rename folder", icon: "edit", hint: desk.value ? "F2" : undefined, run: () => startRename("f", inFolder.value) },
      { label: folderOf(inFolder.value)?.link ? "Unlink folder…" : "Delete folder…", icon: folderOf(inFolder.value)?.link ? "unlink" : "trash", danger: true, run: () => removeFolder(folderOf(inFolder.value)) }] : []),
  ].filter(Boolean), below(e));
  // The list's ⋮: how it looks and in what order, and the open folder's own things
  const listMenu = (e) => openMenu(e, [
    { label: "View", seg: [{ label: "List", on: !browse.value, run: () => switchView("panel") }, { label: "Tiles", on: browse.value, run: () => switchView("browse") }] },
    { label: "Sort by", seg: Object.entries(sortLabel).map(([k, l]) => ({ label: l, on: sortBy.value === k, run: () => setOrder("sort", k) })) },
    { label: "Order", seg: DIRS.map((d) => ({ label: dirWords.value[d], on: sortDir.value === d, run: () => setOrder("dir", d) })) },
    "-",
    { label: inFolder.value && canHold(inFolder.value) ? "New folder here…" : "New folder…", icon: "folderplus", run: () => newFolder(inFolder.value && canHold(inFolder.value) ? inFolder.value : null) },
    ...newItems(inFolder.value, inFolder.value ? " here" : ""),
    { label: "Import files or books…", icon: "import", run: () => openFiles(inFolder.value) },
    ...(inFolder.value ? [bringItem(inFolder.value), "-", { label: "Folder settings…", icon: "sliders", run: () => (editing.value = inFolder.value) },
    ] : []),
    "-",
    { label: "Settings", icon: "settings", run: () => emit("settings") },
  ], { at: e.currentTarget?.getBoundingClientRect?.() });
  const sortMenu = (e) => openMenu(e, orderItems(), below(e));
  // Ctrl+K (or /) finds, Ctrl+\ shows or hides the folders: anywhere in the window, unless a dialog or menu is in front
  // ---- (R) Right-click everywhere: the menu of what's under the pointer, or of the nearest thing around it that has one,
  // up to the app's own. A row, a tile, a folder, a tab opens its own (their @contextmenu); everything else comes here.
  // In the note, its menu, with a text part first where you can type: on the computer app the spelling suggestions,
  // then Cut, Copy, Paste, Select all and, for a selection, Format. The browser's own menu never shows (in a browser,
  // Shift with the right-click still opens it, for its spelling suggestions). A phone: a long press on an empty place
  // opens the same menus; a long press on text keeps the phone's own selection. The keyboard: Shift+F10 or the Menu key.
  // (a folder's own list names the folder for a new note there; anywhere else a new note goes in no folder)
  const appItems = (el) => {
    const here = inFolder.value && folderOf(inFolder.value), inList = el?.closest?.(".n-list") && here ? inFolder.value : null;
    return groups(
      [null, [(!inFolder.value || canHold(inFolder.value)) && { label: here ? `New folder in “${here.name}”` : "New folder…", icon: "folderplus", run: () => newFolder(inFolder.value && canHold(inFolder.value) ? inFolder.value : null) },
        ...newItems(inList, inList ? ` in “${here.name}”` : ""),
        inList && bringItem(inList),
        { label: "Today's note", icon: "calendar", hint: desk.value ? `${MOD}+Shift+D` : undefined, run: () => openToday() }]],
      [null, [{ label: "Search notes, folders and tags", icon: "search", hint: desk.value ? `${MOD}+K` : undefined, run: () => (desk.value ? openDq() : (searching.value ? searchEl.value?.focus() : toggleSearch())) },
        desk.value && { label: "All actions…", icon: "command", hint: `${MOD}+P`, run: () => (palette.value = "commands") }]],
      [null, desk.value && [{ label: "View", icon: "panels", items: [["tree", "Tree"], ["panel", "Panels"], ["browse", "Explorer"]].map(([v, l]) => ({ label: l, icon: view.value === v ? "check" : "blank", run: () => switchDesk(v) })) },
        !overlay.value && { label: sideHidden.value ? "Show the sidebar" : "Hide the sidebar", icon: "sidebar", hint: `${MOD}+\\`, run: () => toggleSide() }]],
      [null, [{ label: "Recently deleted", icon: "trash", run: () => (trashOpen.value = true) },
        { label: "Files", icon: "linkfile", run: () => showFiles() },
        { label: "Settings", icon: "settings", hint: desk.value ? `${MOD}+,` : undefined, run: () => emit("settings") }]],
    ).filter(Boolean);
  };
  const fieldOf = (el) => el?.closest?.("textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]), [contenteditable=true]");
  // what was selected where the menu was opened, to act on once a row is chosen (the menu takes the focus a moment)
  function textPart(el, spell, own = []) {
    const field = fieldOf(el), inEditor = !!field?.closest?.(".nb-body"), ed = inEditor ? editor.value : null;
    const isText = field && !field.readOnly && field.getAttribute?.("contenteditable") !== "false" && !(inEditor && (viewing.value || note.value?.readonly));
    const sel = field && "selectionStart" in field ? [field.selectionStart, field.selectionEnd] : null;
    const back = () => { if (ed) ed.focusKeep(); else if (field) { field.focus({ preventScroll: true }); if (sel) field.setSelectionRange(...sel); } };
    const picked = field && sel ? sel[1] > sel[0] : !!getSelection()?.toString();
    const app = window.notesApp?.edit;
    const act = (a) => () => { back(); if (app) app(a); else document.execCommand(a); };
    const out = [];
    // (R) Notes' own checker (a browser or a phone): the word under the pointer, if it has the red line
    if (own.length) out.push(...own, "-");
    if (spell?.misspelledWord) {
      for (const w of (spell.dictionarySuggestions ?? []).slice(0, 5)) out.push({ label: w, icon: "check", run: () => { back(); app("replace", w); } });
      if (!spell.dictionarySuggestions?.length) out.push({ note: "No suggestions" });
      out.push({ label: "Add to dictionary", icon: "plus", run: () => app("addWord", spell.misspelledWord) }, "-");
    }
    if (isText) {
      if (picked) out.push({ label: "Cut", icon: "cut", hint: `${MOD}+X`, run: act("cut") }, { label: "Copy", icon: "copy", hint: `${MOD}+C`, run: act("copy") });
      out.push({ label: "Paste", icon: "paste", hint: `${MOD}+V`, run: async () => { back(); if (app) app("paste"); else if (ed) { if (!(await ed.pasteHere())) toast("Press " + MOD + "+V to paste", { level: "tip", message: "This browser lets only the keyboard paste here.", key: "paste" }); } else { try { const t = await navigator.clipboard.readText(); field.setRangeText(t, field.selectionStart, field.selectionEnd, "end"); field.dispatchEvent(new Event("input", { bubbles: true })); } catch { toast("Press " + MOD + "+V to paste", { message: "This browser lets only the keyboard paste here.", key: "paste" }); } } } },
        { label: "Select all", icon: "selectall", hint: `${MOD}+A`, run: () => { back(); if (ed) ed.selectAll(); else field.select(); } });
      if (ed && picked) out.push(...ed.textItems());
    } else if (picked) out.push({ label: "Copy", icon: "copy", hint: `${MOD}+C`, run: act("copy") });
    if (!app && isText && desk.value && field.closest(".n-read") && !ownChecker()) out.push({ note: "Spelling: Shift + right-click" });
    return out;
  }
  // the nearest place under the pointer that has a menu, and its rows
  function zoneItems(el) {
    const inNote = el.closest?.(".n-read");
    if (inNote && note.value) {
      const n = note.value, top = [
        !source.value && !shut(n) && { label: viewing.value ? "Edit" : "View", icon: viewing.value ? "edit" : "eye", hint: desk.value ? `${MOD}+E` : undefined, run: () => setViewing(!viewing.value) },
        heads.value.length && !shut(n) && desk.value && outlineRoom.value && { label: showOutline.value ? "Hide the outline" : "Show the outline", icon: "toc", hint: `${MOD}+Shift+O`, run: () => setOutline(!outlineOn.value) },
        !shut(n) && n.type === "plain" && !preview.value && !n.link && { label: "Add a picture", icon: "image", run: () => picker.value?.click() },
      ].filter(Boolean);
      // short enough to open by the pointer: the note's everyday actions, the rest under "More for this note"
      const all = noteItems(n, true), pick = (l) => all.find((x) => x?.label === l);
      const rest = all.filter((x) => x && x !== "-" && !x.head && !x.kill && !["Details", "Copy note", "Find in note", "Move to", "Pin to the top", "Unpin"].includes(x.label));
      return groups(
        [null, top],
        [null, [pick("Find in note"), pick("Details"), pick("Copy note"), pick("Pin to the top") ?? pick("Unpin"), pick("Move to"), rest.length && { label: "More for this note", icon: "more", items: rest }]],
        [null, [all.find((x) => x?.kill)]],
      );
    }
    return appItems(el);
  }
  function openAt(e, el, spell, own) {
    const t = textPart(el, spell, own), z = zoneItems(el);
    const items = t.length ? [...t, "-", ...z] : z;
    openMenu({ type: "contextmenu", clientX: e.clientX, clientY: e.clientY, kb: e.kb, at: e.at, preventDefault() {}, stopPropagation() {} }, items);
  }
  // (R) "when i touch a word and hold, it enters select mode, but it also opens the note's context menu": a long press
  // on text (a note being written or read, a book's words) is the phone's own selection, and nothing else. A long press
  // on an empty place still opens the menu, and so does a right-click with a mouse.
  let lastPointer = { type: "", at: 0 };
  const notePointer = (e) => { lastPointer = { type: e.pointerType, at: e.timeStamp }; };
  const byTouch = (e) => e.pointerType === "touch" || e.pointerType === "pen" || (!e.pointerType && (lastPointer.type === "touch" || lastPointer.type === "pen") && e.timeStamp - lastPointer.at < 2000);
  function onText(e) {
    if (fieldOf(e.target)) return true;
    if (!e.target.closest?.(".n-read")) return false;
    const r = document.caretRangeFromPoint?.(e.clientX, e.clientY), n = r?.startContainer;
    if (!n || n.nodeType !== 3 || !n.textContent.trim()) return false;
    const all = document.createRange(); all.selectNodeContents(n);
    return [...all.getClientRects()].some((b) => e.clientX >= b.left - 4 && e.clientX <= b.right + 4 && e.clientY >= b.top - 4 && e.clientY <= b.bottom + 4);
  }
  function anyMenu(e) {
    if (e.defaultPrevented || !root.value?.contains(e.target) || e.target.closest?.(".menu-catch, .set-catch, .ask-catch")) return;
    if (byTouch(e) && onText(e)) return; // the phone selects the word, and shows its own Copy and Paste
    if (e.shiftKey && !window.notesApp && fieldOf(e.target)) return; // a browser's own menu, for its spelling suggestions
    // (R) the desktop app too checks spelling with Notes' own dictionaries now (the computer's checker fetched its own
    // from Google), so its suggestions come from here, in a rich note and in a Markdown note alike
    e.preventDefault();
    const own = !ownChecker() ? null : e.target.closest?.(".nb-body") && editor.value?.spellItemsAt ? editor.value.spellItemsAt(e.clientX, e.clientY)
      : e.target.closest?.(".nb-plain") ? mdSpellItemsAt(e.clientX, e.clientY) : null;
    if (own) {
      const at = { clientX: e.clientX, clientY: e.clientY, kb: e.kb, at: e.at }, t = e.target;
      own.then((items) => openAt(at, t, null, items), () => openAt(at, t));
      return;
    }
    openAt(e, e.target);
  }
  // (the desktop app still tells the page about its right-click, so it shows no menu of its own; the spelling part now comes
  // from Notes' own checker, above)
  function onSpell() {}
  // Shift+F10 and the Menu key: the focused thing's menu, by it (or by the cursor in text)
  function menuKey(e) {
    if (!((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") || !root.value?.contains(document.activeElement)) return;
    e.preventDefault();
    const el = document.activeElement; let r = el.getBoundingClientRect();
    const s = getSelection(); if (fieldOf(el) && s.rangeCount) { const c = s.getRangeAt(0).getClientRects()[0]; if (c) r = c; }
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: Math.round(r.left + 8), clientY: Math.round(r.bottom) });
    ev.kb = true; ev.at = { left: r.left, right: r.left + 8, width: 0, top: r.top, bottom: r.bottom, height: r.height };
    el.dispatchEvent(ev);
  }
  // a phone: a long press on an empty place (not on text, not on a row or tile, which have their own)
  let holdT = /** @type {any} */ (0), holdAt = null;
  function holdStart(e) {
    clearTimeout(holdT); holdAt = null;
    if (!phone.value || e.touches.length !== 1) return;
    const t = e.target; if (fieldOf(t) || t.closest?.(".nb-body, .n-read, .nb-plain, .menu-catch, .set-catch, .ask-catch, a, input, textarea, select")) return;
    const p = e.touches[0]; holdAt = [p.clientX, p.clientY];
    holdT = setTimeout(() => { if (menu.open || justOpened()) return; holdAt = null; haptic(); openAt({ clientX: p.clientX, clientY: p.clientY }, t); }, 560);
  }
  const holdMove = (e) => { if (holdAt && Math.hypot(e.touches[0].clientX - holdAt[0], e.touches[0].clientY - holdAt[1]) > 10) clearTimeout(holdT); };
  const holdEnd = () => clearTimeout(holdT);
  onMounted(() => {
    addEventListener("contextmenu", anyMenu); addEventListener("keydown", menuKey, true); addEventListener("pointerdown", notePointer, true);
    addEventListener("touchstart", holdStart, { passive: true }); addEventListener("touchmove", holdMove, { passive: true }); addEventListener("touchend", holdEnd); addEventListener("touchcancel", holdEnd);
    window.notesApp?.ctxOn?.(onSpell);
  });
  onUnmounted(() => {
    removeEventListener("contextmenu", anyMenu); removeEventListener("keydown", menuKey, true); removeEventListener("pointerdown", notePointer, true);
    removeEventListener("touchstart", holdStart); removeEventListener("touchmove", holdMove); removeEventListener("touchend", holdEnd); removeEventListener("touchcancel", holdEnd);
  });

  return { themeIcon, themeMenu, pickMenu, listMenu, sortMenu };
}
