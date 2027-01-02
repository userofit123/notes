// Browsers only offer crypto.randomUUID on https or localhost. Notes is often opened as http://192.168.x.x
// at home, so without this the app would be a blank page there. Imported first, before anything uses it.
if (globalThis.crypto && !crypto.randomUUID) {
  crypto.randomUUID = () => /** @type {any} */ ("10000000-1000-4000-8000-100000000000".replace(/[018]/g, (/** @type {any} */ c) =>
    (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
}

// (found on a real Android) an Android phone's own web view can be a few versions behind: the ebook reader (foliate-js)
// groups with Object.groupBy and Map.groupBy, which older ones lack, and every EPUB then "couldn't be opened"
if (!Object.groupBy) Object.groupBy = (items, key) => { const out = Object.create(null); let i = 0; for (const x of items) (out[key(x, i++)] ??= []).push(x); return out; };
if (!Map.groupBy) Map.groupBy = (items, key) => { const out = new Map(); let i = 0; for (const x of items) { const k = key(x, i++); if (!out.has(k)) out.set(k, []); out.get(k).push(x); } return out; };
// (the same) the comic reader for RAR and 7z (libarchive.js) waits with Promise.withResolvers
if (!Promise.withResolvers) Promise.withResolvers = function () { let resolve, reject; const promise = new this((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
// localStorage holds a few MB (Safari less). When it's full, a write that doesn't fit is skipped instead of throwing:
// the places that keep where the app was left, the open tabs or a setting have nothing better to do with the error,
// and a throw there stopped whatever called them (best-practice audit BP-1: typing wasn't saved). What must not be
// lost (the notes) is kept in the database, and the notes' own marks check their writes (stores/notebook.js).
{
  const S = globalThis.Storage?.prototype, set = S?.setItem;
  const full = (e) => e?.name === "QuotaExceededError" || e?.name === "NS_ERROR_DOM_QUOTA_REACHED" || e?.code === 22 || e?.code === 1014;
  if (set) S.setItem = function setItem(k, v) { try { return set.call(this, k, v); } catch (e) { if (!full(e)) throw e; console.warn(`Notes: localStorage is full; "${k}" wasn't kept.`); } };
}
