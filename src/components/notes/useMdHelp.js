// Writing Markdown: the spelling's red lines and corrections, and [[ for a link to another note.
import { nextTick, onMounted, ref, watch } from "vue";
import { popupRules, leaveScreen } from "../../core/popups.js";
import { nameOf } from "../../lib/notebook.js";
import { linkChoices, mdLinkQuery } from "../../lib/noteLinkFind.js";
import { ownChecker, spelling, mistakes, suggestions, addWord, ignoreWord, WORD } from "../../core/spell.js";
import { sheetSpelling, spellSheet } from "../../lib/spellSheet.js";
import { notebook, editNote, newNote } from "../../stores/notebook.js";

export function useMdHelp({ screen, folderList, search, openTabs, pages, win }) {
  const { note, preview, area, root, lvl, drawer } = screen;
  const { folderOf } = folderList;
  const { searching } = search;
  const { openNotesOn } = openTabs;
  const { trashOpen, browsing, versionsOf } = pages;

  // ---- (R) spelling in a Markdown note: the words with the red line, as pieces of the note's text (code, inline code and
  // web addresses left out), and a tap on one opens its corrections, as in a rich note ----
  const mdSegs = ref([]);
  // (R, decision 11) what the box holds, painted under it on every key (src/lib/mdPaint.js); the red lines only where the
  // spelling check read this same text (until it reads the new text, none show rather than ones in the wrong place)
  const mdText = ref("");
  watch(() => [note.value?.id, note.value?.body, preview.value], () => nextTick(() => { if (area.value) mdText.value = area.value.value; }), { immediate: true, flush: "post" });
  // the red lines go into the editor only while the check read this same text (until it reads the new text, none show)
  watch([mdText, mdSegs, area], () => { const a = area.value; if (!a?.setMisses) return; const t = mdText.value, segs = mdSegs.value, same = segs.length && segs.map((g) => g.t).join("") === t;
    a.setMisses(same ? segs.filter((g) => g.bad).map((g) => ({ at: g.at, len: g.t.length })) : []); });
  const mdPop = ref(null);
  let mdT = /** @type {any} */ (0), mdRun = 0, mdTyped = false;
  const mdSoon = () => { mdTyped = true; clearTimeout(mdT); mdT = setTimeout(mdCheck, 450); };
  function mdSkips(text) {
    const out = [];
    for (const re of [/```[\s\S]*?(```|$)/g, /`[^`\n]*`/g, /https?:\/\/\S+/g, /\]\([^)\s]*\)/g, /<[^>\n]+>/g]) for (const m of text.matchAll(re)) out.push([m.index, m.index + m[0].length]);
    return out;
  }
  async function mdCheck() {
    const run = ++mdRun, n = note.value, a = area.value;
    if (!n || n.type !== "plain" || preview.value || !ownChecker() || !a) { mdSegs.value = []; return; }
    const text = a.value, skip = mdSkips(text);
    const words = [...text.matchAll(WORD)].filter((m) => m[0].length > 1 && !skip.some(([f, t]) => m.index >= f && m.index < t)).map((m) => ({ at: m.index, word: m[0] }));
    const bad = await mistakes(words.map((w) => w.word));
    if (run !== mdRun || area.value !== a) return;
    const head = a.selectionStart, segs = []; let last = 0;
    for (const w of words) {
      if (!bad.has(w.word) || (mdTyped && a.hasFocus() && head >= w.at && head <= w.at + w.word.length)) continue;
      if (w.at > last) segs.push({ t: text.slice(last, w.at) });
      segs.push({ t: w.word, bad: true, at: w.at }); last = w.at + w.word.length;
    }
    if (!segs.length) { mdSegs.value = []; return; }
    if (last < text.length) segs.push({ t: text.slice(last) });
    mdSegs.value = segs;
  }
  watch(() => [win.nitem, spelling.ver, ownChecker(), preview.value], () => { mdTyped = false; nextTick(mdCheck); });
  onMounted(() => nextTick(mdCheck));
  watch(() => note.value?.body, () => { if (!area.value?.hasFocus?.()) nextTick(mdCheck); });
  async function mdTap() {
    const a = area.value; if (!a || !mdSegs.value.length || a.selectionStart !== a.selectionEnd) return;
    if (mdTyped) { mdTyped = false; mdCheck(); }
    const pos = a.selectionStart, g = mdSegs.value.find((x) => x.bad && pos >= x.at && pos <= x.at + x.t.length);
    if (!g) return;
    const r = root.value?.querySelector(`.nb-mdhost mark[data-at="${g.at}"]`)?.getBoundingClientRect() ?? a.rectAt(g.at); if (!r) return;
    if (sheetSpelling()) { spellSheet(g.t, r, { use: (w) => { mdPop.value = { word: g.t, at: g.at }; mdUse(w); }, after: () => area.value?.focus({ preventScroll: true }) }); return; }
    const vv = window.visualViewport, bottom = vv ? vv.height + vv.offsetTop : innerHeight, up = bottom - r.bottom < 150;
    mdPop.value = { word: g.t, at: g.at, list: null, left: Math.max(8, Math.min(r.left + r.width / 2 - 130, innerWidth - 268)), top: up ? null : r.bottom + 8, bottom: up ? innerHeight - r.top + 8 : null };
    const list = await suggestions(g.t).catch(() => []);
    if (mdPop.value?.at === g.at) mdPop.value = { ...mdPop.value, list };
  }
  function mdUse(word) {
    const p = mdPop.value, a = area.value; mdPop.value = null;
    if (!p || !a || a.value.slice(p.at, p.at + p.word.length) !== p.word) return;
    a.focus({ preventScroll: true }); a.replace(p.at, p.at + p.word.length, word);
  }
  // the right-click menu's spelling part in a Markdown note: the word under the pointer, if it has the red line
  async function mdSpellItemsAt(x, y) {
    const a = area.value, m = document.elementFromPoint(x, y)?.closest?.(".nb-mdhost mark.nb-miss"); if (!a || !m) return [];
    const g = mdSegs.value.find((s) => s.bad && s.at === +m.dataset.at); if (!g) return [];
    const list = await suggestions(g.t).catch(() => []);
    const put = (w) => () => { if (a.value.slice(g.at, g.at + g.t.length) === g.t) { a.focus({ preventScroll: true }); a.replace(g.at, g.at + g.t.length, w); } };
    return [...(list.length ? list.slice(0, 4).map((w) => ({ label: w, icon: "spell", run: put(w) })) : [{ note: "No suggestions" }]),
      { label: `Add “${g.t}” to your words`, icon: "plus", run: () => addWord(g.t) }, { label: "Ignore", icon: "blank", run: () => ignoreWord(g.t) }];
  }
  function mdAdd() { const p = mdPop.value; mdPop.value = null; if (p) addWord(p.word); area.value?.focus({ preventScroll: true }); }
  function mdIgnore() { const p = mdPop.value; mdPop.value = null; if (p) ignoreWord(p.word); area.value?.focus({ preventScroll: true }); }
  popupRules(() => !!mdPop.value, () => { mdPop.value = null; }, ".nb-spellpop");
  // leaving a screen (another note or tab, the list, the sidebar, a sheet): a small popup that was open on it closes
  watch(() => [win.nitem, lvl.value, drawer.value, openNotesOn.value, searching.value, trashOpen.value, browsing.value, !!versionsOf.value], () => leaveScreen());
  // ---- (R, Round B) [[ in a Markdown note: the notes to link to, by the cursor; the pick goes in as [name](#note=<id>) ----
  const mdLink = ref(null); // { items, at, from, to, left, top, bottom, max }
  function mdLinkLook() {
    const a = area.value, n = note.value; if (!a || !n || a.selectionStart !== a.selectionEnd) { mdLink.value = null; return; }
    const q = mdLinkQuery(a.value, a.selectionStart); if (!q) { mdLink.value = null; return; }
    const items = linkChoices(notebook.notes, q.query, n.id, nameOf).map((x) => ({ k: x.id, id: x.id, name: nameOf(x), label: nameOf(x), sub: folderOf(x.folder)?.name ?? "", icon: "file" }));
    const words = q.query.trim();
    if (words && !items.some((x) => x.name.toLowerCase() === words.toLowerCase())) items.push({ k: "new", name: words, label: `New note “${words}”`, icon: "noteplus", make: true });
    const r = a.rectAt(q.from), vv = window.visualViewport, visBottom = (vv ? vv.height + vv.offsetTop : innerHeight) - 6;
    const topEdge = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--st")) || 0) + 62;
    const below = visBottom - (r.bottom + 6), above = r.top - 6 - topEdge, up = below < 220 && above > below;
    mdLink.value = { items, at: Math.min(mdLink.value?.at ?? 0, Math.max(0, items.length - 1)), from: q.from, to: q.to, left: Math.max(8, Math.min(r.left, innerWidth - 288)),
      top: up ? null : r.bottom + 6, bottom: up ? innerHeight - r.top + 6 : null, max: Math.max(96, Math.min(300, up ? above : below)) };
  }
  function mdLinkUse(x) {
    const p = mdLink.value, a = area.value, n = note.value; mdLink.value = null;
    if (!p || !a || !n) return;
    const id = x.make ? (() => { const id = newNote({ folder: n.folder ?? null }); editNote(id, { title: x.name }); return id; })() : x.id;
    const text = `[${x.name.replace(/[[\]]/g, "")}](#note=${id}) `;
    a.focus({ preventScroll: true }); a.replace(p.from, a.selectionStart, text);
    mdLink.value = null;
  }
  function mdLinkKey(e) {
    const p = mdLink.value; if (!p || !p.items.length) return;
    if (e.key === "ArrowDown") { p.at = (p.at + 1) % p.items.length; e.preventDefault(); }
    else if (e.key === "ArrowUp") { p.at = (p.at - 1 + p.items.length) % p.items.length; e.preventDefault(); }
    else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); mdLinkUse(p.items[p.at]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); mdLink.value = null; }
  }
  popupRules(() => !!mdLink.value, () => { mdLink.value = null; }, ".nb-linkpick, .nb-plain", { typing: false });
  const mdLinkBlur = () => setTimeout(() => { if (!area.value?.hasFocus?.()) mdLink.value = null; }, 150);
  watch(() => win.nitem, () => { mdLink.value = null; });

  return { mdSpellItemsAt, mdText, mdPop, mdSoon, mdTap, mdUse, mdAdd, mdIgnore, mdLink, mdLinkLook, mdLinkUse,
    mdLinkKey, mdLinkBlur };
}
