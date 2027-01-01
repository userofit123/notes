// Search inside a book: a chapter's text is matched as notes are searched (lib/fold.js), whatever the book's language.
import { finder } from "./fold.js";

const AROUND = 50; // letters shown before and after a match
const HIDDEN = /\p{Cf}/gu; // soft hyphens and the like: passed over
const spaces = (s) => s.replace(/\s+/g, " ");

// strs: the chapter's pieces of text, in order. → [{ at: [first piece, from, last piece, to], pre, match, post }]
export function bookPlaces(strs, query) {
  let text = "";
  const at = []; // where each letter of text is: [piece, from, to]
  strs.forEach((s, i) => {
    let o = 0;
    for (const ch of s) {
      const from = o;
      o += ch.length;
      // (a run of spaces and line ends in the book's file is one space on the page)
      const space = /\s/.test(ch);
      if (ch.match(HIDDEN) || (space && text.endsWith(" "))) continue;
      text += space ? " " : ch;
      for (let k = 0; k < ch.length; k++) at.push([i, from, o]);
    }
  });
  return finder(text)(spaces(query.replace(HIDDEN, ""))).map(([a, z]) => {
    const [first, from] = at[a], [last, , to] = at[z - 1];
    const pre = spaces(strs[first].slice(0, from)).trimStart(), post = spaces(strs[last].slice(to)).trimEnd();
    return { at: [first, from, last, to], pre: (pre.length < AROUND ? "" : "…") + pre.slice(-AROUND), match: text.slice(a, z), post: post.slice(0, AROUND) + (post.length < AROUND ? "" : "…") };
  });
}
