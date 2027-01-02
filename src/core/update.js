import { reactive } from "vue";
import { call, noServer } from "./server.js";
import { desk } from "./desktopApp.js";
import { toast, TOAST_LONG } from "../stores/notes.js";

// Is there a newer Notes? The server reads the newest release on GitHub (server/release.js); this compares it with
// this app (the desktop or Android app's own version) and with the server itself. Settings → About shows it,
// and the desktop and Android apps say so once per new version.
import { newerVersion, updateStep } from "../lib/updateStep.js";

export const update = reactive({ app: import.meta.env.VITE_APP_VERSION ?? "", server: "", latest: "", url: "", error: null, token: false, canSetToken: false, busy: false });
const isApp = () => !!(window.notesApp?.desktop || window.notesApp?.android);
export const newer = newerVersion;
export const appBehind = () => isApp() && !!update.latest && newer(update.latest, update.app);
export const serverBehind = () => !!update.latest && !!update.server && newer(update.latest, update.server);
// The release page opens in the browser (the apps send links there).
export const openRelease = () => { if (!update.url) return; if (window.notesApp?.openLink) window.notesApp.openLink(update.url); else window.open(update.url, "_blank", "noopener"); };

async function appVersion() {
  if (window.notesApp?.desktop) return desk.version || (await window.notesApp.version?.()) || update.app;
  if (window.notesApp?.android) { try { return (await window.Capacitor?.Plugins?.App?.getInfo?.())?.version || update.app; } catch { return update.app; } }
  return update.app;
}

export async function checkUpdate(again = false) {
  // No server (a phone's own notes): the Android app reads the newest release's android-latest.json itself
  if (noServer()) {
    if (!droid()) return;
    update.busy = true;
    try {
      update.app = await appVersion();
      const m = JSON.parse((await droid().manifest()).text);
      if (/^\d+\.\d+\.\d+$/.test(m?.version ?? "")) Object.assign(update, { error: null, latest: m.version, url: `https://github.com/userofit123/notes/releases/tag/v${m.version}` });
    } catch { update.error = "unreachable"; } finally { update.busy = false; }
    return;
  }
  update.busy = true;
  try {
    update.app = await appVersion();
    Object.assign(update, { error: null }, await call(`app/release${again ? "?again=1" : ""}`));
  } catch { update.error = "unreachable"; } finally { update.busy = false; }
}
export async function setReleaseToken(token) {
  const r = await call("app/release-token", { method: "PUT", body: { token } });
  await checkUpdate();
  return r;
}

// Updating itself, like the person's other apps: the desktop app (not on the Mac, whose app isn't signed) and the
// Android app download the newer version by themselves, then install it when the person says so (the desktop app
// restarts; Android's installer asks once more). The Android app downloads only on Wi-Fi, and only a release signed
// with the project's own key (android-latest.json says "signed"): Android won't install one signed with another key
// over it, which is why a test build (the debug APK) gets the release page instead.
// state: "" | "checking" (the app's own updater looks first) | "downloading" | "ready" | "failed". current: the last
// check found nothing newer than this version.
export const self = reactive({ can: false, state: "", pct: -1, version: "", error: "", current: false });
// The apps' own choices (Settings > About): look for a newer version by themselves, and download it by themselves.
const AUTO = "notes:update-auto";
// check, download: by themselves; data: also on mobile data (off: only on Wi-Fi or another connection that isn't metered)
export const auto = reactive({ check: true, download: true, data: false, ...(() => { try { return JSON.parse(localStorage.getItem(AUTO)) ?? {}; } catch { return {}; } })() });
export function setAuto(k, v) { auto[k] = !!v; localStorage.setItem(AUTO, JSON.stringify({ check: auto.check, download: auto.download, data: auto.data })); if ((k === "check" || k === "data") && v) lookForUpdate(); }
// On mobile data (a metered connection) now? Android says; elsewhere the browser engine may (a phone's hotspot often
// isn't told apart): when nothing says so, it counts as Wi-Fi.
export async function onMobileData() {
  if (droid()) return !!(await droid().metered().catch(() => null))?.metered;
  if (window.notesApp?.desktop) return false; // a computer: no mobile data to save (and no setting for it there)
  const c = navigator.connection;
  return !!c && (c.type === "cellular" || c.saveData === true);
}
const desktopUp = () => (window.notesApp?.desktop ? window.notesApp.update ?? null : null);
const droid = () => (window.notesApp?.android ? window.Capacitor?.Plugins?.NotesUpdater ?? null : null);
let staged = null; // the downloaded APK, on Android

async function canSelf() {
  if (desktopUp()) return true;
  try { return !!droid() && !(await droid().info()).test; } catch { return false; }
}
async function androidDownload() {
  const m = JSON.parse((await droid().manifest()).text); // (NotesUpdaterPlugin: GitHub's files can't be read by the page)
  if (!m?.signed || !m.url || !m.sha256 || !newer(m.version, update.app)) return null;
  Object.assign(self, { state: "downloading", version: m.version });
  const h = await droid().addListener?.("progress", ({ loaded, total }) => { self.pct = total > 0 ? loaded / total : -1; });
  try { staged = (await droid().download({ url: m.url, sha256: m.sha256, version: m.version })).path; return m.version; }
  finally { h?.remove?.(); }
}

