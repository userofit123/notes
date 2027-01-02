// A long list's rows in blocks (src/lib/rowBlocks.js): every row once and in order, and a change touches few blocks.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rowBlocks } from "../src/lib/rowBlocks.js";

const note = (at) => ({ id: randomUUID(), at });
const rowsOf = (notes, pinned = 0) => [...(pinned ? [{ key: "h-Pinned", head: "Pinned" }] : []),
  ...notes.flatMap((n, i) => [...(pinned && i === pinned ? [{ key: "h-Notes", head: "Notes" }] : []), { key: n.id, n, ver: n.at, pinSec: i < pinned }])];
const flat = (blocks) => blocks.flatMap((b) => (b.head ? [b.key] : b.rows.map((r) => r.key)));
const drawnAgain = (now, was) => { const old = new Set(was.map((b) => b.rows)); return now.filter((b) => b.rows && !old.has(b.rows)).length; };

test("every row is there once, in order, in blocks that are neither tiny nor huge", () => {
  const rows = rowsOf(Array.from({ length: 5000 }, (_, i) => note(i)), 7), blocks = rowBlocks(rows);
  assert.deepEqual(flat(blocks), rows.map((r) => r.key));
  assert.equal(new Set(blocks.map((b) => b.key)).size, blocks.length);
  assert.ok(blocks.every((b) => b.head || b.rows.length <= 40));
  assert.ok(blocks.length < 400, `${blocks.length} blocks`);
  for (const b of blocks) assert.equal(rows[b.at].key, b.key);
});

test("a heading is never inside a block", () => {
  const blocks = rowBlocks(rowsOf([note(1), note(2), note(3)], 1));
  assert.deepEqual(blocks.map((b) => b.head ?? b.rows.length), ["Pinned", 1, "Notes", 2]);
});

test("nothing changed: no block is drawn again", () => {
  const notes = Array.from({ length: 1000 }, (_, i) => note(i)), was = rowBlocks(rowsOf(notes));
  assert.equal(drawnAgain(rowBlocks(rowsOf(notes), was), was), 0);
});

test("a note that is added, deleted, moved to the top or edited leaves the blocks far from it as they are", () => {
  for (let round = 0; round < 20; round++) {
    const notes = Array.from({ length: 5000 }, (_, i) => note(i)), was = rowBlocks(rowsOf(notes)), i = 2500 + round;
    const without = notes.filter((_, k) => k !== i);
    for (const [what, next] of [["added", [note(-1), ...notes]], ["deleted", without], ["moved", [notes[i], ...without]]]) {
      const now = rowBlocks(rowsOf(next), was);
      assert.deepEqual(flat(now), next.map((n) => n.id));
      assert.ok(drawnAgain(now, was) <= 25, `${what}: ${drawnAgain(now, was)} blocks drawn again`);
    }
    notes[i].at = 99999; // the same note, edited where it is
    assert.equal(drawnAgain(rowBlocks(rowsOf(notes), was), was), 1);
  }
});
