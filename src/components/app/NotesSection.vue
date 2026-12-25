<script setup>
import { ref } from "vue";
import { noServer } from "../../core/server.js";
import { notebook, saveSettings } from "../../stores/notebook.js";

// The account's defaults for every folder and note (src/lib/settings.js): a folder or note can set its own. The view is
// this device's own.
const TYPES = { rich: "Rich", plain: "Markdown" };
const SORTS = { edited: "Last edited", created: "Created", name: "Name" };
const view = ref(localStorage.getItem("notes:view") === "browse" ? "browse" : "panel");
function setView(v) { view.value = v; localStorage.setItem("notes:view", v); dispatchEvent(new CustomEvent("notes:view", { detail: v })); }
</script>

<template>
  <section class="grp">
    <h3>Defaults</h3>
    <div class="sbox">
      <label v-if="!noServer()" class="srow tog"><span class="lbl"><b>Keep notes offline</b><small class="wrap">Every folder is kept on this device, to open without a connection, unless a folder turns it off in its settings.</small></span>
        <input type="checkbox" :checked="notebook.settings.offline" @change="saveSettings({ offline: $event.target.checked })" /></label>
      <div class="srow">
        <span class="lbl"><b>New notes are</b><small class="wrap">A folder can choose its own.</small></span>
        <div class="seg" role="radiogroup" aria-label="New notes are">
          <button v-for="(l, v) in TYPES" :key="v" role="radio" :class="{ on: notebook.settings.type === v }" :aria-checked="notebook.settings.type === v" @click="saveSettings({ type: v })">{{ l }}</button>
        </div>
      </div>
      <div class="srow">
        <span class="lbl"><b>Sort notes by</b></span>
        <div class="seg" role="radiogroup" aria-label="Sort notes by">
          <button v-for="(l, v) in SORTS" :key="v" role="radio" :class="{ on: notebook.settings.sort === v }" :aria-checked="notebook.settings.sort === v" @click="saveSettings({ sort: v })">{{ l }}</button>
        </div>
      </div>
    </div>
  </section>
  <section class="grp">
    <h3>On this device</h3>
    <div class="sbox">
      <div class="srow">
        <span class="lbl"><b>View</b><small class="wrap">Folders down the side, or folders and notes as tiles like a file browser.</small></span>
        <div class="seg" role="radiogroup" aria-label="View">
          <button role="radio" :class="{ on: view === 'panel' }" :aria-checked="view === 'panel'" @click="setView('panel')">Side</button>
          <button role="radio" :class="{ on: view === 'browse' }" :aria-checked="view === 'browse'" @click="setView('browse')">Browser</button>
        </div>
      </div>
    </div>
  </section>
</template>
