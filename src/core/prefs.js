// (R) "Each device is a standalone device! Standalone settings!" How Notes looks and is laid out, and the server's
// nickname, are this device's own, kept here (localStorage) and never sent to the server, like the calendar app. The
// look itself lives in core/theme.js; the view, the sidebar and the widths in components/notes/ (useScreen.js, usePanes.js, useSizes.js). The first time this
// version runs, the server's nickname is taken over once (stores/notebook.js pull), and nothing after that.
import { watch } from "vue";
import { notebook } from "../stores/notebook.js";

const KEY = "notes:device-prefs";
try { notebook.prefs = JSON.parse(localStorage.getItem(KEY) ?? "null") ?? {}; } catch { notebook.prefs = {}; }
watch(() => notebook.prefs, (p) => { try { localStorage.setItem(KEY, JSON.stringify(p ?? {})); } catch {} }, { deep: true });
export function setPref(k, v) { notebook.prefs = { ...(notebook.prefs ?? {}), [k]: v }; }

// The server's name, the same everywhere on this device (top bar, Settings › Account): its nickname, else a short name
// from its address ("notes" for notes.home.lan:8080, "Server" for a bare IP address) rather than the whole address.
export function serverName(accountName) {
  const nick = notebook.prefs?.nick;
  if (nick) return nick;
  const name = String(accountName ?? "");
  if (!name || !/^[a-z]+:\/\/|[.:]/i.test(name)) return name || "Server";
  const h = name.replace(/^[a-z]+:\/\//i, "").split(/[/:]/)[0];
  return /^\d+\.\d+\.\d+\.\d+$/.test(h) ? "Server" : h.split(".")[0] || "Server";
}
