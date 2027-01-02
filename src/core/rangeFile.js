// (R) A big file read in pieces, as only the parts that are needed: a book on the server (core/books.js), a file in one of
// the server's folders, or one on this computer or phone that Notes was asked to open. It looks like a File to the
// readers (size, name, type, slice, arrayBuffer, text), so foliate-js and PDF.js read it as they read any file.
//   new RangeFile({ size, name, type, read: (start, end) => Uint8Array })
// Pieces are asked for in blocks of BLOCK and kept for a while (the last CACHE of them), so turning a page doesn't ask
// for the same bytes again.
// sealed: the file is locked (a book in an encrypted folder): kept as pieces of SEALED_PIECE bytes, each locked on its
// own (12 bytes of IV, the piece, 16 bytes of tag), so a piece can be read and opened without the rest.
// key: the key it's locked with, or a list of keys to try, the current one first (the notes' earlier keys, after the
// Notes password was changed: M-6); the first that opens a piece is used for the rest (sealedKey says which).
import { open as openSealed } from "./crypto.js";

export const BLOCK = 512 * 1024, CACHE = 96;
export const SEALED_PIECE = 1024 * 1024, SEAL_EXTRA = 28;
export const sealedSize = (size) => size + Math.ceil(size / SEALED_PIECE) * SEAL_EXTRA;

export class RangeFile {
  // a view of [start, end) of the source (src: { size, read, cache })
  /** @param {{ size?: number, name?: string, type?: string, read?: any, key?: any }} o @param {{ src: any, start: number, end: number } | null} [view] */
  constructor({ size, name = "file", type = "", read, key = null }, view = null) {
    this.name = name;
    this.type = type;
    this.lastModified = 0;
    this.src = view?.src ?? { size, read: key ? sealedReader(read, key, size) : read, cache: new Map(), waits: new Map() };
    this.start = view?.start ?? 0;
    this.end = view?.end ?? size;
  }
  get size() { return this.end - this.start; }
  get sealedKey() { return this.src.read.key?.() ?? null; }
  slice(a = 0, b = this.size, type = "") {
    const n = this.size;
    const s = Math.min(n, Math.max(0, a < 0 ? n + a : a)), e = Math.min(n, Math.max(s, b < 0 ? n + b : b));
    const f = new RangeFile({ name: this.name, type: type || this.type }, { src: this.src, start: this.start + s, end: this.start + e });
    return f;
  }
  async bytes() { return readRange(this.src, this.start, this.end); }
  async arrayBuffer() { const b = await this.bytes(); return b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer; }
  async text() { return new TextDecoder().decode(await this.bytes()); }
  stream() {
    const me = this;
    let at = me.start;
    return new ReadableStream({
      async pull(c) {
        if (at >= me.end) return c.close();
        const to = Math.min(me.end, at + BLOCK * 4);
        c.enqueue(await readRange(me.src, at, to));
        at = to;
      },
    });
  }
  // the whole file as a real Blob (to keep it on this device)
  async blob() { const parts = []; for (let at = this.start; at < this.end; at += BLOCK * 8) parts.push(await readRange(this.src, at, Math.min(this.end, at + BLOCK * 8))); return new Blob(parts, { type: this.type }); }
}

