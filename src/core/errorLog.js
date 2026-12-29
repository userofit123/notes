// What went wrong on this device, kept so it can be found again (best-practice audit BP-7, BP-9): the last 50 lines,
// in this device's localStorage, never sent anywhere. Settings > About shows them, to copy.
import { reactive } from "vue";

const KEY = "notes:error-log";
const read = () => { try { const l = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
export const errorLog = reactive({ lines: read() });
// (the same error again within a minute is counted, not written again)
export function logError(what, e) {
  const text = `${what}${e ? `: ${String(e?.message ?? e).slice(0, 300)}` : ""}`, now = Date.now();
  try { console.error(`Notes: ${what}`, e ?? ""); } catch {}
  const last = errorLog.lines.at(-1);
  if (last && last.text === text && now - last.at < 60_000) last.n = (last.n ?? 1) + 1;
  else errorLog.lines.push({ at: now, text });
  errorLog.lines.splice(0, Math.max(0, errorLog.lines.length - 50));
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(errorLog.lines)); } catch { /* full: it stays in memory */ }
}
export function clearErrors() { errorLog.lines.splice(0); try { globalThis.localStorage?.removeItem(KEY); } catch {} }
export const errorText = () => errorLog.lines.map((l) => `${new Date(l.at).toISOString()} ${l.text}${l.n > 1 ? ` (${l.n} times)` : ""}`).join("\n");
