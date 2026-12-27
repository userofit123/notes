// Where a textarea's caret is on screen (for a list that opens by the cursor in a Markdown note): a hidden copy of the
// textarea, with the same font, width and padding, holds the text up to the caret and a marker; the marker's place,
// less the textarea's scroll, is the caret's.
const COPY = ["boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "textTransform", "wordSpacing", "tabSize", "direction", "textAlign", "unicodeBidi"];
export function caretRect(el, at = el.selectionStart) {
  const cs = getComputedStyle(el), box = el.getBoundingClientRect();
  const m = document.createElement("div");
  for (const k of COPY) m.style[k] = cs[k];
  Object.assign(m.style, { position: "fixed", top: `${box.top}px`, left: `${box.left}px`, visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word", overflow: "hidden", height: "auto" });
  m.textContent = el.value.slice(0, at);
  const mark = document.createElement("span"); mark.textContent = el.value.slice(at, at + 1) || "\u200b"; m.appendChild(mark);
  document.body.appendChild(m);
  const r = mark.getBoundingClientRect(); m.remove();
  const top = r.top - el.scrollTop, line = parseFloat(cs.lineHeight) || r.height;
  return { left: r.left - el.scrollLeft, top, bottom: top + line, width: 0, height: line };
}
