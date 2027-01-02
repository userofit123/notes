import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cleanCss, opensOut, staysHere } from "../src/lib/drawnClean.js";

const X = "https://elsewhere.invalid/x.png";

test("a diagram keeps only addresses inside itself", () => {
  assert.ok(staysHere("#arrow") && staysHere("data:image/png;base64,AA=="));
  for (const url of [X, "//elsewhere.invalid/x", "x.png", "data:text/html,x"]) assert.ok(!staysHere(url), url);
  assert.ok(opensOut(X) && opensOut("mailto:a@b.invalid"));
  for (const url of ["javascript:void 0", "data:text/html,x", "/api/x"]) assert.ok(!opensOut(url), url);
});

test("a diagram's CSS fetches nothing", () => {
  for (const own of ['#a .m{marker-end:url(#end);fill:url("#g");}', "#a{background:url(data:image/png;base64,AA==)}", "#a .image (b){fill:red}"]) assert.equal(cleanCss(own), own);
  for (const css of [`a{background:url(${X})}`, `a{cursor:URL( '${X}' ),auto}`, `@import "${X}";`, `a{background:image-set("${X}" 1x)}`, `a{background:u\\72l(${X})}`, `a{background:\\000075 rl(${X})}`, `a{background:url(\\68 ttps://elsewhere.invalid/x)}`])
    assert.equal(cleanCss(css), "", css);
});

test("CSS that would fetch is left out whole, so what's left can't become another address", () => {
  assert.equal(cleanCss(`a{fill:red;background:url(${X})\\75rl(${X})}`), "");
  assert.equal(cleanCss(`a{background:u url(${X})rl(${X})}`), "");
});

test("Mermaid cleans its labels with Notes' own DOMPurify, never a copy of its own", () => {
  const all = Object.keys(JSON.parse(fs.readFileSync(new URL("../package-lock.json", import.meta.url), "utf8")).packages);
  assert.deepEqual(all.filter((k) => k.endsWith("node_modules/dompurify")), ["node_modules/dompurify"]);
});
