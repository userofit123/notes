<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { update, self, appBehind, getUpdate, installUpdate, openRelease } from "../../core/update.js";
import { desktopApp } from "../../core/desktopApp.js";
import Icon from "../Icon.vue";

// A newer Notes, said where it can be acted on: in the sidebar above Settings, or (the sidebar shut) as a bar along
// the bottom. It downloads by itself when that's on (Settings > About), showing how far it is; then Install (or
// Restart). Otherwise Download, then Install. Where the app can't update itself (the Mac), Get it opens the release.
// Only in the apps (a browser has the newest the server has). bar: shown as the bottom bar.
const props = defineProps({ bar: Boolean });
const emit = defineEmits(["settings"]);
const v = computed(() => self.version || update.latest);
// (audit C-18a) every notice can be closed: this one stays closed for this version on this device (the next version shows
// again; Settings › About still has it)
const SHUT = "notes:update-closed";
const shut = ref(localStorage.getItem(SHUT));
const close = () => { shut.value = String(v.value ?? ""); localStorage.setItem(SHUT, shut.value); };
const show = computed(() => (appBehind() || ["downloading", "ready", "installing", "failed"].includes(self.state)) && !(shut.value && shut.value === String(v.value ?? "") && self.state !== "installing"));
const text = computed(() => {
  if (self.state === "ready") return `Notes ${v.value} is ready`;
  if (self.state === "installing") return `Installing Notes ${v.value}…`;
  if (self.state === "downloading") return `Downloading Notes ${v.value}${self.pct >= 0 ? ` · ${Math.round(self.pct * 100)}%` : "…"}`;
  if (self.state === "failed") return "The update didn't download";
  return `Notes ${v.value} is out`;
});
// The bottom bar tells the page how tall it is (--upd-bar-h on <html>), so what else sits at the bottom (the phone's
// New note button, the phone's notices) moves up over it instead of covering it.
const el = ref(null);
let ro = null;
const setH = (h) => (h ? document.documentElement.style.setProperty("--upd-bar-h", `${Math.ceil(h)}px`) : document.documentElement.style.removeProperty("--upd-bar-h"));
watch(el, (e) => {
  ro?.disconnect(); ro = null;
  if (!props.bar || !e) return setH(0);
  ro = new ResizeObserver(([x]) => setH(x.borderBoxSize?.[0]?.blockSize ?? x.target.offsetHeight));
  ro.observe(e);
});
onBeforeUnmount(() => { ro?.disconnect(); if (props.bar) setH(0); });
</script>

<template>
  <div v-if="show" ref="el" class="upd" :class="{ bar }" role="status">
    <Icon name="download" :size="16" class="upd-i" />
    <span class="upd-t">{{ text }}<i v-if="self.state === 'downloading'" class="upd-p"><i :style="{ transform: `scaleX(${Math.max(0.04, self.pct >= 0 ? self.pct : 0.1)})` }"></i></i></span>
    <button v-if="self.state === 'ready'" class="btn filled sm" @click="installUpdate">{{ desktopApp ? "Restart" : "Install" }}</button>
    <button v-else-if="self.can && self.state !== 'downloading' && self.state !== 'installing'" class="btn tonal sm" @click="getUpdate">{{ self.state === "failed" ? "Try again" : "Download" }}</button>
    <button v-else-if="!self.can" class="btn tonal sm" @click="openRelease">Get it</button>
    <button class="ib sm" aria-label="Update settings" data-tip="Update settings" @click="emit('settings')"><Icon name="settings" :size="15" /></button>
    <button class="ib sm" aria-label="Close" data-tip="Close" @click="close"><Icon name="close" :size="15" /></button>
  </div>
</template>

<style>
.upd { display: flex; align-items: center; gap: 8px; padding: 8px 6px 8px 10px; border-radius: var(--r-md); background: color-mix(in srgb, var(--acc) 12%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--acc) 26%, transparent); font-size: var(--fs-small); }
.upd-i { flex: none; color: var(--acc); }
.upd-t { flex: 1; min-width: 0; display: grid; gap: 5px; font-weight: var(--fw-medium); }
.upd-p { display: block; height: 3px; border-radius: 2px; background: color-mix(in srgb, var(--tx) 12%, transparent); overflow: hidden; }
.upd-p i { display: block; width: 100%; height: 100%; background: var(--acc); transform-origin: left; transition: transform var(--d-l) var(--ease-out); }
:root[dir=rtl] .upd-p i { transform-origin: right; }
.upd .btn.sm { flex: none; }
/* the sidebar shut: a slim bar along the bottom of the window, over the notes */
/* (its box, the notes, already ends above the phone's navigation bar: no second gap for it) */
.upd.bar { position: absolute; inset-inline: 50% auto; translate: -50% 0; bottom: 12px; z-index: 7; width: min(520px, calc(100% - 24px));
  background: var(--pop); -webkit-backdrop-filter: var(--pop-fx); backdrop-filter: var(--pop-fx); box-shadow: 0 0 0 1px var(--pop-bd), 0 12px 32px -10px #0008;
  animation: upd-in var(--dur-3) var(--ease-drawer) both; }
.upd.bar:dir(rtl) { translate: 50% 0; }
@keyframes upd-in { from { opacity: 0; transform: translateY(12px); } }
</style>
