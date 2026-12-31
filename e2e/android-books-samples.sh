#!/bin/bash
# The books for e2e/android-books.cjs, in $1 (made here, no downloads): Books/ holds one of each kind R asked to be able
# to pick (and an EPUB, a PDF and a Markdown file beside them), Big/ one EPUB over 32 MB. Kindle books come from
# calibre's ebook-convert (MOBI for .azw, KF8 for .azw3 and .kf8), the CB7 from 7-Zip.
set -e
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"; HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; mkdir -p "$OUT/Books" "$OUT/Big" "$OUT/Big2"
node "$HERE/book-samples.cjs" "$T" > /dev/null
B="$OUT/Books"
cp "$T/The Mill on the River.epub" "$B/Book.epub"
cp "$T/The Sample Document.pdf" "$B/Paper.pdf"
cp "$T/The Mill on the River.fb2" "$B/Tale.fb2"
cp "$T/Zipped Mill.fb2.zip" "$B/Tale.fb2.zip"
cp "$T/Zipped Mill.fb2.zip" "$B/Zip.fbz"
cp "$T/Web Book.htmlz" "$B/Web.htmlz"
cp "$T/Plain Text Book.txtz" "$B/Text.txtz"
cp "$T/Page Pictures.xtc" "$B/Pages.xtc"
printf '# Reading list\n\nWords of the list.\n' > "$B/List.md"
python3 -c "import zlib,struct,sys
def ch(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d))
raw=b''.join(b'\\x00'+b'\\x80\\x80\\x80'*8 for _ in range(8))
open(sys.argv[1],'wb').write(b'\\x89PNG\\r\\n\\x1a\\n'+ch(b'IHDR',struct.pack('>IIBBBBB',8,8,8,2,0,0,0))+ch(b'IDAT',zlib.compress(raw))+ch(b'IEND',b''))" "$B/Photo.png"
# Kindle: MOBI (old) and KF8
QT_QPA_PLATFORM=offscreen ebook-convert "$T/The Mill on the River.epub" "$T/k.mobi" --mobi-file-type old > /dev/null 2>&1
QT_QPA_PLATFORM=offscreen ebook-convert "$T/The Mill on the River.epub" "$T/k.azw3" > /dev/null 2>&1
cp "$T/k.mobi" "$B/Old.azw"; cp "$T/k.azw3" "$B/Kindle.azw3"; cp "$T/k.azw3" "$B/Kf.kf8"
# a comic in a 7z archive, from the CBZ's pages
mkdir "$T/cb" && (cd "$T/cb" && python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall('.')" "$T/Picture Story.cbz" && 7z a -t7z "$B/Comic.cb7" page*.png > /dev/null)
python3 - "$T" "$B" "$OUT/Big" "$OUT/Big2" <<'EOF'
import sys, struct, zipfile, os, random
T, B, BIG, BIG2 = sys.argv[1:5]
# an Xteink book with grey pages (XTCH: XTH pages, two bit planes, columns from the right, 8 pixels down a byte)
W, H, N = 120, 160, 3
def page(i):
    a, c = bytearray((W * H + 7) // 8), bytearray((W * H + 7) // 8)
    k = 0
    for x in range(W - 1, -1, -1):
        for y in range(H):
            lvl = 3 if 20 + i * 30 <= y < 40 + i * 30 else (2 if x < 20 else 0)
            if lvl & 2: a[k >> 3] |= 0x80 >> (k & 7)
            if lvl & 1: c[k >> 3] |= 0x80 >> (k & 7)
            k += 1
    return b"XTH\0" + struct.pack("<HH", W, H) + bytes(14) + bytes(a) + bytes(c)
pages = [page(i) for i in range(N)]
meta_at, index_at = 56, 56 + 256
data_at = index_at + N * 16
h = bytearray(56); h[0:4] = b"XTCH"; struct.pack_into("<HH", h, 4, 1, N); h[9] = 1
struct.pack_into("<QQQ", h, 0x10, meta_at, index_at, data_at)
meta = bytearray(256); meta[0:9] = b"Grey Book"; meta[0x80:0x89] = b"A. Sample"
ix, at = bytearray(), data_at
for p in pages: ix += struct.pack("<QIHH", at, len(p), W, H); at += len(p)
open(os.path.join(B, "Grey.xtch"), "wb").write(bytes(h) + bytes(meta) + bytes(ix) + b"".join(pages))
# an EPUB over 32 MB, with a title of its own (33 MB of stored bytes nobody reads)
src = zipfile.ZipFile(os.path.join(B, "Book.epub"))
with zipfile.ZipFile(os.path.join(BIG, "Big Book.epub"), "w", zipfile.ZIP_STORED) as z:
    for i in src.infolist():
        d = src.read(i.filename)
        if i.filename.endswith(".opf"): d = d.replace(b"The Mill on the River</dc:title>", b"The Big Book</dc:title>")
        z.writestr(zipfile.ZipInfo(i.filename, i.date_time), d)
    z.writestr("OEBPS/filler.bin", random.Random(1).randbytes(33 * 1024 * 1024))
# another, for Import a folder (a title of its own, so it can't be taken for the first)
with zipfile.ZipFile(os.path.join(BIG2, "Big Two.epub"), "w", zipfile.ZIP_STORED) as z:
    for i in src.infolist():
        d = src.read(i.filename)
        if i.filename.endswith(".opf"): d = d.replace(b"The Mill on the River</dc:title>", b"The Big Two</dc:title>")
        z.writestr(zipfile.ZipInfo(i.filename, i.date_time), d)
    z.writestr("OEBPS/filler.bin", random.Random(2).randbytes(33 * 1024 * 1024))
EOF
rm -rf "$T"
ls -l "$OUT/Books" "$OUT/Big" "$OUT/Big2"
[ -f "$OUT/Books/Comic.cb7" ] && [ -f "$OUT/Books/Kindle.azw3" ] && [ -f "$OUT/Books/Old.azw" ] || { echo "a sample is missing"; exit 1; }
