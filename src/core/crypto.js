// The encryption's small parts (Web Crypto): keys from a password (PBKDF2-SHA-256), AES-GCM for text and files, and
// base64 to keep them as text. Nothing here keeps anything: core/vault.js decides which key does what.
const te = new TextEncoder(), td = new TextDecoder();
export const subtle = () => globalThis.crypto.subtle;
export const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const b64 = (bytes) => { let s = ""; const b = new Uint8Array(bytes); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(String(s ?? "")), (c) => c.charCodeAt(0));
export const ITER = 600_000; // PBKDF2's rounds for a password (OWASP's advice for SHA-256)

// A key from a password and salt: AES-GCM, usable only to lock and unlock (never readable back out).
export async function fromPassword(password, salt, iter = ITER) {
  const base = await subtle().importKey("raw", te.encode(String(password).normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "PBKDF2", salt: typeof salt === "string" ? unb64(salt) : salt, iterations: iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
// A new random key (the notes' own key), and the same from its 32 bytes.
export const newKeyBytes = () => random(32);
export const keyFrom = (raw, extractable = false) => subtle().importKey("raw", raw, { name: "AES-GCM" }, extractable, ["encrypt", "decrypt"]);

// Bytes locked with a key: 12 bytes of IV, then the locked bytes. Unlocking with the wrong key throws.
export async function seal(key, bytes) {
  const iv = random(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return out;
}
export async function open(key, sealed) {
  const b = new Uint8Array(sealed);
  return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: b.subarray(0, 12) }, key, b.subarray(12)));
}
export const sealText = async (key, text) => b64(await seal(key, te.encode(text)));
export const openText = async (key, s) => td.decode(await open(key, unb64(s)));

// A recovery code: 25 letters and digits that are easy to read back (no 0/O, 1/I/L), in groups of five.
const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function recoveryCode() {
  const r = random(25);
  return [...r].map((x) => ALPHA[x % ALPHA.length]).join("").match(/.{5}/g).join("-");
}
export const tidyCode = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").match(/.{1,5}/g)?.join("-") ?? "";
