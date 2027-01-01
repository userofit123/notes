// Searching as people type: letters are matched without case and without the signs that are often left out when typing:
// accents on Latin and Greek letters, the two dots of the Cyrillic io, stress signs, Hebrew vowel points and Arabic
// marks. A letter and its accent written as one sign or as two are the same. Signs that make another letter or sound
// (the voicing marks of kana, vowel signs written as marks, the Cyrillic short i) stay.
const LEFT_OUT = /(?<=[\p{sc=Latin}\p{sc=Greek}][\u0300-\u036f]*)[\u0300-\u036f]|(?<=[еЕ])\u0308|(?<=[аеиоуыэюяіАЕИОУЫЭЮЯІ])\u0301|[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed]/gu;
// eslint-disable-next-line no-control-regex
const PLAIN = /^[\x00-\x7f]*$/;
// marks that are still there after folding and make the letter before them another one
const ANOTHER = /^[\u0300-\u036f\u3099\u309a]/;
const taken = (s, cs) => (cs ? s.normalize("NFD") : s.normalize("NFD").toLowerCase()).replace(LEFT_OUT, "");

// a text as it is searched: two folded texts are compared with includes / startsWith / ===
export function fold(text) {
  const s = String(text ?? "");
  return PLAIN.test(s) ? s.toLowerCase() : taken(s, false).normalize("NFC");
}

// Where something typed is found in a text, as places in the text as written (for marking, selecting and moving there):
// finder(text)(typed) → [[from, to], …]. A match is whole letters, with the signs on them.
export function finder(text, { caseSensitive = false } = {}) {
  const s = String(text ?? "");
  let hay = "", from = null, to, opens, closes;
  if (PLAIN.test(s)) hay = caseSensitive ? s : s.toLowerCase();
  else {
    // letter by letter, each part remembering where it came from
    let all = "";
    const at = [];
    for (let i = 0, ch; i < s.length; i += ch.length) {
      ch = String.fromCodePoint(s.codePointAt(i));
      const parts = caseSensitive ? ch.normalize("NFD") : ch.normalize("NFD").toLowerCase();
      for (let k = 0; k < parts.length; k++) at.push([i, i + ch.length, k === 0, k === parts.length - 1]);
      all += parts;
    }
    const out = new Set([...all.matchAll(LEFT_OUT)].map((m) => m.index));
    from = []; to = []; opens = []; closes = [];
    for (let k = 0; k < all.length; k++) {
      const [a, z, first, last] = at[k], n = from.length - 1;
      // a sign left out belongs to the letter before it
      if (out.has(k)) { if (n >= 0) { to[n] = z; closes[n] ||= last; } continue; }
      hay += all[k]; from.push(a); to.push(z); opens.push(first); closes.push(last);
    }
  }
  return (typed) => {
    const needle = taken(String(typed ?? ""), caseSensitive), found = [];
    if (!needle) return found;
    for (let i = hay.indexOf(needle); i >= 0;) {
      const end = i + needle.length;
      if (!from) { found.push([i, end]); i = hay.indexOf(needle, end); }
      else if (opens[i] && closes[end - 1] && !ANOTHER.test(hay[end] ?? "")) { found.push([from[i], to[end - 1]]); i = hay.indexOf(needle, end); }
      else i = hay.indexOf(needle, i + 1);
    }
    return found;
  };
}
