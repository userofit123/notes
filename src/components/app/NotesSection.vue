<script setup>
import { ref } from "vue";
import { noServer } from "../../core/server.js";
import { computed } from "vue";
import { notebook, saveSettings, accountNow, templateNotes } from "../../stores/notebook.js";
import { desk, setAutostart, setKeepRunning } from "../../core/desktopApp.js";
import { isDesktopApp } from "../../core/platform.js";
import { phone } from "../../core/device.js";

// The account's defaults for every folder and note (src/lib/settings.js): a folder or note can set its own. The view is
// this device's own.
const TYPES = { rich: "Rich", plain: "Markdown" };
const SORTS = { edited: "Last edited", created: "Created", name: "Name" };
// (R) a template every new note starts from, unless its folder picks its own (Folder settings)
const templates = computed(() => templateNotes());
const view = ref(["browse", "tree"].includes(localStorage.getItem("notes:view")) ? localStorage.getItem("notes:view") : "panel");
function setView(v) { view.value = v; localStorage.setItem("notes:view", v); dispatchEvent(new CustomEvent("notes:view", { detail: v })); }
</script>

<template>
  <section class="grp">
    <h3>Defaults</h3>
    <p v-if="!noServer()" class="muted">Every setting in Settings is this device's own, and your other devices keep theirs. Only encryption and locks go with your notes to the server.</p>
    <div class="sbox">
      <label v-if="!noServer()" class="srow tog"><span class="lbl"><b>Keep notes offline</b><small class="wrap">Every folder is kept on this device, to open without a connection, unless a folder turns it off in its settings.</small></span>
        <input type="checkbox" :checked="accountNow.offline" @change="saveSettings({ offline: $event.target.checked })" /></label>
      <div class="srow">
        <span class="lbl"><b>New notes are</b><small class="wrap">A folder can choose its own.</small></span>
        <div class="seg" role="radiogroup" aria-label="New notes are">
          <button v-for="(l, v) in TYPES" :key="v" role="radio" :class="{ on: accountNow.type === v }" :aria-checked="accountNow.type === v" @click="saveSettings({ type: v })">{{ l }}</button>
        </div>
      </div>
      <div class="srow">
        <span class="lbl"><b>Sort notes by</b></span>
        <div class="seg" role="radiogroup" aria-label="Sort notes by">
          <button v-for="(l, v) in SORTS" :key="v" role="radio" :class="{ on: accountNow.sort === v }" :aria-checked="accountNow.sort === v" @click="saveSettings({ sort: v })">{{ l }}</button>
        </div>
      </div>
      <label class="srow">
        <span class="lbl"><b>New notes start from</b><small class="wrap">{{ templates.length ? "A note in your Templates folder. A folder can choose its own." : "Save a note as a template, from its ⋮ menu, to pick it here." }}</small></span>
        <select class="pf sel" :value="accountNow.template ?? ''" :disabled="!templates.length" aria-label="New notes start from" @change="saveSettings({ template: $event.target.value || null })">
          <option value="">An empty note</option>
          <option v-for="t in templates" :key="t.id" :value="t.id">{{ t.title || "Untitled" }}</option>
        </select>
      </label>
      <label class="srow tog"><span class="lbl"><b>Ticked items go to the bottom</b><small class="wrap">In a checklist, an item you tick moves under the ones still open.</small></span>
        <input type="checkbox" :checked="!!accountNow.doneLast" @change="saveSettings({ doneLast: $event.target.checked })" /></label>
    </div>
  </section>
  <section class="grp">
    <h3>On this device</h3>
    <div class="sbox">
      <div class="srow">
        <span class="lbl"><b>View</b><small class="wrap">{{ phone ? "Notes in a list, or folders and notes as tiles, one folder at a time, like a file browser." : "Folders and notes in one column (Tree), folders with their notes beside them (Panels), or folders and notes as tiles, one folder at a time (Explorer)." }}</small></span>
        <div class="seg" role="radiogroup" aria-label="View">
          <button v-if="!phone" role="radio" :class="{ on: view === 'tree' }" :aria-checked="view === 'tree'" @click="setView('tree')">Tree</button>
          <button role="radio" :class="{ on: view === 'panel' }" :aria-checked="view === 'panel'" @click="setView('panel')">{{ phone ? "List" : "Panels" }}</button>
          <button role="radio" :class="{ on: view === 'browse' }" :aria-checked="view === 'browse'" @click="setView('browse')">{{ phone ? "Tiles" : "Explorer" }}</button>
        </div>
      </div>
      <!-- the desktop app only -->
      <template v-if="isDesktopApp">
        <label class="srow tog"><span class="lbl"><b>Start with the computer</b><small class="wrap">Notes opens when you sign in to your computer.</small></span>
          <input type="checkbox" :checked="desk.autostart" @change="setAutostart($event.target.checked)" /></label>
        <label class="srow tog"><span class="lbl"><b>Keep running when closed</b><small class="wrap">Closing the window leaves Notes by the clock, so it opens again at once. Quit from its icon there.</small></span>
          <input type="checkbox" :checked="desk.keepRunning" @change="setKeepRunning($event.target.checked)" /></label>
      </template>
    </div>
  </section>
</template>
