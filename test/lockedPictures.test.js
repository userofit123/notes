import test from "node:test";
import assert from "node:assert/strict";
// A picture's address on the page is let go when Notes locks, also for one already taken out of its locked note
const { loadStore } = await import("./lib-store.js");
const S = await loadStore();
await S.ensureNotebook();

test("locking frees the address of a picture that was taken out of a locked note", async () => {
  const out = "11111111-1111-4111-8111-111111111111", kept = "22222222-2222-4222-8222-222222222222";
  for (const id of [out, kept]) await S.putPicture(id, new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }));
  S.addNote({ title: "open", body: `![k](note-image:${kept})` });
  const n = S.noteById(S.addNote({ title: "private", body: `![o](note-image:${out})` }));
  n.enc = 1;
  assert.ok(await S.pictureUrl(out) && await S.pictureUrl(kept));
  n.body = "";
  dispatchEvent(new Event("notes:relock"));
  assert.equal(S.pictureNow(out), null);
  assert.ok(S.pictureNow(kept), "an unlocked note's picture stays");
});
