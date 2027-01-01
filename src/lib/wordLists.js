import { nestLists } from "./nestLists.js";

// Word puts a list on the clipboard as ordinary paragraphs: each says its list and level in its style ("mso-list: l0
// level2 lfo1") and starts with its mark as typed text, in a span to be left out. Here they become lists in lists.
const LIST = /mso-list:\s*(l\d+)\s+level(\d+)/i, SKIP = /mso-list:\s*ignore/i;
const listOf = (p) => (p?.localName === "p" ? LIST.exec(p.getAttribute("style") ?? "") : null);
// A mark that counts: "1." "a)" "(iv)" "2.1." "3"; anything else (·, o, §, –) is a bullet
export const counts = (mark) => /^([(（]?[\p{L}\p{N}.]+[.)）、]|\d+)$/u.test(mark);
function item(p) {
  const [, of, level] = listOf(p), span = [...p.querySelectorAll("span")].find((s) => SKIP.test(s.getAttribute("style") ?? ""));
  const mark = span?.textContent.trim() ?? "";
  span?.remove();
  return { of, depth: Number(level) - 1, list: counts(mark) ? "ol" : "ul", n: Number(/(\d+)\D*$/.exec(mark)?.[1] ?? 1), html: p.innerHTML };
}
export function wordLists(doc) {
  for (const first of doc.querySelectorAll("p[style*=mso-list i]")) {
    if (!first.isConnected || !listOf(first)) continue;
    const run = [first];
    while (listOf(run.at(-1).nextElementSibling)) run.push(run.at(-1).nextElementSibling);
    const box = doc.createElement("div");
    box.innerHTML = nestLists(run.map(item), { open: (i) => (i.list === "ol" && i.n !== 1 ? `<ol start="${i.n}">` : `<${i.list}>`), close: (i) => `</${i.list}>`, start: () => "<li>", end: () => "</li>", body: (i) => `<p>${i.html}</p>` });
    first.before(...box.childNodes);
    for (const p of run) p.remove();
  }
}
