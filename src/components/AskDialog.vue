<script setup>
import { ref, watch, nextTick } from "vue";
import { asking, answer, submit, useAlt, strength, STRENGTH } from "../core/ask.js";
import Icon from "./Icon.vue";
import SelectBox from "./fields/SelectBox.vue";
import { useBack } from "../core/back.js";

// The "are you sure?" window. Escape, Back or a tap outside means no.
useBack(() => asking.open, () => answer(false));
// The autofocus attribute only works for what is on the page when it loads: focus the box (or the button) when it opens.
const input = ref(null), yes = ref(null);
// Focus goes back where it was when the dialog closes.
let before = null;
watch(() => asking.open && asking.title, async (open) => {
  if (!open) { if (before?.isConnected) before.focus({ preventScroll: true }); before = null; return; }
  before ??= document.activeElement;
  await nextTick();
  const el = asking.input !== null ? input.value : yes.value;
  el?.focus();
  if (el === input.value) el?.select();
}, { flush: "post" });
</script>

<template>
  <Transition name="ask">
    <div v-if="asking.open" class="ask-catch" @pointerdown.self="answer(false)">
      <div class="ask glass-pop" role="alertdialog" aria-modal="true" aria-labelledby="ask-t" :aria-describedby="asking.text ? 'ask-d' : null" v-trap>
        <h2 id="ask-t">{{ asking.title }}</h2>
        <p v-if="asking.text" id="ask-d" class="muted">{{ asking.text }}</p>
        <input v-if="asking.input !== null" ref="input" v-model="asking.input" class="ask-in" :type="asking.password ? 'password' : 'text'" :placeholder="asking.placeholder" :aria-label="asking.password ? asking.placeholder : asking.title"
               :autocomplete="asking.password ? (asking.twice ? 'new-password' : 'current-password') : 'off'" :aria-invalid="!!asking.error" @input="asking.error = ''" @keydown.enter.prevent="asking.twice && !asking.input2 ? $refs.again?.focus() : submit()" />
        <!-- (R, decision 8) how strong the new password looks: a hint, nothing more -->
        <div v-if="asking.twice" class="ask-strength" :data-s="strength(asking.input)" aria-live="polite">
          <span class="ask-bar" aria-hidden="true"><i v-for="k in 4" :key="k" :class="{ on: strength(asking.input) >= k }" /></span>
          <small>{{ asking.input ? STRENGTH[strength(asking.input)] : `At least ${asking.min} characters` }}<template v-if="asking.input && asking.input.length < asking.min"> · at least {{ asking.min }} characters</template></small>
        </div>
        <p v-if="asking.twice && asking.cost && asking.input && strength(asking.input) < 3" class="ask-cost">Too easy to guess. {{ asking.cost }}</p>
        <input v-if="asking.twice" ref="again" v-model="asking.input2" class="ask-in" type="password" placeholder="The same again" aria-label="The same password again" autocomplete="new-password" @input="asking.error = ''" @keydown.enter.prevent="submit()" />
        <div v-if="asking.choices" class="ask-choices" role="radiogroup" :aria-label="asking.title">
          <label v-for="c in asking.choices" :key="c.value" class="ask-choice" :class="{ on: asking.choice === c.value }">
            <input v-model="asking.choice" type="radio" name="ask-choice" :value="c.value" />
            <span class="ask-choice-t"><b>{{ c.label }}</b><small v-if="c.note">{{ c.note }}</small>
              <SelectBox v-if="c.value === 'move' && asking.places" v-model="asking.place" class="ask-place" :options="asking.places.map((p) => [p.value, p.label])" :label="`${c.label}: where`" @focus="asking.choice = 'move'" @update:model-value="asking.choice = 'move'" /></span>
          </label>
        </div>
        <SelectBox v-if="!asking.choices && asking.places" v-model="asking.place" class="ask-place ask-place-solo" :options="asking.places.map((p) => [p.value, p.label])" :label="asking.title" />
        <p v-if="asking.error" class="ask-err" role="alert">{{ asking.error }}</p>
        <button v-if="asking.alt" type="button" class="btn tonal ask-alt" :disabled="asking.busy" @click="useAlt"><Icon name="finger" :size="17" />{{ asking.alt.label }}</button>
        <div class="ask-btns">
          <button class="btn ghost" @click="answer(false)">{{ asking.no || "Cancel" }}</button>
          <button ref="yes" class="btn filled" :class="{ danger: asking.danger && (!asking.choices || asking.choice !== 'move') }" :disabled="(asking.input !== null && !asking.input.trim()) || asking.busy" @click="submit()">{{ asking.busy ? "Checking…" : asking.yes }}</button>
        </div>
      </div>
    </div>
  </Transition>
</template>
