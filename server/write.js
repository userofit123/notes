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
// nobody can read it who couldn't before. The new contents are first written in full beside it, where only this user can
// read them. A file that's only its owner's is then replaced by that copy. Any other is written over itself: it may have
// an access list (ACL) or, on Windows, permissions of its own, which Node can't see, and a new file would lose them.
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
      if (platform !== "win32" && !(mode & 0o077)) {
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
