<script setup>
import { noServer } from "../../core/server.js";
import { computed } from "vue";
import { notebook, saveFolder, relocked, lockOf } from "../../stores/notebook.js";
import { effective } from "../../lib/settings.js";
import { descendants } from "../../lib/folders.js";
import { setLock, needKey, setUpPassword } from "../../core/locks.js";

// A folder's encryption and lock, in its settings (FolderSettings.vue).
const props = defineProps({ id: String });
const f = computed(() => notebook.folders.find((x) => x.id === props.id));
const own = (k) => (f.value.set && Object.hasOwn(f.value.set, k) ? f.value.set[k] : null);
const up = computed(() => effective("encrypt", { folder: f.value.parent, folders: notebook.folders, account: notebook.settings }));
const upLock = computed(() => lockOf({ folder: f.value.parent, set: {} }));
const LOCKS = { none: "No lock", app: "Notes password", own: "Its own password" };
const inFolder = (n) => n.folder === f.value.id || descendants(notebook.folders, f.value.id).has(n.folder);
async function setEncrypt(v) {
  if (v !== false && !notebook.vault && !(await setUpPassword())) return;
  if (!(await needKey(undefined, { earlier: false }))) return;
  const set = { ...(f.value.set ?? {}) };
  if (v === null) delete set.encrypt; else set.encrypt = v;
  saveFolder(null, f.value.id, { set });
  relocked(inFolder);
}
</script>

<template>
  <section class="grp">
    <h3>Privacy</h3>
    <div class="sbox">
      <!-- encryption is for what goes to a server: notes kept only on this device have no server to hide them from -->
      <div v-if="!noServer()" class="srow col">
        <span class="lbl"><b>Encrypt</b><small class="wrap">{{ notebook.vault ? "Names, words and pictures are encrypted on this device before they reach the server. A linked file isn't: its name and path stay readable, and so do its words if it's on the server. Off: the server keeps these notes as they are." : "Make a Notes password to encrypt your notes before they reach the server." }}</small></span>
        <div class="seg wrap" role="radiogroup" aria-label="Encrypt">
          <button role="radio" :class="{ on: own('encrypt') === null }" :aria-checked="own('encrypt') === null" @click="setEncrypt(null)">{{ up.from === "account" ? "As set for all" : `As ${up.from}` }} ({{ notebook.vault && up.value ? "on" : "off" }})</button>
          <button role="radio" :class="{ on: own('encrypt') === true }" :aria-checked="own('encrypt') === true" @click="setEncrypt(true)">On</button>
          <button role="radio" :class="{ on: own('encrypt') === false }" :aria-checked="own('encrypt') === false" @click="setEncrypt(false)">Off</button>
        </div>
      </div>
      <div class="srow col">
        <span class="lbl"><b>Lock</b><small class="wrap">Locked: it asks before it opens, and locks again when Notes has been away. With its own password, its notes are encrypted with that password everywhere, this device included; linked files aren't.</small></span>
        <div class="seg wrap" role="radiogroup" aria-label="Lock">
          <button role="radio" :class="{ on: own('lock') === null }" :aria-checked="own('lock') === null" @click="setLock(f, 'folder', null)">{{ f.parent ? `Same as ${notebook.folders.find((x) => x.id === f.parent)?.name}` : "Default" }} · {{ LOCKS[upLock.value] }}</button>
          <button v-for="(l, v) in LOCKS" :key="v" role="radio" :class="{ on: own('lock') === v }" :aria-checked="own('lock') === v" @click="own('lock') !== v && setLock(f, 'folder', v)">{{ l }}</button>
        </div>
      </div>
    </div>
  </section>
</template>
