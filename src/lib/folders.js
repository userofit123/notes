// Folders inside folders: the rules live with the server (server/folders.js), which ships on its own (Docker, the
// desktop app's local server); the page uses the same file.
export * from "../../server/folders.js";
import { canNest } from "../../server/folders.js";
// Could the folders inside `from` all move into `to`, within the depth folders may go?
export const canTakeFolders = (folders, from, to) => folders.filter((f) => f.parent === from && !f.gone).every((f) => canNest(folders, f.id, to));
