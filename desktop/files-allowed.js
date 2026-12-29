// Which files on this computer the app page may read or write (desktop/main.js, src/core/linked.js): only what the
// person picked (files they chose, and what's inside folders they chose), never a hidden file or folder inside one
// (.ssh, .git/config), and only the kinds of file Notes shows, under their name and where a link really points
// (security audit L-5).
const fs = require("fs");
const path = require("path");

const FILE_EXT = /\.(md|markdown|mdown|mkd|txt|text|log|csv|json|xml|ya?ml|ini|html?|xhtml|docx|odt|rtf|pdf|doc)$/i;
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const hiddenBelow = (top, p) => path.relative(top, p).split(path.sep).some((x) => x.startsWith("."));

// linked: { linkedFiles, linkedFolders } (settings.json). kind: "file" or "dir". The real path, or null.
function allowedPath(p, linked, kind = "file") {
  const r = typeof p === "string" && path.isAbsolute(p) ? real(p) : null;
  if (!r) return null;
  if (kind === "file" && !(FILE_EXT.test(p) && FILE_EXT.test(r))) return null;
  if (kind === "file" && (linked.linkedFiles ?? []).includes(r)) return r;
  const top = (linked.linkedFolders ?? []).find((d) => r === d || r.startsWith(d + path.sep));
  if (!top) return null;
  // (both the path asked for and where it really is: a hidden part in either is refused)
  const asked = (linked.linkedFolders ?? []).find((d) => p === d || p.startsWith(d + path.sep));
  if (hiddenBelow(top, r) || (asked && hiddenBelow(asked, p))) return null;
  return r;
}
module.exports = { FILE_EXT, allowedPath };
