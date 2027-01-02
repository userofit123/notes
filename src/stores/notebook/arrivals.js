// The folders where imported and linked things arrive.
import { dev, withoutDevice } from "../../core/deviceSets.js";
import { call, noServer } from "../../core/server.js";
import { vault } from "../../core/vault.js";
import { notebook, noted } from "./state.js";
import { rekeep } from "./settings.js";
import { keep, writes, db, setWrites } from "./keep.js";
import { saveFolder, keepFolder } from "./folders.js";
import { localTrash } from "./trash.js";
import { folderAsHere } from "./pull.js";

// ---- (R) Where imported and linked notes go when no folder was chosen: a folder "Imported" and one "Linked", made when
// first needed. Each has a known id (not a random one), so two devices that make it while offline make the same folder,
// and it's found again under another name or inside another folder. A top folder with that name already there is used
// as it is. Deleted, it stays in Recently deleted, and the next import makes a new one, with the next id. ----
const ARRIVALS = { import: { name: "Imported", no: 1 }, link: { name: "Linked", no: 2 } };
const arrivalId = (kind, k) => `00000000-0000-4000-8000-0000000${ARRIVALS[kind].no}${k.toString(16).padStart(4, "0")}`;
const isArrival = (kind, id) => id.slice(0, 32) === arrivalId(kind, 0).slice(0, 32);
// The one in use, in a list of folders: by its name at the top first, else by its id
function arrivalIn(list, kind) {
  const live = list.filter((f) => !f.gone && !f.link), own = (f) => isArrival(kind, f.id);
  const named = live.filter((f) => !f.parent && f.name.trim().toLowerCase() === ARRIVALS[kind].name.toLowerCase());
  const first = (l) => l.sort((a, b) => +own(b) - +own(a) || (a.id < b.id ? -1 : 1))[0];
  return first(named) ?? first(live.filter(own)) ?? null;
}
export const arrivalFolder = (kind) => arrivalIn(notebook.folders, kind);
export const arrivalName = (kind) => arrivalFolder(kind)?.name ?? ARRIVALS[kind].name;
export function makeArrival(kind) {
  const have = arrivalFolder(kind);
  if (have) return have.id;
  const used = new Set([...notebook.folders, ...(noServer() ? localTrash() : [])].map((f) => f.id));
  let k = 0;
  while (used.has(arrivalId(kind, k))) k++;
  // fresh: not checked against the server yet (settleArrivals)
  return saveFolder(ARRIVALS[kind].name, arrivalId(kind, k), { fresh: true });
}
// A folder given as it is, or as a function that gives it once something really goes in it (core/arrive.js)
export const placeOf = (folder) => (typeof folder === "function" ? folder() : folder);
// What's in a folder goes to another one (the same folder, as the server knows it)
function rehome(from, to) {
  if (from === to) return;
  for (const n of notebook.notes) if (n.folder === from) { n.folder = to; n.dirty = true; keep(n); }
  for (const c of notebook.folders) if (c.parent === from) { c.parent = to; c.dirty = true; keepFolder(c); }
  if (vault.own.has(from)) vault.own = new Map([...vault.own].map(([o, key]) => [o === from ? to : o, key]));
  if (dev.folders[from]) { dev.folders[to] ??= dev.folders[from]; delete dev.folders[from]; }
}
// Before a fresh one is sent: the server may have it already (from another device), renamed, locked or with settings of
// its own, which a plain new folder must not write over. Then that one is used. What was changed on this one here
// (a name, a lock) is kept on top. One that waits in the server's Recently deleted stays there: this one takes the next id.
export async function settleArrivals() {
  const fresh = notebook.folders.filter((f) => f.fresh && !f.gone);
  if (!fresh.length) return;
  const there = await Promise.all((await call("notebook")).folders.map(async (f) => ({ id: f.id, ...(await folderAsHere(f)) })));
  const deleted = new Set(((await call("notebook/trash").catch(() => null))?.folders ?? []).map((f) => f.id));
  for (const f of fresh) {
    const kind = Object.keys(ARRIVALS).find((k) => isArrival(k, f.id)), was = f.id;
    const own = withoutDevice(f.set ?? {}), named = f.name !== ARRIVALS[kind].name;
    const touched = named || !!f.parent || !!f.lock || Number.isFinite(f.order) || Object.keys(own).length > 0;
    let k = parseInt(f.id.slice(32), 16);
    while (deleted.has(arrivalId(kind, k)) || notebook.folders.some((x) => x !== f && x.id === arrivalId(kind, k) && x.gone)) k++;
    const id = arrivalId(kind, k), same = touched ? there.find((x) => x.id === id) : arrivalIn(there, kind);
    const to = same?.id ?? id, here = notebook.folders.find((x) => x !== f && x.id === to);
    rehome(was, to);
    if (here) notebook.folders = notebook.folders.filter((x) => x.id !== was); // (read from the server before)
    else {
      if (same) {
        if (same.lock && f.lock) vault.own = new Map([...vault.own].filter(([o]) => o !== to)); // the server's password holds
        const { old: _old, ...kept } = same;
        Object.assign(f, kept, touched ? { ...(named ? { name: f.name, sealedName: null } : {}), parent: f.parent ?? same.parent, order: f.order ?? same.order,
          set: { ...same.set, ...own, ...(same.lock ? { lock: same.set.lock } : {}) }, lock: same.lock ?? f.lock ?? null } : {}, { dirty: touched });
      }
      f.id = to;
      if (!f.dirty) delete f.fresh; // (the server's, as it is; one that goes there stays fresh until it's sent: push)
      keepFolder(notebook.folders.find((x) => x.id === to));
    }
    if (to !== was) setWrites(writes.then(() => db.remove("folders", was)).catch(noted("Something deleted couldn't be cleared from this device")));
  }
  rekeep();
}
