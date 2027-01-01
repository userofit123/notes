<script setup>
import { reactive, ref, watch, onMounted, onUnmounted, onErrorCaptured } from "vue";
import { session } from "./core/server.js";
import { checkSession } from "./core/session.js";
import { choosing } from "./core/accounts.js";
import { startLive, stopLive } from "./core/live.js";
import { startDesktopApp } from "./core/desktopApp.js";
import { startUpdateCheck } from "./core/update.js";
import { startTray } from "./core/tray.js";
import { startSegGlide } from "./core/segGlide.js";
import { syncNotebook } from "./stores/notebook.js";
import SignIn from "./components/auth/SignIn.vue";
import ChooseWhere from "./components/auth/ChooseWhere.vue";
import AskDialog from "./components/AskDialog.vue";
import ContextMenu from "./components/app/ContextMenu.vue";
import { closeMenu } from "./core/menu.js";
import { useBack } from "./core/back.js";
import Icon from "./components/Icon.vue";
import NotesApp from "./components/notes/NotesApp.vue";
import SettingsPage from "./components/app/SettingsPage.vue";
import Toasts from "./components/app/Toasts.vue";
import WindowButtons from "./components/app/WindowButtons.vue";
import { desktopApp } from "./core/desktopApp.js";
import LockScreen from "./components/app/LockScreen.vue";
import RecoveryCode from "./components/app/RecoveryCode.vue";
import { vault } from "./core/vault.js";

// The whole app: the notes, full screen. Before it: where the notes are kept (the apps' first start) and the sign-in.
// Over it: Settings, the menus, the "are you sure?" window and the pop-ups.
const gated = () => session.status === "out" || session.status === "setup";

// Where you are in the notes: which folder (nbox), the open note (nitem) and, one pane at a time, which pane (nlevel).
// Kept on this device, so the app opens where it was left.
const WHERE = "notes:where";
const kept = (() => { try { return JSON.parse(localStorage.getItem(WHERE)) ?? {}; } catch { return {}; } })();
// A note in a window of its own (#note=<id>): only that note, and nothing about it is kept as where the app was left.
const solo = /^#note=([0-9a-f-]{36})$/.exec(location.hash)?.[1] ?? null;
const win = reactive(solo ? { nbox: { kind: "all" }, nitem: solo, nlevel: 2, nnew: false, tabs: [], recent: [] }
  : { nbox: kept.nbox ?? { kind: "all" }, nitem: kept.nitem ?? null, nlevel: kept.nlevel ?? 1, nnew: false, tabs: kept.tabs ?? [], recent: kept.recent ?? [], split: kept.split ?? null, preview: kept.preview ?? null });
if (!solo) watch(() => [win.nbox, win.nitem, win.nlevel, win.tabs, win.recent, win.split, win.preview], () => localStorage.setItem(WHERE, JSON.stringify({ nbox: win.nbox, nitem: win.nitem, nlevel: win.nlevel, tabs: win.tabs, recent: win.recent, split: win.split, preview: win.preview })), { deep: true });

// Settings: null when shut, else the tab to open on ("" = where it was last left).
const settings = ref(null);
// Something in the notes failed to draw: say so, with what failed, so it isn't a blank window, and offer to start
// again. Settings and the rest keep working.
const crash = ref(null);
let crashMore = "";
onErrorCaptured((e) => {
  console.error("Notes:", e);
  if (!crash.value) { crash.value = String(e?.message || e).slice(0, 300); crashMore = String(e?.stack || "").split("\n").slice(0, 6).join("\n"); }
  // (R) the card comes in front of everything: a menu that was open goes first
  closeMenu();
  return false;
});
// (R "why is there no close button") the card can be closed (×, Esc, Back) and leaves the page as it was
const closeCrash = () => { crash.value = null; };
useBack(() => !!crash.value, closeCrash);
const copyCrash = () => navigator.clipboard?.writeText(`Notes ${import.meta.env.VITE_APP_VERSION ?? ""}: ${crash.value}\n${crashMore}`).catch(() => {});
const restart = () => location.reload();
function openSettings(tab = "") { settings.value = tab; }
function closeSettings() { settings.value = null; }
function newNote() { if (settings.value !== null) closeSettings(); win.nnew = true; }
// Ctrl+, (Command+, on a Mac): Settings. Ctrl+N: a new note (N alone does it too; a browser may keep Ctrl+N for a new
// window, the installed app doesn't).
function down(e) {
  if (e.key === "," && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !gated() && !choosing()) { e.preventDefault(); settings.value === null ? openSettings() : closeSettings(); }
  if (e.key?.toLowerCase() === "n" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !gated() && !choosing()) { e.preventDefault(); newNote(); }
}

// Live updates (a note changed on another device shows here at once) while signed in, and what waits on this device
// goes out as soon as the server is there.
watch(() => session.status, (s) => (s === "in" ? startLive() : stopLive()), { immediate: true });
watch(() => session.status, (s) => { if (s === "in") syncNotebook(); }, { immediate: true });

onMounted(() => { startSegGlide(); checkSession(); startDesktopApp(); startUpdateCheck();
  // the icon by the clock: Settings, or a new note
  startTray({ open: openSettings, newNote });
  addEventListener("keydown", down); });
onUnmounted(() => removeEventListener("keydown", down));
</script>

<template>
  <ChooseWhere v-if="choosing()" />
  <SignIn v-else-if="gated()" />
  <div v-else-if="session.status === 'unknown'" class="boot" aria-busy="true" aria-label="Loading your notes"></div>
  <div v-else class="app">
    <NotesApp :win="win" :solo="solo" @settings="openSettings" />
    <Transition name="set"><SettingsPage v-if="settings !== null" :tab="settings" @close="closeSettings" /></Transition>
  </div>
  <LockScreen v-if="vault.appLocked && session.status !== 'unknown' && !gated() && !choosing()" />
  <RecoveryCode />
  <ContextMenu />
  <AskDialog />
  <div v-if="crash" class="crash glass-pop" role="alertdialog" aria-labelledby="crash-t" tabindex="-1" @keydown.esc.stop="closeCrash">
    <div class="crash-head"><b id="crash-t">Something in Notes went wrong.</b><button type="button" class="ib sm" aria-label="Close" data-tip="Close" @click="closeCrash"><Icon name="close" :size="18" /></button></div>
    <code>{{ crash }}</code>
    <div class="crash-acts"><button type="button" class="btn ghost sm" @click="copyCrash">Copy details</button><button type="button" class="btn filled sm" @click="restart">Start again</button></div>
  </div>
  <Toasts />
  <!-- the installed desktop app: no system title bar, so its window buttons, and a strip to move the window by on the
       screens that have no top bar of their own (sign-in, loading) -->
  <div v-if="desktopApp?.frameless && (choosing() || gated() || session.status === 'unknown')" class="win-drag" aria-hidden="true"></div>
  <WindowButtons />
</template>
