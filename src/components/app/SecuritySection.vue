<script setup>
import { computed, onMounted } from "vue";
import Icon from "../Icon.vue";
import { notebook, saveSettings, relocked, encOf, accountNow } from "../../stores/notebook.js";
import { vault, remembers, setRemember, bioCheck, bioForget, lockNow } from "../../core/vault.js";
import { setUpPassword, changePassword, useRecoveryCode, newRecoveryCode, turnOnFingerprint, needKey, turnOffPassword } from "../../core/locks.js";
import { ref } from "vue";
import { noServer } from "../../core/server.js";

// Encryption (the Notes password, and which notes go to the server encrypted by default) and locks (Notes itself,
// when it locks again, and the fingerprint on this phone).
const has = computed(() => !!notebook.vault);
const remember = ref(remembers());
onMounted(bioCheck);
const AFTER = [[0, "At once"], [1, "1 min"], [5, "5 min"], [15, "15 min"], [60, "1 hour"]];
async function setEncrypt(on) { saveSettings({ encrypt: on }); if (on && !(await needKey(undefined, { earlier: false }))) return; relocked((n) => n.enc !== 2 && (encOf(n) === 1) !== (n.enc === 1)); }
async function setAppLock(on) { if (on && !has.value && !(await setUpPassword())) return; saveSettings({ lock: on ? "app" : "none" }); }
async function toggleRemember(on) { remember.value = on; await setRemember(on); }
</script>

<template>
  <section class="grp">
    <h3 v-if="noServer()">Notes password</h3><h3 v-else>Encryption</h3>
    <div class="sbox">
      <div v-if="!has" class="srow col">
        <span v-if="noServer()" class="lbl"><b>Make a Notes password</b><small class="wrap">It locks Notes, and the folders and notes you choose to lock.</small></span>
        <span v-else class="lbl"><b>Encrypt your notes</b><small class="wrap">Make a Notes password, and your notes' names, words and pictures, though not linked files, are encrypted on this device before they reach the server. It also unlocks Notes and the folders you lock.</small></span>
        <button class="btn filled sm sec-go" @click="setUpPassword"><Icon name="lock" :size="16" />Make a Notes password</button>
      </div>
      <template v-else>
        <div class="srow">
          <span class="lbl"><b><Icon name="shield" :size="15" class="sec-ok" />Your Notes password is set</b><small class="wrap">{{ noServer() ? "It unlocks Notes and your locked folders and notes." : vault.key ? "This device has the key, so your encrypted notes open here." : "This device doesn't have the key yet." }}</small></span>
          <button v-if="!vault.key" class="btn tonal sm" @click="needKey()">Unlock</button>
        </div>
        <label v-if="!noServer()" class="srow tog"><span class="lbl"><b>Encrypt notes by default</b><small class="wrap">Every folder is encrypted unless it turns it off in its settings. This goes with your notes, so it's the same on all your devices.</small></span>
          <input type="checkbox" :checked="notebook.settings.encrypt" @change="setEncrypt($event.target.checked)" /></label>
        <label class="srow tog"><span class="lbl"><b>Remember on this device</b><small class="wrap">The key stays here, so your password is asked once. Off: it's asked each time Notes starts, and your encrypted notes stay locked on this device until then.</small></span>
          <input type="checkbox" :checked="remember" @change="toggleRemember($event.target.checked)" /></label>
        <div class="srow sec-btns">
          <button class="btn tonal sm" @click="changePassword">Change password</button>
          <button class="btn ghost sm" @click="newRecoveryCode">New recovery code</button>
          <button class="btn ghost sm" @click="useRecoveryCode">Forgot it? Use the recovery code</button>
          <button class="btn ghost sm danger-t" @click="turnOffPassword">{{ noServer() ? "Remove the Notes password" : "Turn off encryption" }}</button>
        </div>
      </template>
      <div v-if="!noServer()" class="srow">
        <span class="lbl"><b>What the server can still see</b><small class="wrap">When each encrypted note was made and changed, its size, kind, folder and pin, the kind of device, and how many pictures it has. Linked files aren't encrypted, even in an encrypted folder: their name and path stay readable, and so do the words of those on the server. Anyone with the server's files can read all this, and can try to guess your Notes password for as long as they like: a short one is soon found, and then they can read your encrypted notes.</small></span>
      </div>
    </div>
  </section>
  <section class="grp">
    <h3>Locks</h3>
    <div class="sbox">
      <label class="srow tog"><span class="lbl"><b>Lock Notes</b><small class="wrap">Notes asks for your Notes password{{ vault.bio.can ? " or fingerprint" : "" }} when it opens, and after it's been away. It covers the screen; encryption is what keeps your notes unreadable anywhere else.</small></span>
        <input type="checkbox" :checked="notebook.settings.lock === 'app'" @change="setAppLock($event.target.checked)" /></label>
      <div class="srow">
        <span class="lbl"><b>Lock again after</b><small class="wrap">How long Notes, and the folders and notes you've unlocked, stay open once you leave. Just on this device.</small></span>
        <div class="seg sec-after" role="radiogroup" aria-label="Lock again after">
          <button v-for="[v, l] in AFTER" :key="v" role="radio" :class="{ on: accountNow.autolock === v }" :aria-checked="accountNow.autolock === v" @click="saveSettings({ autolock: v })">{{ l }}</button>
        </div>
      </div>
      <label v-if="vault.bio.can && has" class="srow tog"><span class="lbl"><b>Unlock with fingerprint</b><small class="wrap">On this phone, instead of typing your Notes password.</small></span>
        <input type="checkbox" :checked="vault.bio.on" @change="$event.target.checked ? turnOnFingerprint() : bioForget()" /></label>
      <div class="srow col">
        <span class="lbl"><small class="wrap">A folder or a note can be locked too: from its menu, or in a folder's settings. With your Notes password, its words are encrypted before they reach the server; with a password of its own, they're encrypted everywhere, this device included. Linked files aren't encrypted either way. Locks go with your notes, so they're the same on all your devices.</small></span>
        <button v-if="has" class="btn tonal sm sec-go" @click="lockNow(notebook.settings.lock === 'app')"><Icon name="lock" :size="16" />Lock now</button>
      </div>
    </div>
  </section>
</template>

<style>
.sec-go { justify-self: start; gap: 6px; }
.sec-ok { color: var(--ok-fg); vertical-align: -2px; margin-inline-end: 4px; }
.sec-btns { flex-wrap: wrap; justify-content: flex-start; gap: 8px; }
.sec-sel { width: auto; min-width: 150px; }
.danger-t { color: var(--down-fg); }
</style>
