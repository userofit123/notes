<script setup>
import { ref, nextTick } from "vue";
import { addServer, chooseHere, thisDevice, canKeepHere } from "../../core/accounts.js";
import Logo from "../Logo.vue";
import Icon from "../Icon.vue";

// The apps' first start: where the notes are kept. On this device on its own (the desktop app runs its own server,
// the Android app keeps them in itself), or on a Notes server. Settings → Account can add the
// other one later.
const here = thisDevice.toLowerCase();
const local = canKeepHere();
const mode = ref(local ? "" : "server"); // "" | "server"
const addr = ref("");
const error = ref("");
const busy = ref(false);
const input = ref(null);
async function toServer() {
  mode.value = "server";
  await nextTick();
  input.value?.focus();
}
async function connect() {
  error.value = "";
  busy.value = true;
  try { await addServer(addr.value); } // reloads into the server's sign-in
  catch (e) { error.value = e.message; busy.value = false; await nextTick(); input.value?.focus(); }
}
</script>

<template>
  <div class="gate">
    <div class="gate-card glass-pop choose">
      <header class="gate-head">
        <Logo :size="52" />
        <h1>{{ local ? "Where should your notes be kept?" : "Connect to your Notes server" }}</h1>
        <p class="muted">{{ local ? "You can add the other one later in Settings." : "Enter the address of the Notes server you run." }}</p>
      </header>

      <template v-if="mode !== 'server'">
        <button type="button" class="pick" @click="toServer">
          <span class="pick-ic"><Icon name="server" :size="20" /></span>
          <span class="pick-txt"><b>On my server</b><small>Connect to the Notes server you run. The same notes on every device.</small></span>
          <Icon name="chevron" :size="16" class="pick-go" />
        </button>
        <button type="button" class="pick" @click="chooseHere">
          <span class="pick-ic"><Icon name="desks" :size="20" /></span>
          <span class="pick-txt"><b>On {{ here }}</b><small>No server needed. Your notes stay on {{ here }}.</small></span>
          <Icon name="chevron" :size="16" class="pick-go" />
        </button>
      </template>

      <form v-else class="choose-form" novalidate @submit.prevent="connect">
        <label class="fld">Server address
          <input ref="input" v-model="addr" inputmode="url" spellcheck="false" autocapitalize="none" autocomplete="url"
            placeholder="notes.example:8080" aria-describedby="addr-hint" :aria-invalid="!!error" />
          <small id="addr-hint">The address you open Notes at in a browser.</small>
        </label>
        <p v-if="error" class="err" role="alert">{{ error }}</p>
        <button class="btn filled" :disabled="busy || !addr.trim()">{{ busy ? "Checking…" : "Connect" }}</button>
        <button v-if="local" type="button" class="btn ghost sm back" :disabled="busy" @click="mode = ''; error = ''">Back</button>
      </form>
    </div>
  </div>
</template>
