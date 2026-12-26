// (R) "Each device is a standalone device! Standalone settings!" Every setting is this device's own, kept here
// (localStorage), like the calendar app: how Notes looks and is laid out (core/theme.js, core/prefs.js), and the notes'
// settings in Settings, in Folder settings and on a note: Keep offline, the kind of a new note, the order, a folder's
// colour, when Notes locks itself. Nothing of these goes to the server. Two things stay with the notes on the server,
// because they say how the notes themselves are kept there: encryption and locks (lib/settings.js SYNCED).
import { reactive, watch } from "vue";
import { DEVICE_KEYS, useLocal } from "../lib/settings.js";

const KEY = "notes:this-device";
let kept = null;
try { kept = JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch {}
// done: this device took its own copy of what it used before (from the server, once), so it no longer looks there
export const dev = reactive({ account: {}, folders: {}, notes: {}, done: false, ...(kept && typeof kept === "object" ? kept : {}) });
watch(dev, () => { try { localStorage.setItem(KEY, JSON.stringify(dev)); } catch {} }, { deep: true });

export const deviceOnly = (set) => Object.fromEntries(Object.entries(set ?? {}).filter(([k]) => DEVICE_KEYS.includes(k)));
export const withoutDevice = (set) => Object.fromEntries(Object.entries(set ?? {}).filter(([k]) => !DEVICE_KEYS.includes(k)));
// this device's own settings for a folder ("folder"), a note ("note") or all notes ("account")
useLocal((kind, id) => (kind === "account" ? dev.account : kind === "folder" ? dev.folders[id] : dev.notes[id]) ?? null);

// Before this version, these settings came from the server. The first time, each device keeps what it had then.
export function takeOver({ settings, folders = [], notes = [] }) {
  if (dev.done) return;
  if (settings) dev.account = { ...deviceOnly(settings), ...dev.account };
  for (const f of folders) { const d = deviceOnly(f.set); if (Object.keys(d).length && !dev.folders[f.id]) dev.folders[f.id] = d; }
  for (const n of notes) { const d = deviceOnly(n.set); if (Object.keys(d).length && !dev.notes[n.id]) dev.notes[n.id] = d; }
}
export const tookOver = () => { dev.done = true; };
export function setDevice(kind, id, key, v) {
  if (kind === "account") { if (v === null) delete dev.account[key]; else dev.account[key] = v; return; }
  const map = kind === "folder" ? dev.folders : dev.notes;
  const now = { ...(map[id] ?? {}) };
  if (v === null) delete now[key]; else now[key] = v;
  if (Object.keys(now).length) map[id] = now; else delete map[id];
}
