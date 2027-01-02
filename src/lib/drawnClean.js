// A drawn diagram is the note's own words turned into a page: before it is put in, whatever would fetch something from
// outside or take Notes somewhere else is taken out. A note may come from anyone.

// an address that stays in the page: a place in the drawing, or a picture carried in it
export const staysHere = (url) => /^\s*(#|data:image\/)/i.test(url);
// a link a press may follow (in its own tab)
export const opensOut = (url) => /^\s*(#|https?:|mailto:)/i.test(url);
// CSS with nothing left to fetch. (Read with its escapes undone, so no spelling of url() is passed over.)
export function cleanCss(css) {
  const plain = String(css).replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi, (m, hex, ch) => (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : ch));
  const fetches = /@import[^;}]*;?|(?:-webkit-)?image-set\([^;}]*|url\((?!\s*["']?(?:#|data:))[^)]*\)?/gi;
  return fetches.test(plain) ? plain.replace(fetches, "none") : String(css);
}

// Every piece of markup DOMPurify lets through here goes by these rules too: Mermaid cleans each label with this same
// DOMPurify before it builds it (so nothing is fetched while it measures), and the finished drawing goes through once more.
const guarded = new WeakSet();
export function guard(DOMPurify) {
  if (guarded.has(DOMPurify)) return DOMPurify;
  guarded.add(DOMPurify);
  DOMPurify.addHook("uponSanitizeElement", (node, data) => { if (data.tagName === "style") node.textContent = cleanCss(node.textContent); });
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    for (const { name, value } of [...node.attributes]) {
      if (name === "href" || name === "xlink:href") { if (!(node.localName === "a" ? opensOut : staysHere)(value)) node.removeAttribute(name); }
      else if (["src", "poster", "background"].includes(name) ? !staysHere(value) : name === "srcset" || cleanCss(value) !== value) node.removeAttribute(name);
    }
    if (node.localName === "a" && node.attributes.length) { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer"); }
  });
  return DOMPurify;
}
export const cleanSvg = (DOMPurify, svg) => guard(DOMPurify).sanitize(svg, { ADD_TAGS: ["foreignobject"], ADD_ATTR: ["dominant-baseline", "target"], HTML_INTEGRATION_POINTS: { foreignobject: true }, FORBID_TAGS: ["video", "audio", "form", "input", "button"] });
