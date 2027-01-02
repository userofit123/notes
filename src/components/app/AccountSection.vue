<script setup>
import { ref, nextTick } from "vue";
import { session, call, plainHttp } from "../../core/server.js";
import { leave } from "../../core/locks.js";
import { accounts, inApp, isLocalApp, canAddLocal, thisDevice, addLocal, addServer, switchTo, removeAccount, renameAccount, activeAccount } from "../../core/accounts.js";
import { setPref, serverName } from "../../core/prefs.js";
import { notebook } from "../../stores/notebook.js";
import { askText } from "../../core/ask.js";
import { ask } from "../../core/ask.js";
import { toast } from "../../stores/notes.js";
import Icon from "../Icon.vue";

// Settings > Account: who is signed in, the password, and where the notes are kept.

// Another server, by its address: checked, then opened (it shows its own sign-in).
const adding = ref(false), addr = ref(""), addErr = ref(""), addBusy = ref(false), addEl = ref(null);
async function openAdd() { adding.value = true; addErr.value = ""; await nextTick(); addEl.value?.focus(); }
async function add() {
  addErr.value = ""; addBusy.value = true;
  try { await addServer(addr.value); } // reloads into that server
  catch (e) { addErr.value = e.message; addBusy.value = false; }
}
async function remove(a) {
  if (await ask(`Remove ${a.name}?`, a.kind === "local" ? `Its notes stay on ${thisDevice.toLowerCase()}, and come back if you add it again.` : "Its notes stay on that server. You can add it again later.", "Remove")) removeAccount(a.id);
}

// The password: the old one, then the new one twice.
const pw = ref(null), pwErr = ref(""), pwBusy = ref(false);
function openPw() { pw.value = { old: "", next: "", again: "" }; pwErr.value = ""; }
async function savePw() {
  pwErr.value = "";
  if (pw.value.next.length < 8) return (pwErr.value = "The new password needs at least 8 characters.");
  if (pw.value.next !== pw.value.again) return (pwErr.value = "The two new passwords are not the same.");
  pwBusy.value = true;
  try { await call("auth/password", { method: "POST", body: { old: pw.value.old, password: pw.value.next } }); pw.value = null; toast("Password changed", { message: "Your other devices are signed out." }); }
  catch (e) { pwErr.value = e.status === 401 ? "The current password isn't right." : e.status === 429 ? "Too many tries. Wait a few minutes." : "Couldn't change it. Try again."; }
  finally { pwBusy.value = false; }
}
const leaving = ref(""); // (sending what waits takes a moment: which of the two was pressed)
async function out(everywhere) {
  if (everywhere && !(await ask("Sign out everywhere?", "Every device signed in to this account will need the password again.", "Sign out everywhere"))) return;
  leaving.value = everywhere ? "all" : "here";
  try { await leave(thisDevice.toLowerCase(), everywhere); } finally { leaving.value = ""; }
}
const phoneApp = !!window.notesApp?.android;
// A nickname for where notes are kept ("Home server"), shown instead of its address: here, and first along the top bar.
// (R: every setting is this device's own) the nickname is kept on this device only; (audit C-17) one dialog, the same
// words as the top bar's.
async function nickname(a) {
  const open = !a || a.id === activeAccount()?.id;
  const now = (open && notebook.prefs?.nick) || a?.name || "";
  const name = await askText("Nickname for this server", a?.url ? `For ${a.url}. Shown first along the top bar on this device.` : "Shown first along the top bar on this device.", "Save", { value: now, placeholder: "Home server" });
  if (!name?.trim()) return;
  if (a) renameAccount(a.id, name.trim().slice(0, 40));
  if (open) setPref("nick", name.trim().slice(0, 40));
}
const canPassword = () => session.status === "in" && session.via === "password" && !isLocalApp();
</script>

