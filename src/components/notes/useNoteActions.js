// What can be done with a note: copied, shared, made another kind, moved, unlinked, deleted.
import { computed, ref, watch } from "vue";
import { ask } from "../../core/ask.js";
import { haptic } from "../../core/haptic.js";
import { losesWords, nameOf } from "../../lib/notebook.js";
import { toast } from "../../stores/notes.js";
import { activeAccount, thisDevice } from "../../core/accounts.js";
import { unlinkNote, unlinkFolder, noteById, editNote, wordless, deleteNote, undelete, forUndo, saveFolder, addNote, lockOf, lockToOpen } from "../../stores/notebook.js";
import { noServer } from "../../core/server.js";
import { serverName } from "../../core/prefs.js";
import { descendants } from "../../lib/folders.js";
import { openLock, quoted, needKey } from "../../core/locks.js";

export function useNoteActions({ screen, folderList, noteList, openTabs, openNow, win, pick, open }) {
  const { source, note, desk } = screen;
  const { folderName, folderLock, folderOf, folders, inFolder } = folderList;
  const { shut, titleOf, all, list } = noteList;
  const { closeTab } = openTabs;

  // (N-60, N-61) Notes under a password of their own go somewhere else, or something goes where there is one: the passwords
  // are asked for first, so the notes can be locked the new way. false: one wasn't given, and nothing moves.
  // (fs: the folders that move; out: they stay or go, and only what's in them moves)
  async function openToMove(ns, to = null, fs = [], out = false) {
    const live = ns.filter(Boolean), what = out ? "the notes" : fs.length ? quoted(folderName(fs[0])) : live.length > 1 ? `these ${live.length} notes` : live.length && !shut(live[0]) ? quoted(titleOf(live[0])) : "the locked note";
    for (const id of [...fs, ...(to ? [to] : [])]) { const l = folderLock(id); if (l.value === "own" && !(await openLock(l, quoted(folderName(l.owner) ?? folderName(id)), id === to ? `Type its password to move ${what} there.` : out ? "Type its password to move its notes." : l.owner === fs[0] ? "Type its password to move it." : `Type its password to move ${what}.`))) return false; }
    for (const n of live) {
      if (n.sealed && n.enc === 1 && !(await needKey("Type your Notes password to move it."))) return false;
      for (let k = 0; k < 3 && n.sealed && n.enc === 2; k++) if (!(await openLock(lockToOpen(n), lockOf(n).owner === n.id || !folderName(n.folder) ? "a note" : quoted(folderName(n.folder)), live.length > 1 ? "Type its password to move the notes." : "Type its password to move it."))) return false;
    }
    return true;
  }
  // Where this list's notes are kept, named at the top of the phone's sidebar
  const whereName = computed(() => (noServer() ? thisDevice : serverName(activeAccount()?.name)));
  // a rich note's HTML, as Markdown (only when it's asked for: the converter comes with the editor)
  const asMarkdown = async (n) => (n.type === "rich" ? (await import("../../lib/noteFormat.js")).htmlToMarkdown(n.body) : n.body);
  const sourceText = ref("");
  watch(() => [source.value, note.value?.body], async ([on]) => { if (on && note.value) sourceText.value = await asMarkdown(note.value); });
  // (R) Copy note: the title and the whole note, as formatted text (it pastes into a document with its formatting) and as
  // plain Markdown (title, a blank line, the note; checklists as - [ ] and - [x]). The button shows a tick for a moment.
  const copiedId = ref(null);
  let copiedTimer = /** @type {any} */ (0);
  async function shareNote(n) {
    const md = await asMarkdown(n), title = titleOf(n);
    try { await navigator.share({ title: title || "Note", text: (n.title ? `${title}\n\n` : "") + md }); } catch { /* closed, or not allowed here */ }
  }
  // (R, decision 18) Duplicate: a new note with the same words, pictures and kind, "(copy)" after its name, in the same
  // folder (a linked folder's files are the disk's own, so its copy goes to no folder), opened in a tab of its own
  function duplicateNote(n) {
    if (!n || n.sealed || shut(n) || n.type === "book") return;
    const inLinked = n.folder && (folderOf(n.folder)?.link || n.link);
    const folder = n.folder && !inLinked && folderOf(n.folder) ? n.folder : null;
    const name = (n.title ?? "").trim();
    const id = addNote({ title: name ? `${name} (copy)`.slice(0, 200) : "", body: n.body ?? "", type: n.type === "rich" ? "rich" : "plain", folder, set: n.link ? {} : { ...(n.set ?? {}) } });
    openNow(id, { tab: true });
    toast(`Made a copy of “${titleOf(n)}”`, { key: "dup", message: folder ? `It's in ${folderName(folder)}.` : n.folder ? "It's in no folder: the linked folder holds only its own files." : undefined });
    return id;
  }
  async function copyNote(n) {
    if (!n || n.sealed || shut(n)) return;
    const fmt = await import("../../lib/noteFormat.js");
    const md = await asMarkdown(n), title = titleOf(n);
    const text = (n.title ? `${title}\n\n` : "") + md;
    const esc = (t) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
    const html = (n.title ? `<h1>${esc(title)}</h1>` : "") + (n.type === "rich" && fmt.isHtml(n.body) ? n.body : fmt.markdownToHtml(md));
    let ok = false;
    try { if (window.ClipboardItem && navigator.clipboard?.write) { await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]); ok = true; } } catch {}
    if (!ok) try { await navigator.clipboard.writeText(text); ok = true; } catch {}
    if (!ok) { // an older Android WebView: the page's own copy
      const t = document.createElement("textarea"); t.value = text; t.setAttribute("readonly", ""); t.style.cssText = "position:fixed;opacity:0;inset-inline-start:-9999px";
      document.body.append(t); t.select(); try { ok = document.execCommand("copy"); } catch {} t.remove();
    }
    if (!ok) return toast("Couldn't copy the note", { message: "Select the text and copy it from the note.", level: "warn" });
    clearTimeout(copiedTimer); copiedId.value = n.id; copiedTimer = setTimeout(() => (copiedId.value = null), 1500);
    if (!(desk.value && win.nitem === n.id)) toast("Copied", { message: `${title || "The note"} is on the clipboard.`, key: "copied" });
  }
  // what a rich note has that Markdown can't hold, in words
  function markdownLoss(html) {
    if (!html || !/^\s*</.test(html)) return [];
    const d = new DOMParser().parseFromString(html, "text/html"), out = [];
    if (d.querySelector("[style], u, mark, sub, sup")) out.push("colours, fonts, sizes, underline, highlight or alignment");
    if (d.querySelector('[dir="rtl"], [dir="ltr"]')) out.push("a direction set by hand");
    const tables = [...d.querySelectorAll("table")];
    if (tables.some((t) => !t.querySelector("tr")?.querySelector("th"))) out.push("a table without a header row");
    if (d.querySelector("td[colspan]:not([colspan='1']), th[colspan]:not([colspan='1']), td[rowspan]:not([rowspan='1']), th[rowspan]:not([rowspan='1'])")) out.push("merged cells");
    if ([...d.querySelectorAll("td, th")].some((c) => c.querySelectorAll(":scope > p, :scope > ul, :scope > ol").length > 1)) out.push("a cell with more than one line");
    if ([...d.querySelectorAll("pre code")].some((c) => /```/.test(c.textContent))) out.push("code that holds ```");
    return out;
  }
  async function switchType(n) {
    const { throughRich, htmlToMarkdown } = await import("../../lib/noteFormat.js");
    if (n.type === "rich") {
      // (audit E-7) what Markdown can't keep is said before the switch, every kind of it (the words stay; Version history
      // keeps the rich note as it was)
      const lost = markdownLoss(n.body);
      if (lost.length && !(await ask("Switch to a Markdown note?", `Markdown can't keep ${lost.join(", ").replace(/, ([^,]*)$/, " or $1")}, so ${lost.length === 1 ? "that changes" : "those change"}. The words stay, and Version history keeps the rich note as it is now.`, "Switch", { danger: false }))) return;
      return editNote(n.id, { type: "plain", body: htmlToMarkdown(n.body) }, { touch: false });
    }
    if (losesWords(n.body, throughRich(n.body)) && !(await ask("Switch to a rich note?", "Some of this note can't be shown as rich text, like HTML tags. Those parts are removed when you edit it.", "Switch", { danger: false }))) return;
    editNote(n.id, { type: "rich" }, { touch: false });
  }
  // (R) where a linked file or folder stays, in words
  const noteWord = (n) => (n?.type === "book" ? "book" : "note");
  const linkWhere = (l) => (l?.where === "server" ? "on the server" : "on the device it's on");
  // (R) a linked note isn't deleted, it's unlinked: the file stays where it is, and only its place in Notes goes
  async function unlink(n, { asked = false } = {}) {
    if (!asked && !(await ask(`Unlink “${nameOf(n)}”?`, `The file stays ${linkWhere(n.link)}, as it is. Only its place in Notes goes.`, `Unlink ${noteWord(n)}`))) return;
    if (win.nitem === n.id) { win.nitem = null; if (win.nlevel === 2) win.nlevel = 1; }
    await unlinkNote(n.id);
    toast(`Unlinked “${nameOf(n)}”`, { message: `The file is still ${linkWhere(n.link)}.` });
  }
  async function unlinkFolderAsk(f) {
    const below = descendants(folders.value, f.id), ids = new Set([f.id, ...below]);
    // what's Notes' own in it (a note copied in, a folder made there) is kept: it moves out, with what's inside it
    const linkedHere = (id) => ids.has(id) && !!folderOf(id)?.link;
    const own = all.value.filter((x) => !x.link && linkedHere(x.folder)), ownFolders = [...below].filter((id) => !folderOf(id)?.link && linkedHere(folderOf(id)?.parent));
    const keep = own.length || ownFolders.length ? ` Your own ${[own.length ? `${own.length} ${own.length === 1 ? "note" : "notes"}` : "", ownFolders.length ? `${ownFolders.length} ${ownFolders.length === 1 ? "folder" : "folders"}` : ""].filter(Boolean).join(" and ")} in it move to ${f.parent && folderOf(f.parent) ? folderName(f.parent) : "All notes"}.` : "";
    if (!(await ask(`Unlink the folder “${f.name}”?`, `The folder and its files stay ${linkWhere(f.link)}, as they are. Only their place in Notes goes.${keep}`, "Unlink folder"))) return;
    for (const x of own) editNote(x.id, { folder: f.parent ?? null }, { touch: false });
    for (const id of ownFolders) { const x = folderOf(id); if (x) saveFolder(x.name, x.id, { parent: f.parent ?? null }); }
    if (inFolder.value && ids.has(inFolder.value)) pick(f.parent ?? null);
    await unlinkFolder(f.id);
    toast(`Unlinked “${f.name}”`, { message: `The folder is still ${linkWhere(f.link)}.` });
  }
  function remove(n, { quiet = false } = {}) {
    if (n.link) return unlink(n);
    const was = forUndo(n), name = titleOf(n), wasOpen = win.nitem === n.id;
    // (audit CS-5, N-5) on a computer a deleted note's tab closes, as a file's does in an editor: the tab beside it takes
    // over. Only when no tab is left does the next row of the list on screen open in its place (D-25), and only for the
    // note that was open: deleting another row opens nothing
    const rows = list.value, i = rows.findIndex((x) => x.id === n.id), next = desk.value && wasOpen && i >= 0 ? rows[i + 1] ?? rows[i - 1] : null;
    if (desk.value && win.tabs.includes(n.id)) closeTab(n.id, { now: true }); // (the note goes now: so does its tab)
    if (win.nitem === n.id) { win.nitem = null; if (win.nlevel === 2) win.nlevel = 1; }
    deleteNote(n.id);
    if (next && !win.nitem) open(next.id);
    haptic(); // (audit P-M8)
    if (!quiet && !wordless(was)) toast(`Deleted “${name}”`, { message: "It waits in Recently deleted for 30 days.", action: { label: "Undo", run: () => undelete(was) } });
    return was;
  }
  const move = (n, folder) => editNote(n.id, { folder }, { touch: false });
  // (audit N-11) moving from a menu says where it went and can be undone, as a drag does
  async function moveSay(ns, folder) {
    const list = (Array.isArray(ns) ? ns : [ns]).filter(Boolean);
    if (!(await openToMove(list, folder))) return;
    const was = list.map((n) => [n.id, n.folder ?? null]);
    for (const n of list) move(n, folder);
    if (!list.length) return;
    const to = folder ? folderName(folder) : "no folder";
    toast(list.length === 1 ? `Moved “${titleOf(list[0])}” to ${to}` : `Moved ${list.length} notes to ${to}`, { key: "moved", action: { label: "Undo", run: () => { for (const [id, f] of was) { const x = noteById(id); if (x) move(x, f); } } } });
  }

  return { whereName, unlinkFolderAsk, openToMove, moveSay, unlink, remove, copyNote, duplicateNote, noteWord,
    sourceText, shareNote, switchType, move, copiedId };
}
