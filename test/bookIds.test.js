// (found while merging 0.1.24's books with hard1) bookOf and bookIds share one pattern. bookOf left its place in the
// text behind, so the next bookIds started there and missed the book: an encrypted note went to the server naming no
// book (its file was let go of a day later), and this device's copies of books were cleared as if unused.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
const B = await import(new URL(`file://${path.resolve(import.meta.dirname, "../src/lib/books.js")}`).href);

test("bookIds finds a note's book whatever bookOf read before it", () => {
  const a = B.bookBody({ file: "11111111-2222-4333-8444-555555555555", kind: "pdf", size: 2621440 });
  const b = B.bookBody({ file: "66666666-7777-4888-9999-000000000000", kind: "epub", size: 31 });
  assert.equal(B.bookOf(a).file, "11111111-2222-4333-8444-555555555555");
  assert.deepEqual(B.bookIds(b), ["66666666-7777-4888-9999-000000000000"]);
  assert.deepEqual(B.bookIds(a), ["11111111-2222-4333-8444-555555555555"]);
  assert.equal(B.bookOf(b).file, "66666666-7777-4888-9999-000000000000");
  assert.equal(B.bookOf(a).kind, "pdf");
  assert.equal(B.bookOf(b).size, 31);
});
