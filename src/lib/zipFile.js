// A .zip made of Blobs, for a backup with books (core/backup.js). Nothing is packed (books already are) and nothing is
// gathered in memory: each file is read through once for its checksum, and the .zip is the Blobs themselves with their
// headers between them, which the browser keeps on the disk. Past 4 GB or 65,535 files it says so the way every unzip
// program knows (zip64).
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const PIECE = 4 * 1024 * 1024, BIG = 0xffffffff;
async function crcOf(blob) {
  let c = BIG;
  for (let at = 0; at < blob.size; at += PIECE) for (const b of new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer())) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ BIG) >>> 0;
}
// fields: [bytes, value]…, written one after the other, lowest byte first
function head(...fields) {
  const v = new DataView(new ArrayBuffer(fields.reduce((n, [size]) => n + size, 0)));
  let at = 0;
  for (const [size, x] of fields) { if (size === 2) v.setUint16(at, x, true); else if (size === 4) v.setUint32(at, x, true); else v.setBigUint64(at, BigInt(x), true); at += size; }
  return v.buffer;
}
// Files are added one at a time; done() gives the .zip
export function zipFile(date = new Date()) {
  const parts = [], list = [];
  let size = 0;
  const put = (...p) => { for (const x of p) { parts.push(x); size += x.size ?? x.byteLength; } };
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1), day = ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return {
    async add(path, blob) {
      const name = new TextEncoder().encode(path), crc = await crcOf(blob), at = size;
      if (blob.size >= BIG) throw new Error("too big for one file");
      // (0x800: the name is UTF-8)
      const same = [[2, 0x800], [2, 0], [2, time], [2, day], [4, crc], [4, blob.size], [4, blob.size], [2, name.length]];
      put(head([4, 0x04034b50], [2, 20], ...same, [2, 0]), name, blob);
      list.push({ name, same, at });
    },
    done() {
      const start = size;
      for (const { name, same, at } of list) {
        const far = at >= BIG;
        put(head([4, 0x02014b50], [2, 45], [2, far ? 45 : 20], ...same, [2, far ? 12 : 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, far ? BIG : at]), name, ...(far ? [head([2, 1], [2, 8], [8, at])] : []));
      }
      const end = size, n = list.length, many = n >= 0xffff || start >= BIG || end - start >= BIG;
      if (many) put(head([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, n], [8, n], [8, end - start], [8, start]), head([4, 0x07064b50], [4, 0], [8, end], [4, 1]));
      put(head([4, 0x06054b50], [2, 0], [2, 0], [2, Math.min(n, 0xffff)], [2, Math.min(n, 0xffff)], [4, Math.min(end - start, BIG)], [4, Math.min(start, BIG)], [2, 0]));
      return new Blob(parts, { type: "application/zip" });
    },
  };
}
