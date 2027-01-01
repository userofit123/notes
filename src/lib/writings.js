// The writings (alphabets) the spelling dictionaries are written in. A word is only looked up in the dictionaries of
// its own writing, and letters of any other writing are no words to the checker at all, so they are never marked.
export const WRITINGS = ["Latin", "Hebrew", "Arabic", "Cyrillic", "Greek", "Georgian", "Armenian", "Hangul", "Devanagari"];
// (scx: also the signs two writings share, as the apostrophe letter some languages write inside a word)
const LETTER = `(?=\\p{L})[${WRITINGS.map((s) => `\\p{scx=${s}}`).join("")}]`;
// a word, as the checker sees words: letters and marks, with an apostrophe inside (don't, l'eau), not digits
export const WORD = new RegExp(`(?:${LETTER})(?:${LETTER}|\\p{M})*(?:['’](?:${LETTER}|\\p{M})+)*`, "gu");
