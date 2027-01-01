// Writing files so that nothing is lost on the way.
// writeSafe: the server's own files (accounts, sign-ins, notes). replaceFile: a file of the person's own that a note is
// linked to (server/files.js, and the desktop app: desktop/main.js), which keeps its permissions and owner.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const flushFolder = (dir) => { try { const d = fs.openSync(dir, "r"); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* not on every system */ } };

// Written beside, then swapped in, so a crash never leaves half a file; synced to the disk before it's swapped in, and the
// folder after, so a power cut never leaves an empty file in its place (BP-5). Only the server's own user can read it.
// keepOld: the file as it was stays beside it as .bak.
export function writeSafe(to, data, { keepOld = false } = {}) {
  const tmp = to + ".tmp", fd = fs.openSync(tmp, "w", 0o600);
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (keepOld) { try { fs.rmSync(to + ".bak", { force: true }); fs.linkSync(to, to + ".bak"); } catch { /* the first save */ } }
  fs.renameSync(tmp, to);
  flushFolder(path.dirname(to));
}

// The same bytes in the same file, for when a new file can't be made to look like the old one. What was there is put back
// if it fails (a full disk).
function overwrite(file, bytes) {
  const old = fs.readFileSync(file), fd = fs.openSync(file, "r+");
  const put = (b) => { for (let at = 0; at < b.length;) at += fs.writeSync(fd, b, at, b.length - at, at); fs.ftruncateSync(fd, b.length); fs.fsyncSync(fd); };
  try { put(bytes); } catch (e) { put(old); throw e; } finally { fs.closeSync(fd); }
}

// A file already there (its real path, not a link to it) gets new contents and keeps its permissions, owner and group.
// The new contents are first written in full beside it, where only this user can read them. When that copy can be given
// the same owner, group and permissions it takes the file's place. When it can't (the file is someone else's, or it's on
// Windows, where a new file gets its folder's permissions), the file itself is written over. Only when that isn't
// allowed either does the copy take its place as this user's own, readable by nobody who couldn't read the old one.
export function replaceFile(file, bytes, { platform = process.platform } = {}) {
  const was = fs.statSync(file), windows = platform === "win32", mode = was.mode & 0o7777;
  // (a name nobody can guess, and only if it isn't there yet: never written through a link someone put there)
  const tmp = path.join(path.dirname(file), `.${crypto.randomBytes(8).toString("hex")}.notes-tmp`);
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    let same = false;
    try {
      fs.writeFileSync(fd, bytes);
      if (!windows) {
        const now = () => fs.fstatSync(fd), mine = now();
        for (const uid of [was.uid, mine.uid]) { if (now().uid !== uid || now().gid !== was.gid) try { fs.fchownSync(fd, uid, was.gid); break; } catch { /* not allowed: seen below */ } }
        // (the permissions after the owner, which clears some of them; another group than the file's gets what everyone gets)
        const group = now().gid === was.gid;
        try { fs.fchmodSync(fd, group ? mode : (mode & 0o707) | ((mode & 0o007) << 3)); } catch { /* seen below */ }
        same = group && now().uid === was.uid && (now().mode & 0o7777) === mode;
      }
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    if (!same) {
      // (on Windows "read only" is a mark on the file, in the way of writing to it: off for a moment, as it was after)
      const marked = windows && !(mode & 0o200);
      try {
        if (marked) fs.chmodSync(file, mode | 0o200);
        try { return overwrite(file, bytes); } finally { if (marked) fs.chmodSync(file, mode); }
      } catch (e) { if (windows || !["EACCES", "EPERM"].includes(e.code)) throw e; }
    }
    fs.renameSync(tmp, file);
    flushFolder(path.dirname(file));
  } finally { fs.rmSync(tmp, { force: true }); }
}