// Downloads the newer version, if there's one. Resolves when it's ready (or there was none).
export async function getUpdate() {
  if (!self.can || self.state === "downloading" || self.state === "ready") return;
  // "Downloading" only once a newer version is found: first the updater checks (desktop: update-found; Android: the
  // release's manifest)
  Object.assign(self, { state: "checking", pct: -1, error: "" });
  try {
    const v = desktopUp() ? await desktopUp().download() : await androidDownload();
    if (!v) { Object.assign(self, { state: "", current: true }); return; }
    Object.assign(self, { state: "ready", version: v }); // (said by the update bar, UpdateNotice.vue: no second notice)
  } catch (e) {
    Object.assign(self, { state: "failed", error: String(e?.message ?? e).replace(/^Error: /, "") });
  }
}
export async function installUpdate() {
  if (self.state !== "ready") return;
  if (desktopUp()) {
    // (it restarts by itself; an answer back means it couldn't, and why). Linux asks for the password meanwhile.
    self.state = "installing";
    const r = await desktopUp().install().catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
    if (r?.ok) return;
    self.state = "ready";
    // the password prompt closed: nothing happened, the update is still ready
    if (r?.cancelled) { toast("The update wasn't installed", { level: "tip", message: "The password prompt was closed. Choose Restart to try again.", life: TOAST_LONG }); return; }
    // Linux, after a real failure only: the system's software installer opened with the update, and why
    if (r?.handed) { toast("Install the update in your software installer", { level: "warn", message: `Notes couldn't install it itself (${r.error || "the system refused"}), so it opened in your software installer. Choose Install there, then open Notes again.`, life: 20000 }); return; }
    if (r && r.ok === false) toast("The update couldn't be installed", { level: "error", message: `${r.error} You can also install it from the release page.`, action: update.url ? { label: "Release page", run: openRelease } : null, life: 15000 });
    return;
  }
  try { await droid().install({ path: staged }); }
  catch (e) {
    if (/allow/.test(String(e?.message ?? e))) toast("Allow Notes to install its updates", { level: "warn", message: "Turn on \"Allow from this source\", come back, then choose Install again.", life: 15000 });
    else toast("The update couldn't be installed", { level: "error", message: "Try again in Settings, under About." });
  }
}
// Look now (Settings' "Check now", and on start): downloads by itself when it can.
export async function lookForUpdate(again = false) {
  await checkUpdate(again);
  self.can = await canSelf();
  if (!self.can) return;
  if (droid() && self.state === "") {
    const r = await droid().staged().catch(() => null);
    if (r?.path && newer(r.version, update.app)) { staged = r.path; Object.assign(self, { state: "ready", version: r.version }); return; }
  }
  // Download only what is newer than this version. Nothing newer: up to date, and no notice. When the release couldn't
  // be read, the app's own updater checks before it downloads anything.
  const step = updateStep(update.latest, update.app);
  self.current = step === "current";
  if (step === "current" || self.state === "ready") return;
  // by itself, not on mobile data unless that's allowed (Check now, or Download, always works)
  if (!again && !auto.data && (await onMobileData())) return;
  if (auto.download || (again && step === "unknown")) await getUpdate(); // (else Download, in Settings or the notice)
}

// Refresh, as the person asks for it: a newer version that is there is taken. The apps: one already downloaded is installed
// (the desktop app restarts into it; Android's installer asks), one not yet downloaded is downloaded and then
// installed. In a browser: a page older than its server (the server was updated) loads again, as the new version.
export async function refreshUpdate() {
  if (self.state === "ready") return installUpdate();
  await lookForUpdate(true);
  if (!isApp()) {
    if (update.server && update.app && newer(update.server, update.app)) location.reload();
    return;
  }
  if (!self.can || !appBehind()) return;
  if (self.state !== "ready") await getUpdate();
  if (self.state === "ready") await installUpdate();
}

// The apps: on start, then twice a day (a desktop app can stay open for days). Where it can't update itself, a word
// once for each new version.
let started = false;
export function startUpdateCheck() {
  if (!isApp() || started) return;
  started = true;
  if (desktopUp()) {
    window.notesApp.on?.("update-progress", (p) => { self.pct = p; });
    window.notesApp.on?.("update-found", (v) => { if (self.state === "checking") Object.assign(self, { state: "downloading", version: v }); });
  }
  const look = async () => {
    update.app = await appVersion();
    await lookForUpdate();
    // (a newer version where the app can't update itself: the update bar says so, with Get it)
  };
  let last = 0;
  const byItself = async () => { if (!auto.check || (!auto.data && (await onMobileData()))) return; last = Date.now(); await look(); };
  setTimeout(byItself, 8000);
  setInterval(byItself, 12 * 3600_000);
  // An app left open, or kept in the background by the phone, for days: it looks again when it comes back into view
  // or online, at most once an hour.
  const again = () => { if (document.visibilityState === "visible" && Date.now() - last > 3600_000 && self.state !== "downloading") byItself(); };
  document.addEventListener("visibilitychange", again);
  addEventListener("online", again);
}
