<script setup>
import { nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import Logo from "../Logo.vue";
import { vault } from "../../core/vault.js";
import { unlockApp, useRecoveryCode } from "../../core/locks.js";

// Notes, locked: over everything, until the Notes password (or the fingerprint, on Android) is given.
const pw = ref(""), err = ref(""), busy = ref(false), field = ref(null);
async function go(how) {
  if (busy.value || (how !== "bio" && !pw.value)) return;
  busy.value = true; err.value = "";
  const ok = await unlockApp(how === "bio" ? "bio" : pw.value).catch(() => false);
  busy.value = false;
  if (!ok) { err.value = how === "bio" ? "That didn't work. Use your password." : "That password isn't right."; pw.value = ""; nextTick(() => field.value?.focus()); }
}
onMounted(() => { if (vault.bio.on) go("bio"); else field.value?.focus(); });
</script>

<template>
  <div v-trap class="lock-scr" role="dialog" aria-modal="true" aria-labelledby="lock-t">
    <form class="lock-card glass-pop" @submit.prevent="go()">
      <Logo :size="52" />
      <h1 id="lock-t">Notes is locked</h1>
      <p class="muted">Unlock it with your Notes password.</p>
      <input ref="field" v-model="pw" type="password" autocomplete="current-password" placeholder="Notes password" aria-label="Notes password" :aria-invalid="!!err" @input="err = ''" />
      <p v-if="err" class="ask-err" role="alert">{{ err }}</p>
      <button class="btn filled" :disabled="busy || !pw">{{ busy ? "Checking…" : "Unlock" }}</button>
      <button v-if="vault.bio.on" type="button" class="btn tonal" :disabled="busy" @click="go('bio')"><Icon name="finger" :size="18" />Use fingerprint</button>
      <button type="button" class="btn ghost sm" @click="useRecoveryCode().then(() => vault.key && (vault.appLocked = false))">Forgot it? Use the recovery code</button>
    </form>
  </div>
</template>

<style>
.lock-scr { position: fixed; inset: 0; z-index: calc(var(--z-ask) - 50); display: grid; place-items: center; padding: calc(var(--st) + 20px) 20px calc(var(--sb) + 20px); background: var(--bg); background-image: var(--bg-glow, none); }
.lock-card { width: min(380px, 100%); display: grid; justify-items: center; gap: 12px; padding: 32px 24px 24px; border-radius: var(--r-xl); text-align: center; }
.lock-card h1 { font-size: var(--fs-h1); letter-spacing: -.02em; }
.lock-card input, .lock-card .btn.filled, .lock-card .btn.tonal { width: 100%; }
.lock-card .btn.tonal { gap: 8px; }
</style>
