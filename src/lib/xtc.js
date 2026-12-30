// (R) Xteink books (XTC, XTCH): a page picture per page, made for the Xteink X4 e-paper reader and the firmware written
// for it. There's no official description of the format; this follows the one the community keeps (xtctool's
// XTC-XTG-XTH-XTCH.md and a public write-up), checked against files the community's tools make:
//   header (56 bytes, little-endian): "XTC\0" or "XTCH", version, page count, reading direction (0 left to right,
//   1 right to left, 2 top to bottom), has metadata / thumbnails / chapters, current page, then the offsets (8 bytes
//   each) of the metadata, the page index, the page data, the thumbnails and the chapters.
//   page index: 16 bytes a page: offset (8), size (4), width (2), height (2)
//   metadata (256 bytes): title (128), author (64), publisher (32), language (16), time (4), cover page (2), chapters (2)
//   chapter (96 bytes): name (80), first page (2), last page (2)
//   page: "XTG\0" (1 bit a pixel, rows top to bottom, leftmost pixel in the highest bit) or "XTH\0" (4 greys, two bit
//   planes, columns from the right, 8 pixels down a byte), 22 bytes of header, then the pixels.
// Only reading here (no page, no network): read(start, end) gives the bytes, as core/rangeFile.js does.

const u16 = (b, at) => b[at] | (b[at + 1] << 8);
const u32 = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + b[at + 3] * 0x1000000;
const u64 = (b, at) => u32(b, at) + u32(b, at + 4) * 0x100000000;
const str = (b, at, n) => { const s = b.subarray(at, at + n), z = s.indexOf(0); return new TextDecoder().decode(z < 0 ? s : s.subarray(0, z)).trim(); };

export async function openXtc(read, size) {
  const h = await read(0, 56);
  const mark = String.fromCharCode(h[0], h[1], h[2], h[3]);
  if (mark !== "XTC\0" && mark !== "XTCH") throw new Error("Not an Xteink book");
  const pages = u16(h, 6), dir = h[8], hasMeta = h[9] === 1, hasChapters = h[11] === 1;
  const metaAt = u64(h, 0x10), indexAt = u64(h, 0x18), chapterAt = u64(h, 0x30);
  if (!pages || indexAt + pages * 16 > size) throw new Error("This Xteink book is damaged");
  const ix = await read(indexAt, indexAt + pages * 16);
  const list = Array.from({ length: pages }, (_, i) => ({ at: u64(ix, i * 16), size: u32(ix, i * 16 + 8), width: u16(ix, i * 16 + 12), height: u16(ix, i * 16 + 14) }));
  const meta = { title: "", author: "", publisher: "", language: "", cover: 0, chapters: 0 };
  if (hasMeta && metaAt && metaAt + 256 <= size) {
    const m = await read(metaAt, metaAt + 256);
    Object.assign(meta, { title: str(m, 0, 128), author: str(m, 0x80, 64), publisher: str(m, 0xc0, 32), language: str(m, 0xe0, 16) });
    const cover = u16(m, 0xf4);
    meta.cover = cover === 0xffff || cover >= pages ? 0 : cover;
    meta.chapters = u16(m, 0xf6);
  }
  // chapters: where the header says, else (older files) right after the metadata
  const chapters = [];
  const at = chapterAt || (hasMeta && metaAt ? metaAt + 256 : 0);
  const count = Math.min(meta.chapters || 0, 2000);
  if ((hasChapters || count) && at && count && at + count * 96 <= size) {
    const c = await read(at, at + count * 96);
    for (let i = 0; i < count; i++) {
      const name = str(c, i * 96, 80), first = u16(c, i * 96 + 0x50);
      if (name && first < pages) chapters.push({ label: name, page: first });
    }
  }
  return {
    mark, pages: list, dir: dir === 1 ? "rtl" : "ltr", vertical: dir === 2, meta, chapters,
    // a page's pixels as grey levels 0 (black) to 255 (white), one byte a pixel, rows top to bottom
    async grey(i) {
      const p = list[i];
      const b = await read(p.at, p.at + p.size);
      return decodePage(b);
    },
  };
}

// One page (its 22-byte header and pixels) as { width, height, grey: Uint8Array }
export function decodePage(b) {
  const mark = String.fromCharCode(b[0], b[1], b[2], b[3]);
  const width = u16(b, 4), height = u16(b, 6), px = b.subarray(22);
  const grey = new Uint8Array(width * height);
  if (mark === "XTG\0") {
    const row = (width + 7) >> 3;
    let ones = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const bit = (px[y * row + (x >> 3)] >> (7 - (x & 7))) & 1;
      grey[y * width + x] = bit; ones += bit;
    }
    // Which bit is white isn't agreed between the write-ups: a page is mostly paper, so the bit most pixels have is white.
    const white = ones * 2 >= width * height ? 1 : 0;
    for (let i = 0; i < grey.length; i++) grey[i] = grey[i] === white ? 255 : 0;
  } else if (mark === "XTH\0") {
    const plane = (width * height + 7) >> 3, a = px.subarray(0, plane), c = px.subarray(plane, plane * 2);
    // the 4 levels: 0 white, 1 dark grey, 2 light grey, 3 black (1 and 2 swapped, as the reader's screen has them)
    const LEVEL = [255, 85, 170, 0];
    for (let x = width - 1, k = 0; x >= 0; x--) for (let y = 0; y < height; y++, k++) {
      const bit1 = (a[k >> 3] >> (7 - (k & 7))) & 1, bit2 = (c[k >> 3] >> (7 - (k & 7))) & 1;
      grey[y * width + x] = LEVEL[(bit1 << 1) | bit2];
    }
  } else throw new Error("This Xteink page can't be read");
  return { width, height, grey };
}
