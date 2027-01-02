// A new note: from a button, a template, today's, or the blank one Notes opens on; and what's typed before it's there.
import { nextTick, onMounted, onUnmounted, watch } from "vue";
import { below, openMenu } from "../../core/menu.js";
import { typing } from "../../lib/appKeys.js";
import { toast } from "../../stores/notes.js";
import { notebook, ensureNotebook, noteById, editNote, newNote, unwritten, dropEmpty, saveFolder, templateNotes, noteFromTemplate, todayName, mayAsk, maySoon } from "../../stores/notebook.js";
import { effective } from "../../lib/settings.js";
import { vault } from "../../core/vault.js";

export function useNewNote({ screen, swipe, folderList, noteList, sideTree, openTabs, pick, win, open, props, keepTab }) {
  const { tree, blankId, desk, root, titleEl, note, stack, lvl, area, editor, save } = screen;
  const { peekQuiet } = swipe;
  const { inFolder, everyBox, folders } = folderList;
  const { q, visible } = noteList;
  const { treeToggle } = sideTree;
  const { closeTab } = openTabs;

  // A new note. type: the kind asked for (null: the folder's or Settings' kind); a folder's default template, if it has one
  // (Folder settings › New notes start from), fills it in, unless a kind was asked for; template: start from this one.
  // (R) "the general new note buttons should always add the new note to the root": it goes in a folder only when that
  // folder's own button or menu asks (folder), never because a folder is being looked at. The list then shows where the
  // note is: its folder, or All notes. blank: the one Notes opens on, always empty (no template), in the preview tab.
  async function add(type = null, folder = null, template = null, { blank = false } = {}) {
    if (!blank) toStart = false;
    await ensureNotebook();
    if (!blank && !coming) keepEarly();
    q.value = "";
    if (folder && folder !== inFolder.value && !tree.value) await pick(folder);
    if (folder && tree.value) treeToggle(folder, true);
    if (!folder && !tree.value && !everyBox.value) win.nbox = { kind: "all" };
    const tid = template?.id ?? (type || blank ? "" : effective("template", { folder, folders: notebook.folders, account: notebook.settings }).value);
    const t = tid ? templateNotes().find((x) => x.id === tid) : null;
    const id = t ? noteFromTemplate(t, folder) : newNote({ type, folder });
    if (blank) blankId.value = id;
    open(id, { preview: blank });
    await nextTick();
    if (desk.value && !folder) root.value?.querySelector(".nb-tree .nb-tnote.on, .n-items .n-item.on, .nb-tile.on")?.scrollIntoView({ block: "nearest" });
    // (the blank note doesn't take the cursor from something already being typed in, or a dialog)
    const at = document.activeElement;
    if (blank && at && at !== document.body && (!early || typing({ target: at }) || inFront())) { putEarly(id); return id; }
    // a note from a template that fills in its own title: the cursor in its body; else in its (empty) title
    if (t && noteById(id)?.title) writeIn(id, "start"); else { titleEl.value?.focus({ preventScroll: true }); if (blank) window.notesKeyboardUp?.(); if (blank || coming) putEarly(id, true); }
    return id;
  }
  // (R) "The note app should always open on a blank note": opened with no note showing (on a phone: closed on the list),
  // Notes starts on a blank one in no folder, the cursor in it; a note that was open shows again. Nothing of the blank
  // note is kept or sent until something is written in it (stores/notebook.js: unwritten). It waits until the notes are
  // read (on a new device: the server's first answer) and Notes is unlocked, and stays away when something else came
  // first: a file, a share or the widget. Not in a window of its own (solo), nor in the screen checks that start on the list.
  let toStart = !props.solo && !/[?&]e2e\b/.test(location.search);
  let blankComing = false; // the blank note is being opened
  let coming = false; // a new note or today's note, asked for from outside, is being opened
  // what was typed before it was there (holdEarly); what was still held when Notes closed comes back at the next start
  const HELD = "notes:held";
  let early = "";
  let heldBefore = ""; // (what came back from the last time: it goes back there if Notes closes again before it's in a note)
  function heldBack() { if (props.solo) return; const was = localStorage.getItem(HELD); localStorage.removeItem(HELD); if (was && !mayAsk()) { early = was + early; heldBefore = was; } }
  if (toStart) heldBack();
  let openedOn = null; // the note that was open and shows again, until the person does something
  const canStart = () => notebook.loaded && !notebook.firstPull && !vault.appLocked;
  async function startBlank() {
    if (!toStart) return;
    toStart = false;
    if (note.value && (!stack.value || lvl.value === 2)) { openedOn = win.nitem; keepEarly(); return; }
    peekQuiet.value = true; // (a phone: there at once, not slid in over the list)
    blankComing = true;
    try { await add(null, null, null, { blank: true }); } finally { blankComing = false; }
    await nextTick(); peekQuiet.value = false;
  }
  watch(canStart, (ready) => { if (ready) startBlank(); }, { immediate: true, flush: "post" });
  // The note that was open turns out to be deleted on another device, once the server answers: a blank one in its place, as
  // long as the person did nothing yet (a click or a key: then what they see is theirs).
  watch(note, (n, was) => { if (was && was.id === openedOn && n?.id !== was.id) { openedOn = null; if (!n) { toStart = true; if (canStart()) startBlank(); } } }, { flush: "post" });
  const begun = (e) => { if (!/^(Shift|Control|Alt|Meta|AltGraph)$/.test(e.key ?? "")) openedOn = null; };
  onMounted(() => { for (const t of ["pointerdown", "keydown"]) addEventListener(t, begun, true); });
  onUnmounted(() => { for (const t of ["pointerdown", "keydown"]) removeEventListener(t, begun, true); });
  // (R) "quickly able to write when i open the app": what's typed while the blank note is still due is held, in order, and
  // put in it (its title; after Enter, its words). Not what goes to a text box, a dialog or the lock screen, not a shortcut
  // with Ctrl, and not a letter still being put together (Japanese, accents). Nothing is held while the Notes password is,
  // or may be, asked for (mayAsk): it could be the password. What was held by then is dropped. Until the notes are read it
  // isn't always known (maySoon): what's typed is held on the page only, and dropped if the key turns out not to be here.
  const inFront = () => !!document.querySelector(".menu-catch, .set-catch, .ask-catch, .nb-spanel-catch");
  const blankDue = () => blankComing || coming || (toStart && !vault.appLocked && !((!stack.value || win.nlevel === 2) && (notebook.loaded ? note.value : win.nitem)));
  const holds = (e) => blankDue() && !mayAsk() && !e.defaultPrevented && !typing(e) && !inFront() && !!root.value?.offsetParent;
  function holdEarly(e) {
    if (!holds(e) || e.isComposing || e.keyCode === 229) return;
    if ((e.ctrlKey || e.metaKey || e.altKey) && !e.getModifierState("AltGraph")) return;
    if (/^(Enter| )$/.test(e.key) && e.target.closest?.("button, a, [role=button]")) return;
    if (e.key === "Backspace" && early) early = [...early].slice(0, -1).join("");
    else if (e.key === "Enter") early += "\n";
    else if ([...e.key].length === 1) early += e.key;
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }
  function pasteEarly(e) {
    const text = e.clipboardData?.getData("text/plain");
    if (!text || !holds(e)) return;
    early += text.replace(/\r\n?/g, "\n");
    e.preventDefault(); e.stopImmediatePropagation();
  }
  function leaveEarly() { const sure = maySoon() ? heldBefore : early; if (sure.trim() && !props.solo && !mayAsk()) { try { localStorage.setItem(HELD, sure); early = ""; } catch { /* full */ } } }
  const backAgain = (e) => { if (e.persisted) { heldBack(); if (!blankDue()) keepEarly(); } };
  const EARLY = /** @type {[string, (e: any) => void][]} */ ([["keydown", holdEarly], ["paste", pasteEarly], ["pagehide", leaveEarly], ["pageshow", backAgain]]);
  for (const [t, f] of EARLY) addEventListener(t, f, true);
  onUnmounted(() => { for (const [t, f] of EARLY) removeEventListener(t, f, true); });
  watch([mayAsk, () => notebook.loaded], ([asks]) => { if (asks) early = ""; }, { flush: "sync" });
  // A title holds 200 letters: a longer first line goes on in the words, from its last space.
  function titleFits(line) {
    if (line.length <= 200) return [line];
    const gap = line.lastIndexOf(" ", 200), at = gap > 0 ? gap : /[\uD800-\uDBFF]/.test(line[199]) ? 199 : 200;
    return [line.slice(0, at), line.slice(gap > 0 ? at + 1 : at)];
  }
  function putEarly(id, go = false) {
    if (!early) return;
    if (!noteById(id)) { keepEarly(); return; } // (the blank note made way meanwhile)
    const [line, ...more] = early.split("\n"), [title, ...over] = titleFits(line), rest = [...over, ...more], words = rest.join("\n"); early = "";
    if (title) { editNote(id, { title }); keepTab(id); }
    const t = titleEl.value;
    if (go && t) { t.value = title; t.setSelectionRange(title.length, title.length); }
    if (go && rest.length) toBody(words); else if (words.trim()) { editNote(id, { body: asBody(noteById(id), words) }); keepTab(id); }
  }
  // something else opens instead of the blank note: what was typed for it is a note of its own, never lost
  // (nothing but spaces and Enter is no note)
  async function keepEarly() { if (!early) return; await ensureNotebook(); if (early.trim()) putEarly(newNote({})); early = ""; }
  async function comes(open) { coming = true; try { await open(); } finally { coming = false; keepEarly(); } }
  // the desktop app, kept running: closing its window only hides it, so opening it again starts the same way
  window.notesApp?.on?.("win-hidden", () => { if (props.solo) return; toStart = true; if (canStart()) startBlank(); });
  // something from outside Notes opens: the untouched blank note makes way
  function dropBlank(keep = true) {
    toStart = false; if (keep) keepEarly();
    const id = blankId.value;
    if (!id || win.nitem !== id || !unwritten(noteById(id))) return;
    if (!stack.value) return closeTab(id, { now: true });
    win.nlevel = 1; win.nitem = null; dropEmpty(id);
  }
  // (review RA-1) put the cursor in a note that was just opened to write in, once its editor is there (it's made a frame or
  // two after the note opens), so what's typed lands in the note and never reaches the app's single-key shortcuts
  function writeIn(id, where = "end") {
    let tries = 0;
    const go = () => {
      if (win.nitem !== id || tries++ > 90) return;
      const n = noteById(id);
      if (n?.type === "plain") { const a = area.value; if (a) { a.focus({ preventScroll: where !== "end" }); const at = where === "end" ? a.value.length : 0; a.setSelectionRange(at, at); return; } }
      else if (editor.value?.focus?.(where)) return;
      requestAnimationFrame(go);
    };
    requestAnimationFrame(go);
  }
  // (R) Today's note: the note named for today (2026-12-27) in a top folder named Daily (made when needed), from the
  // Daily folder's template if it has one. Opened if it's there already.
  async function openToday() {
    await ensureNotebook();
    const name = todayName();
    let daily = folders.value.find((f) => !f.gone && !f.parent && f.name.trim().toLowerCase() === "daily")?.id;
    const have = daily && visible.value.find((n) => n.folder === daily && (n.title ?? "").trim() === name);
    if (have) { if (tree.value) treeToggle(daily, true); else if (inFolder.value !== daily) await pick(daily); open(have.id); await nextTick(); return writeIn(have.id, "end"); }
    daily ??= saveFolder("Daily");
    const tid = effective("template", { folder: daily, folders: notebook.folders, account: notebook.settings }).value;
    const t = tid ? templateNotes().find((x) => x.id === tid) : null;
    if (tree.value) treeToggle(daily, true); else await pick(daily);
    const id = t ? noteFromTemplate(t, daily) : newNote({ folder: daily });
    editNote(id, { title: name, ...(t ? {} : { body: "" }) });
    open(id);
    await nextTick();
    writeIn(id, "end");
  }
  // a list of the templates to start a new note from (a menu by the button, or in the middle of the top for Ctrl+P)
  const templateItems = (folder = null) => {
    const ts = templateNotes();
    if (!ts.length) return [{ label: "No templates yet: save a note as one from its menu", icon: "info", run: () => toast("No templates yet", { level: "tip", message: "Choose Save as a template in a note's menu, or put notes in a folder named Templates.", key: "tpl" }) }];
    return ts.map((t) => ({ label: t.title || "Untitled", icon: "template", run: () => add(t.type, folder, t) }));
  };
  function fromTemplate(e) {
    const fake = { preventDefault() {}, stopPropagation() {}, clientX: innerWidth / 2, clientY: 72, type: "click", detail: 1 };
    openMenu(e ?? fake, templateItems(), e ? below(e) : {});
  }
  // Enter in the title before the editor was there: the cursor goes to a text box of its own, out of sight, and what's typed
  // there goes in the note's words. (A box, as letters a phone's keyboard or Japanese puts together can't be turned away
  // from the title; and a phone's keyboard stays open.)
  // toWords: { id, box, rest: the words the note had, put: the text that's in the note already, still: letters are being
  // put together (settleWords) }; readyEd: the editor that said it's ready
  let toWords = null, readyEd = null;
  // The title wraps over several lines but is one line of text: Enter goes on to the note, pasted line breaks become spaces.
  function titleKey(e) {
    if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") { e.preventDefault(); toBody(); }
  }
  function onTitle({ target: t }) {
    if (t.value.includes("\n")) { const at = t.selectionEnd; t.value = t.value.replace(/\n/g, " "); t.setSelectionRange(at, at); }
    save({ title: t.value });
  }
  function toBody(text = "") {
    leaveWords();
    const box = document.createElement("textarea"), w = { id: win.nitem, box, rest: note.value?.body ?? "", put: "", still: 0 };
    box.value = text; toWords = w;
    intoWords();
    if (toWords !== w || !titleEl.value) return;
    box.dir = "auto"; box.setAttribute("aria-label", "Note"); box.tabIndex = -1;
    box.style.cssText = "position:absolute;width:1px;height:1px;padding:0;border:0;opacity:0;resize:none;overflow:hidden;font-size:16px";
    box.addEventListener("input", (e) => { if (!box.value.startsWith(w.put)) putWords(w); if (e.isComposing) settleWords(w); });
    box.addEventListener("compositionstart", () => settleWords(w));
    box.addEventListener("compositionend", () => { clearTimeout(w.still); w.still = 0; queueMicrotask(intoWords); });
    // (the cursor goes elsewhere in Notes: what's typed there isn't for the words any more)
    box.addEventListener("blur", () => { if (toWords === w && document.hasFocus()) leaveWords(); });
    titleEl.value.after(box);
    box.focus({ preventScroll: true }); box.setSelectionRange(text.length, text.length);
  }
  // Letters still being put together when the editor is there are waited for, until the typing pauses.
  function settleWords(w) { clearTimeout(w.still); w.still = setTimeout(() => { w.still = 0; intoWords(); }, 700); }
  function intoWords() {
    const ed = editor.value, md = area.value, w = toWords;
    if (!w || w.id !== win.nitem || (ed ? ed !== readyEd : !md)) return;
    if (w.still) return;
    toWords = null;
    const more = w.box.value.slice(w.put.length);
    // (the editor takes the cursor before the box goes, so a phone's keyboard stays open)
    if (ed) { ed.focus(w.put ? "end" : "start"); if (more) ed.write(more); }
    else { md.focus(); if (w.put) md.setSelectionRange(md.value.length); if (more) md.replace(md.selectionStart, md.selectionEnd, more); }
    w.box.remove();
  }
  watch(area, (a) => { if (a) intoWords(); }, { flush: "post" });
  // what's held goes in the note as it is when the page closes or another note opens first, and, in a note without words,
  // whenever the notes are saved or judged empty
  const asBody = (n, text) => (n.type === "plain" ? text : text.split("\n").map((l) => `<p>${l.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c])}</p>`).join(""));
  function putWords(w) {
    const n = noteById(w.id); if (!n) return;
    w.put = w.box.value;
    editNote(n.id, { body: (w.put ? asBody(n, w.put) : "") + (w.rest && n.type === "plain" ? "\n" : "") + w.rest });
  }
  const handWords = () => { const w = toWords; if (w && !w.rest && w.box.value.trim() && w.box.value !== w.put) putWords(w); };
  const leaveWords = () => { const w = toWords; if (!w) return; toWords = null; clearTimeout(w.still); if (w.box.value.trim() && w.box.value !== w.put) putWords(w); w.box.remove(); };
  addEventListener("notes:hand-in", handWords); 
  addEventListener("pagehide", leaveWords, true);
  onUnmounted(() => { removeEventListener("notes:hand-in", handWords); removeEventListener("pagehide", leaveWords, true); });
  watch(() => win.nitem, leaveWords, { flush: "sync" });
  function onReady() { readyEd = editor.value; intoWords(); }

  return { add, templateItems, openToday, dropBlank, comes, fromTemplate, titleKey, onTitle, onReady };
}
