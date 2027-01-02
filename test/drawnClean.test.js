import test from "node:test";
import assert from "node:assert/strict";
import { cleanCss, opensOut, staysHere } from "../src/lib/drawnClean.js";

const X = "https://elsewhere.invalid/x.png";

test("a diagram keeps only addresses inside itself", () => {
  assert.ok(staysHere("#arrow") && staysHere("data:image/png;base64,AA=="));
  for (const url of [X, "//elsewhere.invalid/x", "x.png", "data:text/html,x"]) assert.ok(!staysHere(url), url);
  assert.ok(opensOut(X) && opensOut("mailto:a@b.invalid"));
  for (const url of ["javascript:void 0", "data:text/html,x", "/api/x"]) assert.ok(!opensOut(url), url);
});

test("a diagram's CSS fetches nothing", () => {
  const own = '#a .m{marker-end:url(#end);fill:url("#g");}';
  assert.equal(cleanCss(own), own);
  for (const css of [`a{background:url(${X})}`, `a{cursor:URL( '${X}' ),auto}`, `@import "${X}";`, `a{background:image-set("${X}" 1x)}`, `a{background:u\\72l(${X})}`])
    assert.ok(!cleanCss(css).includes("elsewhere"), css);
});
