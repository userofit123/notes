import test from "node:test";
import assert from "node:assert/strict";
import { clockOf, fullOf } from "../src/lib/when.js";

// (audit C-24) one clock and one full date everywhere, in the device's own way of writing them
test("the clock and the full date follow the device's own format", () => {
  const at = new Date(2026, 11, 29, 21, 59).getTime();
  assert.equal(clockOf(at), new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
  assert.equal(fullOf(at), new Date(at).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
  assert.equal(fullOf(0), "");
});