<template>
  <div class="set-tab">
        <p v-if="plainHttp()" class="set-warn" role="note"><Icon name="shield" :size="16" /><span><b>This connection isn't encrypted.</b>
          The server is reached over plain http, so passwords and notes cross the network as plain text. Put it behind a reverse proxy with HTTPS, or give it a certificate (TLS_CERT and TLS_KEY).</span></p>
        <section v-if="session.status === 'in' && !isLocalApp()" class="set-sec" aria-labelledby="set-acc">
          <h3 id="set-acc">Your account</h3>
          <p class="set-who"><Icon name="user" :size="18" /><span>Signed in as <b dir="auto">{{ session.user?.name }}</b></span></p>
          <p v-if="!inApp" class="set-who"><Icon name="server" :size="18" /><span v-if="!/^this server$/i.test(serverName(activeAccount()?.name))">Server nickname: <b dir="auto">{{ serverName(activeAccount()?.name) }}</b></span><span v-else>This server has no nickname yet</span>
            <button class="btn ghost sm" @click="nickname(null)"><Icon name="edit" :size="15" />Nickname</button></p>
          <template v-if="canPassword()">
            <div v-if="!pw" class="set-btns"><button class="btn ghost sm" @click="openPw"><Icon name="key" :size="15" />Change password</button></div>
            <form v-else class="set-form" novalidate @submit.prevent="savePw">
              <label class="fld">Current password<input v-model="pw.old" type="password" autocomplete="current-password" /></label>
              <label class="fld">New password<input v-model="pw.next" type="password" autocomplete="new-password" /><small>At least 8 characters.</small></label>
              <label class="fld">New password again<input v-model="pw.again" type="password" autocomplete="new-password" /></label>
              <p v-if="pwErr" class="err" role="alert">{{ pwErr }}</p>
              <div class="set-btns"><button type="button" class="btn ghost sm" @click="pw = null">Cancel</button><button class="btn filled sm" :disabled="pwBusy">Change password</button></div>
            </form>
          </template>
          <div v-if="session.via === 'password'" class="set-btns">
            <button class="btn ghost sm" :disabled="!!leaving" @click="out(false)">{{ leaving === "here" ? "Signing out…" : "Sign out" }}</button>
            <button class="btn ghost sm" :disabled="!!leaving" @click="out(true)">{{ leaving === "all" ? "Signing out…" : "Sign out everywhere" }}</button>
          </div>
        </section>


        <section class="set-sec" aria-labelledby="set-where">
          <h3 id="set-where">Where notes live</h3>
          <ul class="set-accts">
            <li v-for="a in accounts.list" :key="a.id" :class="{ on: a.id === accounts.active }">
              <Icon :name="a.kind === 'server' ? 'server' : a.kind === 'local' ? 'desks' : 'file'" :size="18" />
              <span class="set-aname"><b dir="auto">{{ a.name }}</b><small v-if="a.url">{{ a.url }}</small><small v-else-if="a.kind === 'local'">On {{ thisDevice.toLowerCase() }}, no server needed</small><small v-else>The server this page came from</small></span>
              <button class="ib sm" :aria-label="`Give ${a.name} a nickname`" data-tip="Nickname" @click="nickname(a)"><Icon name="edit" :size="15" /></button>
              <span v-if="a.id === accounts.active" class="set-open">Open</span>
              <button v-else class="btn ghost sm" @click="switchTo(a.id)">Open</button>
              <!-- a phone's own notes are kept only in the app: they aren't offered for removal, so they can't be lost by a tap -->
              <button v-if="a.kind !== 'here' && accounts.list.length > 1 && !(a.kind === 'local' && phoneApp)" class="ib sm" :aria-label="`Remove ${a.name}`" @click="remove(a)"><Icon name="trash" :size="16" /></button>
            </li>
          </ul>
          <form v-if="adding" class="set-form" novalidate @submit.prevent="add">
            <label class="fld">Server address<input ref="addEl" v-model="addr" inputmode="url" spellcheck="false" autocapitalize="none" placeholder="notes.example:8080" /></label>
            <p v-if="addErr" class="err" role="alert">{{ addErr }}</p>
            <div class="set-btns"><button type="button" class="btn ghost sm" :disabled="addBusy" @click="adding = false">Cancel</button><button class="btn filled sm" :disabled="addBusy || !addr.trim()">{{ addBusy ? "Checking…" : "Connect" }}</button></div>
          </form>
          <div v-else class="set-btns">
            <button class="btn ghost sm" @click="openAdd"><Icon name="plus" :size="15" />Add a server</button>
            <button v-if="canAddLocal()" class="btn ghost sm" @click="addLocal"><Icon name="desks" :size="15" />Keep one on {{ thisDevice.toLowerCase() }}</button>
          </div>
          <p v-if="!inApp" class="muted set-note">Switching here changes which server this page talks to. Your sign-in for each one is kept on this device.</p>
        </section>
  </div>
</template>
