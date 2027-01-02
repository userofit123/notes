// The pages over the list: Files, Recently deleted, Version history.
import { reactive, ref, watch } from "vue";
import { menu } from "../../core/menu.js";
import { openLock, quoted } from "../../core/locks.js";

export function usePages({ folderList, FileBrowser, RecentlyDeleted, VersionHistory }) {
  const { folderShut, folderLock, folderName } = folderList;

  const browsing = ref(false); // the file browser (server and device files): FileBrowser.vue
  // (R) opened from a folder's own menu, what's imported or linked there goes into that folder; opened from Files, into
  // "Imported" and "Linked"
  const filesFor = ref(null);
  async function showFiles(folder = null) {
    if (folder && folderShut(folder) && !(await openLock(folderLock(folder), quoted(folderName(folder))))) return;
    filesFor.value = folder; browsing.value = true;
  }
  const bringItem = (folder) => ({ label: "Import or link here…", icon: "linkfile", run: () => showFiles(folder) });
  const trashOpen = ref(false); // (R) Recently deleted: RecentlyDeleted.vue
  const versionsOf = ref(null); // (R, Round B) Version history of this note: VersionHistory.vue
  // (review 1, 3) each of these opens only once its code is here, through the component's own loader, so it's drawn whole
  // on its first frame with its opening motion, as when it came with the app (0.1.25); a hover or a press on its button
  // starts fetching it, so an early open on a slow machine hardly waits
  const pageReady = reactive({ files: false, trash: false, versions: false });
  const PAGES = { files: FileBrowser, trash: RecentlyDeleted, versions: VersionHistory };
  const fetchPage = (k) => (pageReady[k] ? Promise.resolve() : (PAGES[k].__asyncLoader?.() ?? Promise.resolve()).catch(() => {}).then(() => { pageReady[k] = true; }));
  watch(browsing, (v) => v && fetchPage("files"));
  watch(trashOpen, (v) => v && fetchPage("trash"));
  watch(versionsOf, (v) => v && fetchPage("versions"));
  // a menu that opens may hold any of them (a note's Version history, the app menu's Files and Recently deleted)
  watch(() => menu.open, (o) => { if (o) for (const k of ["versions", "trash", "files"]) fetchPage(k); });
  // (audit D-B7) Files and Recently deleted take the same place: opening one closes the other, so neither opens behind
  watch(trashOpen, (v) => { if (v) browsing.value = false; });
  watch(browsing, (v) => { if (v) trashOpen.value = false; });

  return { fetchPage, browsing, bringItem, trashOpen, showFiles, versionsOf, filesFor, pageReady };
}
