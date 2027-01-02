// The reader's own package is guarded as it is built (vite.config.js, foliateGuards): a book resized or closed while its
// page loads throws nothing. In development too, where a package packed beforehand would go past the guards.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { resolveConfig } from "vite";

test("the book reader's guards are in, built and in development", async () => {
  const file = new URL("../node_modules/foliate-js/paginator.js", import.meta.url).pathname;
  for (const command of ["build", "serve"]) {
    const c = await resolveConfig({ logLevel: "silent" }, command), guards = c.plugins.find((p) => p.name === "foliate-guards");
    assert.match(guards.transform(fs.readFileSync(file, "utf8"), command === "serve" ? file + "?v=1" : file).code, /if \(!el\) return/);
    if (command === "serve") assert.ok(c.optimizeDeps.exclude.includes("foliate-js"));
  }
});