async function block(src, i) {
  if (src.cache.has(i)) { const b = src.cache.get(i); src.cache.delete(i); src.cache.set(i, b); return b; }
  if (src.waits.has(i)) return src.waits.get(i);
  const p = (async () => {
    const start = i * BLOCK, end = Math.min(src.size, start + BLOCK);
    const b = await src.read(start, end);
    if (b.length !== end - start) throw new Error("The file was cut short");
    src.cache.set(i, b);
    while (src.cache.size > CACHE) src.cache.delete(src.cache.keys().next().value);
    return b;
  })();
  src.waits.set(i, p);
  try { return await p; } finally { src.waits.delete(i); }
}
export async function readRange(src, start, end) {
  if (end <= start) return new Uint8Array(0);
  const first = Math.floor(start / BLOCK), last = Math.floor((end - 1) / BLOCK);
  const blocks = await Promise.all(Array.from({ length: last - first + 1 }, (_, k) => block(src, first + k)));
  if (blocks.length === 1) return blocks[0].subarray(start - first * BLOCK, end - first * BLOCK);
  const out = new Uint8Array(end - start);
  let o = 0;
  blocks.forEach((b, k) => {
    const bs = (first + k) * BLOCK, s = Math.max(start, bs) - bs, e = Math.min(end, bs + b.length) - bs;
    out.set(b.subarray(s, e), o); o += e - s;
  });
  return out;
}

// A locked file's plain bytes [start, end), read from the locked pieces
function sealedReader(read, key, size) {
  const keys = Array.isArray(key) ? key.filter(Boolean) : [key];
  let found = keys.length === 1 ? keys[0] : null;
  const openWith = async (bytes) => {
    if (found) return openSealed(found, bytes);
    for (const k of keys) { try { const out = await openSealed(k, bytes); found = k; return out; } catch { /* another key's */ } }
    throw new Error("This book's file couldn't be opened with the notes' keys");
  };
  const pieces = new Map();
  const piece = async (i) => {
    if (pieces.has(i)) return pieces.get(i);
    const p = (async () => {
      const plain = Math.min(SEALED_PIECE, size - i * SEALED_PIECE);
      const at = i * (SEALED_PIECE + SEAL_EXTRA);
      return openWith(await read(at, at + plain + SEAL_EXTRA));
    })();
    pieces.set(i, p);
    while (pieces.size > 8) pieces.delete(pieces.keys().next().value);
    try { return await p; } catch (e) { pieces.delete(i); throw e; }
  };
  const reader = async (start, end) => {
    const out = new Uint8Array(end - start);
    for (let i = Math.floor(start / SEALED_PIECE); i * SEALED_PIECE < end; i++) {
      const b = await piece(i), ps = i * SEALED_PIECE;
      const s = Math.max(start, ps) - ps, e = Math.min(end, ps + b.length) - ps;
      out.set(b.subarray(s, e), ps + s - start);
    }
    return out;
  };
  return Object.assign(reader, { key: () => found });
}

// A whole blob, locked piece by piece the way sealedReader reads it (seal: crypto.js seal)
export async function sealPieces(seal, key, blob, onProgress = null) {
  const parts = [];
  for (let at = 0; at < blob.size; at += SEALED_PIECE) {
    parts.push(await seal(key, new Uint8Array(await blob.slice(at, at + SEALED_PIECE).arrayBuffer())));
    onProgress?.(Math.min(1, (at + SEALED_PIECE) / blob.size));
  }
  return new Blob(parts, { type: "application/octet-stream" });
}

// A reader of a URL's bytes by range (the server's books and folders). headers: the sign-in.
// (as: is this answer still of the file as it was when it was opened? One locked meanwhile is another one)
export function urlReader(url, headers = () => ({}), as = null) {
  return async (start, end) => {
    const res = await fetch(url, { headers: { ...headers(), range: `bytes=${start}-${end - 1}` }, cache: "no-store" });
    if (!res.ok) throw Object.assign(new Error(res.status === 404 ? "The file isn't on the server any more" : "The file couldn't be read"), { status: res.status });
    // (a page in the server's place, as a Wi-Fi's sign-in: never taken for the book)
    if (/^text\/html/i.test(res.headers?.get?.("content-type") ?? "")) throw new Error("The file couldn't be read");
    if (as && !as(res)) throw Object.assign(new Error("The file changed while it was read"), { changed: true });
    const b = new Uint8Array(await res.arrayBuffer());
    // a server that ignores ranges sends the whole file: the part that was asked for is cut out of it
    return res.status === 206 ? b : b.subarray(start, end);
  };
}
