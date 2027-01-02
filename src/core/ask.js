import { reactive } from "vue";

// "Are you sure?" windows: ask(title, text, yes) gives true or false.
// askText(title, text, yes, { value, placeholder }) asks for a short text (a name): it gives the text, or null.
export const asking = reactive({ open: false, title: "", text: "", yes: "", danger: true, input: null, placeholder: "", resolve: null,
  password: false, twice: false, min: 8, cost: "", input2: "", error: "", busy: false, check: null, alt: null, choices: null, choice: null, places: null, place: "" });
const plainAsk = { no: "", password: false, twice: false, min: 8, cost: "", input2: "", error: "", busy: false, check: null, alt: null, choices: null, choice: null, places: null, place: "" };
export function ask(title, text, yes = "OK", { danger = true, no = "" } = {}) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { ...plainAsk, open: true, title, text, yes, no, danger, input: null, resolve }));
}
export function askText(title, text, yes = "OK", { value = "", placeholder = "" } = {}) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { ...plainAsk, open: true, title, text, yes, danger: false, input: value, placeholder,
    resolve: (ok) => resolve(ok ? asking.input.trim() || null : null) }));
}
// A choice: askChoice(title, text, yes, { choices: [{ value, label, note }], choice, places: [{ value, label }], place })
// gives { choice, place } or null. `places` is a list to pick from beside the choice "move" (where things move to).
/** @param {any} title @param {any} text @param {any} yes @param {{ choices?: any[], choice?: string, places?: any[], place?: string, danger?: boolean }} [o] */
export function askChoice(title, text, yes, { choices, choice, places = null, place = "", danger = true } = {}) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { ...plainAsk, open: true, title, text, yes, danger, input: null, choices, choice: choice ?? choices?.[0]?.value, places, place,
    resolve: (ok) => resolve(ok ? { choice: asking.choice, place: asking.place } : null) }));
}
export function answer(v) {
  asking.resolve?.(v);
  Object.assign(asking, { open: false, resolve: null });
}

// A password: askPassword({ title, text, yes, twice (type it again, for a new one), check(pw) → true, or the reason it
// isn't right (the window stays open and says so), alt: { label, run() → true } (another way, like a fingerprint) }).
// Gives the password, or null.
// A new password: at least min characters, and a bar under it hints how strong it is. cost: what a weak one costs, said there
export function askPassword({ title, text = "", yes = "Unlock", twice = false, min = 8, cost = "", check = null, alt = null, placeholder = "Password" }) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { ...plainAsk, open: true, title, text, yes, danger: false, input: "", placeholder, password: true, twice, min, cost, check, alt,
    resolve: (ok) => resolve(ok === "alt" ? "" : ok ? asking.input : null) }));
}
// The window's main button, for a password: checked first, and the window stays open with the reason when it's wrong.
export async function submit() {
  // (audit CS-9) Enter with nothing typed does nothing, as the greyed button says (it closed the box without a word)
  if (asking.input !== null && !asking.password && !String(asking.input).trim()) return;
  if (!asking.password) return answer(true);
  if (asking.busy) return;
  if (asking.twice && asking.input !== asking.input2) { asking.error = "The two passwords aren't the same."; return; }
  if (asking.twice && asking.input.length < asking.min) { asking.error = `Use at least ${asking.min} characters.`; return; }
  if (asking.check) {
    asking.busy = true; asking.error = "";
    const r = await asking.check(asking.input).catch(() => "That didn't work. Try again.");
    asking.busy = false;
    if (r !== true) { asking.error = typeof r === "string" ? r : "That password isn't right."; return; }
  }
  answer(true);
}
export async function useAlt() {
  if (!asking.alt || asking.busy) return;
  asking.busy = true;
  const ok = await asking.alt.run().catch(() => false);
  asking.busy = false;
  if (ok) answer("alt"); else asking.error = "That didn't work. Use your password.";
}

// How strong a new password looks, 0 to 4, as a hint only (no rules beyond the shortest length): longer, and with more
// kinds of letter (small, capital, digits, others), is stronger; a run of the same letter or a common one is weak
const COMMON = /^(password|passw0rd|1234+5*6*7*8*9*0*|qwerty|abc123|letmein|admin|welcome|iloveyou|0000+|1111+)$/i;
export function strength(pw) {
  const s = String(pw ?? ""); if (!s) return 0;
  if (COMMON.test(s) || /^(.)\1+$/.test(s)) return 1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(s)).length;
  const n = s.length + (kinds - 1) * 3;
  return n < 8 ? 1 : n < 12 ? 2 : n < 16 ? 3 : 4;
}
export const STRENGTH = ["", "Weak", "Fair", "Good", "Strong"];
