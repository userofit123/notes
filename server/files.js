// Files already on the server, shown in Notes without moving them: folders the person running the server chooses
// (NOTES_FILES), each read only unless it says rw. Notes lists them, reads a file to show it, and writes it back when
// it's linked and changed (only in an rw folder, and only when the file hasn't changed since it was read).
//
// NOTES_FILES="Documents=/files/docs:rw, Archive=/files/archive"  (a name, the folder in the container, and :rw to allow
// saving back). Mount the folders into the container (docker-compose.yml shows how).
import fs from "node:fs";
import path from "node:path";
import { sendRange, LIMITS } from "./notebook.js";
import { replaceFile } from "./write.js";

export const MAX = 30_000_000;
const SHOW = /\.(md|markdown|mdown|mkd|txt|text|log|csv|json|xml|ya?ml|ini|html?|xhtml|docx|odt|rtf|pdf|doc)$/i;
// (R) books, read in the app's reader (src/lib/books.js BOOK_EXTS), and up to 500 MB, in pieces
export const BOOKS = /(\.(epub|mobi|prc|pdb|azw3?|kf8|fb2|fbz|cbz|cbr|cb7|xtch?|htmlz|txtz|pdf|kfx|kpf|azw8|lit|lrf|lrx|chm|snb|tcr|djvu?)|\.fb2\.zip)$/i; // (a zipped FictionBook ends in .fb2.zip)

export function parseRoots(spec = "") {
  const roots = {};
  for (const part of String(spec).split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = /^([^=]{1,40})=(.+?)(:rw)?$/.exec(part);
    if (!m) continue;
    const name = m[1].trim(), dir = path.resolve(m[2].trim());
    if (!/^[\p{L}\p{N} _.-]+$/u.test(name) || roots[name]) continue;
    try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
    roots[name] = { dir: fs.realpathSync(dir), rw: !!m[3] };
  }
  return roots;
}

/** @param {string} spec @param {any} [options] */
export function createFiles(spec, { ownPage = () => true, sameOrigin = () => true } = {}) {
  const roots = parseRoots(spec);
  // The real place of a path under a root, or null: nothing outside the root, through a link or "..", and no hidden files.
  function place(root, rel = "") {
    const r = roots[root];
    if (!r || typeof rel !== "string" || rel.length > 1000 || rel.includes("\0")) return null;
    const parts = rel.split("/").filter(Boolean);
    if (parts.some((p) => p === ".." || p === "." || p.startsWith("."))) return null;
    const full = path.join(r.dir, ...parts);
    let real;
    try { real = fs.realpathSync(full); } catch { return { r, full, real: null }; }
    if (real !== r.dir && !real.startsWith(r.dir + path.sep)) return null;
    return { r, full, real };
  }
  const info = (st) => ({ size: st.size, mtime: Math.round(st.mtimeMs) });
  // Only the kinds of file Notes lists may be read or written, under their name and where a link really points
  // (security audit L-4: a key or a database beside the notes stays out of reach).
  const shown = (p) => SHOW.test(p.full) && SHOW.test(p.real ?? "");
  // (R) books are listed, and read (in pieces), never written: their name and where a link really points are both a book's
  const readable = (p) => shown(p) || (BOOKS.test(p.full) && BOOKS.test(p.real ?? ""));
  const routes = {
    // the folders there are, and whether Notes may save in them
    "GET /api/files": (req, res, url, send) => send(res, 200, { roots: Object.entries(roots).map(([name, r]) => ({ name, rw: r.rw })) }),
    // what's in a folder: its folders, and the files Notes can open
    "GET /api/files/list": (req, res, url, send) => {
      const p = place(url.searchParams.get("root"), url.searchParams.get("path") ?? "");
      if (!p?.real) return send(res, 404, { error: "not-found" });
      let names;
      try { names = fs.readdirSync(p.real, { withFileTypes: true }); } catch { return send(res, 404, { error: "not-found" }); }
      const items = [];
      for (const d of names) {
        if (d.name.startsWith(".")) continue;
        const sub = place(url.searchParams.get("root"), path.posix.join(url.searchParams.get("path") ?? "", d.name));
        if (!sub?.real) continue;
        let st; try { st = fs.statSync(sub.real); } catch { continue; }
        if (st.isDirectory()) items.push({ name: d.name, dir: true });
        else if (st.isFile() && (SHOW.test(d.name) || BOOKS.test(d.name))) items.push({ name: d.name, dir: false, ...info(st) });
      }
      items.sort((a, b) => (Number(b.dir) - Number(a.dir)) || a.name.localeCompare(b.name, undefined, { numeric: true }));
      send(res, 200, { items: items.slice(0, 2000), rw: p.r.rw });
    },
    // a file's bytes (and when it last changed, in x-mtime)
    "GET /api/files/read": (req, res, url, send) => {
      const p = place(url.searchParams.get("root"), url.searchParams.get("path") ?? "");
      if (!p?.real || !readable(p)) return send(res, 404, { error: "not-found" });
      let st; try { st = fs.statSync(p.real); } catch { return send(res, 404, { error: "not-found" }); }
      if (!st.isFile()) return send(res, 404, { error: "not-found" });
      const isBook = BOOKS.test(p.real);
      if (st.size > (isBook ? LIMITS.book : MAX)) return send(res, 413, { error: "too-big" });
      // (R) a book is read in pieces (Range), so a big one opens at once
      if (isBook) return sendRange(req, res, p.real, { "x-mtime": String(Math.round(st.mtimeMs)), "cache-control": "no-store", "access-control-expose-headers": "x-mtime, content-range" });
      res.writeHead(200, { "content-type": "application/octet-stream", "x-mtime": String(Math.round(st.mtimeMs)), "cache-control": "no-store", "x-content-type-options": "nosniff", "access-control-expose-headers": "x-mtime" });
      fs.createReadStream(p.real).on("error", () => res.destroy()).pipe(res);
    },
    // a linked file saved back: only in an rw folder, only a file that's there already, and only if it hasn't changed
    // since it was read (mtime: when it was read; else 409, and the device keeps its version)
    "PUT /api/files/write": async (req, res, url, send) => {
      if (!sameOrigin(req)) return send(res, 403, { error: "not-from-app" });
      const p = place(url.searchParams.get("root"), url.searchParams.get("path") ?? "");
      if (!p?.real || !shown(p)) return send(res, 404, { error: "not-found" });
      if (!p.r.rw) return send(res, 403, { error: "read-only" });
      let st; try { st = fs.statSync(p.real); } catch { return send(res, 404, { error: "not-found" }); }
      if (!st.isFile()) return send(res, 404, { error: "not-found" });
      const was = Number(url.searchParams.get("mtime"));
      if (was && Math.abs(Math.round(st.mtimeMs) - was) > 1) return send(res, 409, { error: "changed", mtime: Math.round(st.mtimeMs) });
      const parts = []; let n = 0;
      for await (const d of req) { n += d.length; if (n > MAX) return send(res, 413, { error: "too-big" }); parts.push(d); }
      try { replaceFile(p.real, Buffer.concat(parts)); } catch (e) { console.error(`Notes: a linked file (${p.real}) wasn't saved: ${e.message}`); return send(res, 500, { error: "write-failed" }); }
      send(res, 200, info(fs.statSync(p.real)));
    },
  };
  void ownPage;
  return routes;
}
