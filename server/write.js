// Writing files so that nothing is lost on the way.
// writeSafe: the server's own files (accounts, sign-ins, notes). replaceFile: a file of the person's own that a note is
// linked to (server/files.js, and the desktop app: desktop/main.js), which keeps its permissions and owner.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const flushFolder = (dir) => { try { const d = fs.openSync(dir, "r"); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* not on every system */ } };

// A new file, every byte of it on the disk. If that fails (a full disk), nothing of it stays.
export function writeFile(to, data) {
  const fd = fs.openSync(to, "w", 0o600);
  try { try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
  catch (e) { try { fs.rmSync(to, { force: true }); } catch {} throw e; }
}
// The file as it is now stays beside it as .bak
export function keepCopy(file) { try { fs.rmSync(file + ".bak", { force: true }); fs.linkSync(file, file + ".bak"); } catch { /* the first save */ } }

// Written beside, then swapped in, so a crash never leaves half a file; synced to the disk before it's swapped in, and the
// folder after, so a power cut never leaves an empty file in its place (BP-5). Only the server's own user can read it.
// keepOld: the file as it was stays beside it as .bak.
export function writeSafe(to, data, { keepOld = false } = {}) {
  const tmp = to + ".tmp";
  writeFile(tmp, data);
  if (keepOld) keepCopy(to);
  fs.renameSync(tmp, to);
  flushFolder(path.dirname(to));
}

// The same file, its words replaced. If that fails (a full disk), what was there is put back; if that fails too, the error
// says so (torn).
function overwrite(file, bytes) {
  const old = fs.readFileSync(file), fd = fs.openSync(file, "r+");
  const put = (b) => { for (let at = 0; at < b.length;) at += fs.writeSync(fd, b, at, b.length - at, at); fs.ftruncateSync(fd, b.length); fs.fsyncSync(fd); };
  try { put(bytes); }
  catch (e) { try { put(old); } catch { e.torn = true; } throw e; }
  finally { fs.closeSync(fd); }
}

// A file already there (its real path, not a link to it) gets new contents and keeps its permissions, owner and group:
// nobody can read it who couldn't before (but for the case "not covered" below). The new contents are first written in full beside it, where only this user can
// read them. It then replaces the file, unless the group has a right that everyone else lacks: such a file is written
// over itself, as it may have an access list (ACL), which Node can't see and a new file would lose. So is any file on
// Windows, for its permissions of its own. Not covered: a list that only shuts out one named person on a file everyone
// may read is lost when the file is replaced.
// A file this user may not write to is refused.
export function replaceFile(file, bytes, { platform = process.platform } = {}) {
  const was = fs.statSync(file), mode = was.mode & 0o7777;
  // (a name nobody can guess, and only if it isn't there yet: never written through a link someone put there)
  const tmp = path.join(path.dirname(file), `.${crypto.randomBytes(8).toString("hex")}.notes-tmp`);
  const fd = fs.openSync(tmp, "wx", 0o600);
  let keep = false;
  try {
    let same = false;
    try {
      fs.writeFileSync(fd, bytes);
      if (platform !== "win32" && !((mode >> 3) & ~mode & 0o007)) {
        const now = () => fs.fstatSync(fd);
        // (the permissions after the owner, which clears some of them)
        try { if (now().uid !== was.uid || now().gid !== was.gid) fs.fchownSync(fd, was.uid, was.gid); fs.fchmodSync(fd, mode); } catch { /* not allowed: seen below */ }
        same = now().uid === was.uid && now().gid === was.gid && (now().mode & 0o7777) === mode;
      }
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    if (same) { fs.renameSync(tmp, file); flushFolder(path.dirname(file)); return; }
    // (a file marked read only, this user's own: the mark is off for a moment, and back after)
    const marked = !(mode & 0o200);
    if (marked) fs.chmodSync(file, mode | 0o200);
    try { overwrite(file, bytes); }
    catch (e) {
      if (!e.torn) throw e;
      keep = true;
      throw new Error(`The file couldn't be saved (${e.code ?? e.message}) and may be damaged. All of the new text is in ${tmp}`, { cause: e });
    } finally { if (marked) try { fs.chmodSync(file, mode); } catch { /* left writable for its owner */ } }
  } finally { if (!keep) fs.rmSync(tmp, { force: true }); }
}
