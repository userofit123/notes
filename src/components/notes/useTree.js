// The sidebar's tree, and how a folder or a tag in the sidebar opens and closes.
import { computed, nextTick, ref, watch } from "vue";
import { byEdited } from "../../lib/notebook.js";
import { EASE } from "../../core/motion.js";

export function useTree({ screen, folderList, noteList }) {
  const { navScroll, still, tree, view } = screen;
  const { closed, CLOSED, folderOf, folderShut, subsOf, tops, firstLinked } = folderList;
  const { visible, sortOf, pinnedCount, rowMotion, readRows, glideRows, paged } = noteList;

  function toggleOpen(id) { const s = new Set(closed.value), opening = s.has(id); unfold("f" + id, opening, () => { opening ? s.delete(id) : s.add(id); closed.value = s; localStorage.setItem(CLOSED, JSON.stringify([...s])); }); }
  // The tree (one-column sidebar): each folder opens to show its folders and notes; this device remembers which are open.
  const TREE = "notes:tree-open";
  const treeOpen = ref(new Set((() => { try { return JSON.parse(localStorage.getItem(TREE)) ?? []; } catch { return []; } })()));
  function treeToggle(id, open) {
    const sOpen = new Set(treeOpen.value); const was = sOpen.has(id), will = open ?? !was;
    const apply = () => { will ? sOpen.add(id) : sOpen.delete(id); treeOpen.value = sOpen; localStorage.setItem(TREE, JSON.stringify([...sOpen])); };
    if (was === will) return apply();
    return unfold("f" + id, will, apply);
  }
  // (R "the folder should just slide up and close") A folder opens and closes in one move, with no fade: what's in it
  // slides down out from under the folder's own row (or back up under it), cut off along that row's bottom edge so it is
  // never drawn over the folder or anything above it, and the rows below move with it at the same speed, as one piece.
  // One motion for every row that opens or closes in the sidebar (the tree, folders in Panels and Explorer and on the
  // phone, tags). Rows are the elements with data-k in the sidebar's scroll area; a row's children are the rows after it
  // that sit deeper (--lvl), unless kids says otherwise.
  let unfoldRun = 0;
  // (audit L-13) while a folder opens or closes, its rows come and go at once (the list's own fades don't hold up the
  // first frame of the rows below moving)
  const treeQuick = ref(false);
  const rowLvl = (el) => +(el.style.getPropertyValue("--lvl") || 0);
  async function unfold(parentKey, opening, apply, kids) {
    const root = navScroll.value;
    if (!root || still() || !root.animate) return apply();
    const run = ++unfoldRun;
    const rows = () => [...root.querySelectorAll("[data-k]")];
    // (gate, by geometry) what isn't a folder or tag row moves along too (the section headers, rows with no key), or it
    // would jump to its new place at once and be drawn over a row still on its way
    const others = () => [...root.querySelectorAll(".nb-secrow, .nb-navsec, .n-box, .nb-fold > button, .n-src")].filter((el) => !el.closest("[data-k]"));
    for (const el of [...rows(), ...others()]) el.getAnimations().forEach((x) => x.cancel());
    root.classList.add("unfolding");
    const css = getComputedStyle(root), ms = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) ? (/ms$/.test(v.trim()) ? n : n * 1000) : d; };
    const mv = ms(css.getPropertyValue("--d-m"), 220), dur = opening ? mv : Math.round(mv * 0.85);
    const top = (el) => el.getBoundingClientRect().top;
    const kidsOf = (all) => { if (kids) return kids(all); const at = all.findIndex((el) => el.dataset.k === parentKey), out = [], l = rowLvl(all[at] ?? root); for (let i = at + 1; at >= 0 && i < all.length && rowLvl(all[i]) > l; i++) out.push(all[i]); return out; };
    // the folder's contents as one block: how far it reaches (H), each row's place in it (o), the rows and headers below it
    const block = (all) => {
      const going = kidsOf(all); if (!going.length) return null;
      const head = all.find((el) => el.dataset.k === parentKey), edge = head ? head.getBoundingClientRect().bottom : top(going[0]);
      const lastB = Math.max(...going.map((el) => el.getBoundingClientRect().bottom)), set = new Set(going);
      const below = [...all.filter((el) => !set.has(el) && el !== head && top(el) >= lastB - 1), ...others().filter((el) => top(el) >= lastB - 1)];
      const H = (below.length ? Math.min(...below.map(top)) : lastB) - top(going[0]);
      return { going, below, H, edge, o: going.map((el) => top(el) - edge) };
    };
    // a row of the contents: it moves by H, and is cut away above the folder's edge (keyframes along the way: the cut
    // starts once the row reaches the edge)
    const kf = (H, o, h) => { const at = (d) => (H > 0 ? Math.min(1, Math.max(0, d / H)) : 1), a = at(o), z = at(o + h), cut = Math.min(h, Math.max(0, H - o));
      const k = [{ transform: "none", clipPath: "inset(0 0 0 0)", offset: 0 }, { transform: `translateY(${-o}px)`, clipPath: "inset(0 0 0 0)", offset: a }];
      if (z < 1) k.push({ transform: `translateY(${-(o + h)}px)`, clipPath: `inset(${h}px 0 0 0)`, offset: z });
      k.push({ transform: `translateY(${-H}px)`, clipPath: `inset(${cut}px 0 0 0)`, offset: 1 });
      return k.filter((x, i) => i === 0 || x.offset > k[i - 1].offset || i === k.length - 1); };
    const go = (b, dir) => [
      ...b.going.map((el, i) => { let k = kf(b.H, b.o[i], el.getBoundingClientRect().height); if (dir) k = k.reverse().map((x) => ({ ...x, offset: 1 - x.offset }));
        return el.animate(k, { duration: dur, easing: EASE.out, fill: dir ? "backwards" : "forwards" }); }),
      ...b.below.map((el) => el.animate(dir ? [{ transform: `translateY(${-b.H}px)` }, { transform: "none" }] : [{ transform: "none" }, { transform: `translateY(${-b.H}px)` }], { duration: dur, easing: EASE.out, fill: dir ? "backwards" : "forwards" })),
    ];
    if (!opening) {
      const b = block(rows());
      if (b) { await Promise.all(go(b, 0).map((a) => a.finished.catch(() => {}))); if (run !== unfoldRun) { root.classList.remove("unfolding"); return apply(); } }
      treeQuick.value = true; apply(); await nextTick(); treeQuick.value = false;
      for (const el of [...rows(), ...others()]) el.getAnimations().forEach((x) => x.cancel());
      if (b) for (const el of b.going) el.getAnimations().forEach((x) => x.cancel());
    } else {
      treeQuick.value = true; apply(); await nextTick(); treeQuick.value = false;
      const b = block(rows());
      if (b) await Promise.all(go(b, 1).map((a) => a.finished.catch(() => {})));
    }
    if (run === unfoldRun) root.classList.remove("unfolding");
  }
  const notesIn = (id) => visible.value.filter((n) => (n.folder && folderOf(n.folder) ? n.folder : null) === id)
    .sort(sortOf(id));
  // the tree as rows, each with how deep it is: a folder, then (when open) its folders and its notes; then the notes in no folder
  const treeRows = computed(() => {
    if (!tree.value) return [];
    const out = [];
    // pinned notes, a group of their own at the top (a pinned note is still in its folder too)
    if (pinnedCount.value) {
      const open = treeOpen.value.has("pinned");
      out.push({ k: "p", id: "pinned", lvl: 0, open });
      if (open) for (const n of visible.value.filter((x) => x.pinned).sort(byEdited)) out.push({ k: "q", id: n.id, n, lvl: 0 });
      out.push({ k: "s", id: "sep", lvl: 0 });
    }
    const walk = (f, lvl) => {
      const open = treeOpen.value.has(f.id) && !folderShut(f.id);
      out.push({ k: "f", id: f.id, f, lvl, open });
      if (!open) return;
      for (const c of subsOf(f.id)) walk(c, lvl + 1);
      for (const n of notesIn(f.id)) out.push({ k: "n", id: n.id, n, lvl: lvl + 1 });
    };
    for (const f of tops.value) if (!f.link) walk(f, 0);
    for (const n of notesIn(null)) out.push({ k: "n", id: n.id, n, lvl: 0 });
    if (firstLinked.value) { out.push({ k: "h", id: "linked", lvl: 0 }); for (const f of tops.value) if (f.link) walk(f, 0); }
    return out;
  });
  watch(treeRows, () => { if (rowMotion.value) readRows(); }, { flush: "pre" });
  watch(treeRows, () => { if (rowMotion.value) glideRows(".nb-tree > *"); }, { flush: "post" });
  // (R) not again when the sidebar shows: starting the tree over took its rows out and put them back, each one measured
  // with the list's row motion, which held the page up to 0.4s just as the sidebar began to slide (it then jumped)
  const treePage = paged(() => [view.value]);
  const treeShown = treePage.shown, treeMore = treePage.more;

  return { unfold, toggleOpen, treeToggle, treeOpen, TREE, treeQuick, treeRows, treePage, treeShown, treeMore };
}
