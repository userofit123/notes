// The folders: in their order, inside each other, which one is open, which are folded or locked.
import { computed, ref } from "vue";
import { notebook, lockOf } from "../../stores/notebook.js";
import { ancestors, roomInside } from "../../lib/folders.js";
import { ownSet } from "../../lib/settings.js";
import { ownFor, vault } from "../../core/vault.js";

export function useFolders({ screen, win }) {
  const { browse } = screen;

  // ---- folders ----
  // Folders, and subfolders one level down (a subfolder's parent is a top folder).
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  // folders in the order they were dragged into (order), then by name
  const byOrder = (a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || byName(a, b);
  const folders = computed(() => notebook.folders.filter((f) => !f.gone).sort(byOrder));
  const folderOf = (id) => folders.value.find((f) => f.id === id);
  const folderName = (id) => folderOf(id)?.name;
  const parentOf = (id) => folderOf(id)?.parent ?? null;
  const subsOf = (id) => folders.value.filter((f) => (f.parent ?? null) === id && (id === null || folderOf(id)));
  // (R) your own folders first, then the folders linked from a disk, under their own heading: a folder copied into Notes
  // and the same folder linked from the disk read as one folder twice when they were mixed together
  const tops = computed(() => { const t = folders.value.filter((f) => !f.parent || !folderOf(f.parent)); return [...t.filter((f) => !f.link), ...t.filter((f) => f.link)]; });
  const firstLinked = computed(() => tops.value.find((f) => f.link)?.id ?? null);
  // "Work › Clients": a subfolder named with its folder
  // a folder and the folders it's in, top first (folders go up to 8 levels deep: src/lib/folders.js)
  const chainUp = (id) => (folderOf(id) ? [...ancestors(folders.value, id).reverse(), id] : []);
  const canHold = (id) => roomInside(folders.value, id);
  const pathName = (id) => (folderOf(id) ? chainUp(id).map((x) => folderName(x)).join(" › ") : null);
  const inFolder = computed(() => (win.nbox.kind === "folder" && folderOf(win.nbox.id) ? win.nbox.id : null));
  const pinnedBox = computed(() => win.nbox.kind === "pinned");
  // (R, Round B) a tag's notes (lib/tags.js): every note with that #tag, or a tag inside it, wherever it's kept
  const tagBox = computed(() => (win.nbox.kind === "tag" && win.nbox.tag ? win.nbox.tag : null));
  // (Explorer) every note, whatever folder: its "All notes" tile. (Its top level is the notes in no folder.)
  const everyBox = computed(() => browse.value && win.nbox.kind === "every");

  const colorOf = (f) => { const c = f ? ownSet("folder", f).color : null; return Number.isInteger(c) ? `var(--fc${c})` : null; };
  // Folders opened or closed in the side (which top folders show their subfolders), this device's own
  const CLOSED = "notes:closed";
  const closed = ref(new Set((() => { try { return JSON.parse(localStorage.getItem(CLOSED)) ?? []; } catch { return []; } })()));
  // a folder's lock (its own, or its folder's): asked before it opens
  const folderLock = (id) => lockOf({ folder: id, set: {} });
  const folderShut = (id) => { const l = folderLock(id); return (l.value === "app" && !vault.open.has(l.owner)) || (l.value === "own" && !ownFor(l)); };
  const lockedHere = (f) => f?.set?.lock === "app" || f?.set?.lock === "own";

  // ---- the computer's frame ----
  // Where you are, along the top bar: All notes, Pinned, or Work › Projects (the folder above it a way back to it). The
  // tiles start from "Notes", the notes in no folder.
  // It starts with the server's nickname (Settings › Account), which goes to the top; then the folders. With a note open
  // it's where that note lives, and when it was last edited; otherwise the folder (or Pinned) being looked at.
  const folderPath = (id) => chainUp(id).map((x) => ({ id: x, name: folderName(x) }));

  return { folderShut, tagBox, inFolder, pinnedBox, everyBox, folderName, chainUp, closed, subsOf, tops, folders,
    CLOSED, folderLock, folderOf, canHold, pathName, parentOf, folderPath, firstLinked, colorOf, lockedHere };
}
