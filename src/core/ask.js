import { reactive } from "vue";

// "Are you sure?" windows: ask(title, text, yes) gives true or false.
// askText(title, text, yes, { value, placeholder }) asks for a short text (a name): it gives the text, or null.
export const asking = reactive({ open: false, title: "", text: "", yes: "", danger: true, input: null, placeholder: "", resolve: null,
  password: false, twice: false, input2: "", error: "", busy: false, check: null, alt: null, choices: null, choice: null, places: null, place: "" });
const plainAsk = { password: false, twice: false, input2: "", error: "", busy: false, check: null, alt: null, choices: null, choice: null, places: null, place: "" };
export function ask(title, text, yes = "OK", { danger = true } = {}) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { ...plainAsk, open: true, title, text, yes, danger, input: null, resolve }));
}
export function askText(title, text, yes = "OK", { value = "", placeholder = "" } = {}) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { ...plainAsk, open: true, title, text, yes, danger: false, input: value, placeholder,
    resolve: (ok) => resolve(ok ? asking.input.trim() || null : null) }));
}
// A choice: askChoice(title, text, yes, { choices: [{ value, label, note }], choice, places: [{ value, label }], place })
// gives { choice, place } or null. `places` is a list to pick from beside the choice "move" (where things move to).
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
export function askPassword({ title, text = "", yes = "Unlock", twice = false, check = null, alt = null, placeholder = "Password" }) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { ...plainAsk, open: true, title, text, yes, danger: false, input: "", placeholder, password: true, twice, check, alt,
    resolve: (ok) => resolve(ok === "alt" ? "" : ok ? asking.input : null) }));
}
// The window's main button, for a password: checked first, and the window stays open with the reason when it's wrong.
export async function submit() {
  // (audit CS-9) Enter with nothing typed does nothing, as the greyed button says (it closed the box without a word)
  if (asking.input !== null && !asking.password && !String(asking.input).trim()) return;
  if (!asking.password) return answer(true);
  if (asking.busy) return;
  if (asking.twice && asking.input !== asking.input2) { asking.error = "The two passwords aren't the same."; return; }
  if (asking.twice && asking.input.length < 8) { asking.error = "Use at least 8 characters."; return; }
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
