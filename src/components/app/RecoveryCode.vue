<script setup>
import { ref } from "vue";
import Icon from "../Icon.vue";
import { shown, codeSaved } from "../../core/locks.js";
import { saveFile } from "../../lib/saveFile.js";

// The recovery code, once, just after the Notes password is made (or a new code): the only way back in if the password
// is forgotten. Nothing it belongs to is kept until Done (core/locks.js, CS-1).
const copied = ref(false), kept = ref(false);
async function copy() { try { await navigator.clipboard.writeText(shown.code); copied.value = true; } catch {} }
const download = () => saveFile("notes-recovery-code.txt", `Notes recovery code\n\n${shown.code}\n\nKeep it somewhere safe. It unlocks your encrypted notes if you forget your Notes password.\n`, "text/plain");
</script>

<template>
  <div v-if="shown.code" class="ask-catch">
    <div v-trap class="ask glass-pop rc" role="alertdialog" aria-modal="true" aria-labelledby="rc-t" aria-describedby="rc-d">
      <h2 id="rc-t"><Icon name="key" :size="18" />Save your recovery code</h2>
      <p id="rc-d" class="muted">If you forget your Notes password, this code is the only way to open your encrypted notes. It's shown once.</p>
      <code class="rc-code" dir="ltr">{{ shown.code }}</code>
      <div class="rc-acts"><button class="btn tonal sm" @click="copy"><Icon :name="copied ? 'check' : 'copy'" :size="15" />{{ copied ? "Copied" : "Copy" }}</button><button class="btn tonal sm" @click="download"><Icon name="download" :size="15" />Save as a file</button></div>
      <label class="rc-ok"><input type="checkbox" v-model="kept" /> I've saved it somewhere safe</label>
      <div class="ask-btns"><button class="btn filled" :disabled="!kept" @click="kept = false; copied = false; codeSaved()">Done</button></div>
    </div>
  </div>
</template>

<style>
.rc h2 { display: flex; align-items: center; gap: 8px; }
.rc h2 .icon { color: var(--acc); }
.rc-code { display: block; padding: 14px 10px; border-radius: var(--r-md); background: var(--s1); border: 1px solid var(--ol); font-size: .9375rem; letter-spacing: .02em; text-align: center; user-select: all; word-break: break-all; }
.rc-acts { display: flex; gap: 8px; flex-wrap: wrap; }
.rc-ok { display: flex; align-items: center; gap: 8px; font-size: var(--fs-small); }
.rc .rc-ok input[type=checkbox] { flex: none; width: 18px; height: 18px; padding: 0; margin: 0; accent-color: var(--acc); }
</style>
