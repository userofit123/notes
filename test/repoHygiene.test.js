// (R's rules for the repo) No network address but this computer's own and the ones set aside for documentation, and no
// text that hints at whose it is (nothing in Hebrew). The server's own lists of address ranges are named one by one.
// Failed on hard1 ac471af (addresses in test/auth.test.js and test/security.test.js, Hebrew in the 0.1.22 fixture).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter((f) => f && !/(^|\/)package-lock\.json$/.test(f));
const text = (f) => { try { const b = fs.readFileSync(path.join(root, f)); return b.includes(0) ? null : b.toString("utf8"); } catch { return null; } };
// documentation (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24), this computer (127/8) and "any" (0.0.0.0)
const fine = (ip) => /^(127\.|0\.0\.0\.0$|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(ip);
// what the server checks addresses against (server/hosts.js: the home network; server/net.js: where it never fetches)
const q = (...parts) => parts.join("."); // (so this list is no address written out itself)
const RANGES = { "server/hosts.js": [q(10, 0, 0, 0), q(172, 16, 0, 0), q(192, 168, 0, 0), q(100, 64, 0, 0), q(169, 254, 0, 0)], "server/net.js": [q(169, 254, 0, 0), q(169, 254, 169, 254), q(100, 100, 100, 200)] };

test("no network address written out but this computer's and documentation ones", () => {
  const found = [];
  for (const f of files) {
    const s = text(f); if (s === null) continue;
    for (const m of s.matchAll(/(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])/g)) if (!fine(m[0]) && !(RANGES[f] ?? []).includes(m[0])) found.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(found, []);
});

test("no Hebrew anywhere", () => {
  const found = files.filter((f) => /[\u0590-\u05FF]/.test(text(f) ?? ""));
  assert.deepEqual(found, []);
});
