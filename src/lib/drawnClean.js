// A drawn diagram is the note's own words turned into a page: before it is put in, whatever would fetch something from
// outside or take Notes somewhere else is taken out. A note may come from anyone.

// an address that stays in the page: a place in the drawing, or a picture carried in it
export const staysHere = (url) => /^\s*(#|data:image\/)/i.test(url);
// a link a press may follow (in its own tab)
export const opensOut = (url) => /^\s*(#|https?:|mailto:)/i.test(url);
// CSS that fetches nothing, as it is; any other is left out whole. (Read with its escapes undone, so no spelling of url()
// is passed over; and never mended, as what's left could come together as another address.)
export function cleanCss(css) {
  const plain = String(css).replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi, (m, hex, ch) => (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : ch));
  return /@import|(?:image-set|image|src)\(|url\((?!\s*["']?(?:#|data:image\/))/i.test(plain) ? "" : String(css);
}

// Every piece of markup DOMPurify lets through here goes by these rules too: Mermaid cleans each label with this same
// DOMPurify, and the finished drawing goes through once more. sheet: what is kept of a style sheet.
const guarded = new WeakSet();
let sheet = cleanCss;
export function guard(DOMPurify) {
  if (guarded.has(DOMPurify)) return DOMPurify;
  guarded.add(DOMPurify);
  DOMPurify.addHook("uponSanitizeElement", (node, data) => { if (data.tagName === "style") node.textContent = sheet(node.textContent); });
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    for (const { name, value } of [...node.attributes]) {
      if (name === "href" || name === "xlink:href") {
        if (!(node.localName === "a" ? opensOut : staysHere)(value)) node.removeAttribute(name);
        // (a link's address is a plain href: what Notes does with a tapped link looks for that one)
        else if (node.localName === "a" && name !== "href") { node.removeAttribute(name); node.setAttribute("href", value); }
      }
      else if (["src", "poster", "background"].includes(name) ? !staysHere(value) : name === "srcset" || cleanCss(value) !== value) node.removeAttribute(name);
    }
    if (node.localName === "a" && node.attributes.length) { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer"); }
  });
  return DOMPurify;
}
export function cleanSvg(DOMPurify, svg, rules = cleanCss) {
  sheet = rules;
  try { return guard(DOMPurify).sanitize(svg, { ADD_TAGS: ["foreignobject"], ADD_ATTR: ["dominant-baseline", "target"], HTML_INTEGRATION_POINTS: { foreignobject: true }, FORBID_TAGS: ["video", "audio", "form", "input", "button"] }); }
  finally { sheet = cleanCss; }
}
