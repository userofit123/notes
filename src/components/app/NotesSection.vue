<script setup>
import { ref } from "vue";
import { noServer } from "../../core/server.js";
import { computed } from "vue";
import { notebook, saveSettings, accountNow, templateNotes } from "../../stores/notebook.js";
import { desk, setAutostart, setKeepRunning } from "../../core/desktopApp.js";
import { isDesktopApp } from "../../core/platform.js";
import { phone } from "../../core/device.js";
import { spelling, LANGS, forgetWords } from "../../core/spell.js";
import { ask } from "../../core/ask.js";
// (R) spelling, this device's own: on or off, its languages (one or more, for notes in two languages), your own words
function toggleLang(code) {
  const i = spelling.langs.indexOf(code);
  if (i >= 0) { if (spelling.langs.length > 1) spelling.langs.splice(i, 1); } else spelling.langs.push(code);
}
async function clearWords() { if (await ask(`Forget your ${spelling.words.length} added ${spelling.words.length === 1 ? "word" : "words"}?`, "They get the red line again where they're spelt that way.", "Forget them")) forgetWords(); }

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
  <section class="grp">
    <h3>Spelling</h3>
    <div class="sbox">
      <div v-if="isDesktopApp" class="srow"><span class="lbl"><b>Your computer's spelling</b><small class="wrap">Misspelt words get your computer's red line, and a right-click on one shows its corrections.</small></span></div>
      <template v-else>
        <label class="srow tog"><span class="lbl"><b>Check spelling</b><small class="wrap">Misspelt words get a red line. Tap one for its corrections.</small></span>
          <input type="checkbox" v-model="spelling.on" /></label>
        <div v-if="spelling.on" class="srow col">
          <span class="lbl"><b>Languages</b><small class="wrap">Pick two or more for notes that mix them. Each is downloaded once, the first time, then works offline.</small></span>
          <div class="sp-langs" role="group" aria-label="Spelling languages">
            <button v-for="(l, code) in LANGS" :key="code" type="button" class="chip sp-lang" :class="{ on: spelling.langs.includes(code) }" :aria-pressed="spelling.langs.includes(code)" @click="toggleLang(code)">{{ l.label }}</button>
          </div>
          <small v-if="spelling.state === 'loading'" class="muted" role="status">Getting the dictionaries…</small>
          <small v-else-if="spelling.state === 'failed'" class="sp-err" role="alert">Couldn't get a dictionary: this device needs a connection the first time a language is used.</small>
        </div>
        <div v-if="spelling.on && spelling.words.length" class="srow"><span class="lbl"><b>Your words</b><small class="wrap">{{ spelling.words.length }} {{ spelling.words.length === 1 ? "word" : "words" }} you added, kept on this device.</small></span>
          <button class="btn ghost sm" @click="clearWords">Forget them</button></div>
      </template>
    </div>
  </section>
</template>

<style>
.sp-langs { display: flex; flex-wrap: wrap; gap: 8px; }
.sp-lang { min-height: 40px; padding: 0 14px; border-radius: 999px; border: 1px solid var(--ol); background: none; color: var(--tx); font: inherit; font-size: var(--fs-small); cursor: pointer; }
.sp-lang.on { border-color: transparent; background: color-mix(in srgb, var(--acc) 16%, transparent); color: var(--acc); font-weight: var(--fw-medium); }
.sp-err { color: var(--down); }
</style>
