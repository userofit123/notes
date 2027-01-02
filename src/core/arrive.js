import { ensureNotebook, notebook, lockOf, arrivalFolder, makeArrival } from "../stores/notebook.js";
import { openLock } from "./locks.js";
import { toast } from "../stores/notes.js";

// Where notes that are imported (kind "import") or linked ("link") go: the folder that was chosen, or without one the
// folder for that kind, "Imported" or "Linked". A locked folder asks for its password first. Gives a function that gives
// the folder's id (and only then makes the folder, so nothing is made when nothing comes in), or null: not opened.
export async function arriving(kind, folder = null) {
  await ensureNotebook();
  const at = notebook.folders.find((f) => f.id === folder && !f.gone) ?? arrivalFolder(kind);
  if (at && !(await openLock(lockOf({ folder: at.id, set: {} }), `“${at.name}”`))) {
    toast(kind === "import" ? "Nothing was imported" : "Nothing was linked", { message: `“${at.name}” is locked.`, level: "warn" });
    return null;
  }
  return () => at?.id ?? makeArrival(kind);
}
