<script setup>
import { notes, dismissToast, holdToast } from "../../stores/notes.js";
import Icon from "../Icon.vue";

// Short pop-ups in the corner (stores/notes.js): the newest at the top, each with its own action and a close button.
// (a "tip" one has only the icon of its own: the class "tip" is the tooltip's, which is not seen until it opens)
function act(n) { n.action?.run?.(); dismissToast(n.id); }
</script>

<template>
  <div class="toasts" role="status" aria-live="polite">
    <TransitionGroup name="toast">
      <div v-for="n in [...notes.toasts].reverse()" :key="n.id" class="toast glass-pop" :class="n.level === 'tip' ? 'info' : n.level" @pointerenter="holdToast(n.id, true)" @pointerleave="holdToast(n.id, false)" @focusin="holdToast(n.id, true)" @focusout="holdToast(n.id, false)">
        <span v-if="n.level === 'busy'" class="t-ic spin"><Icon name="busy" :size="18" /></span>
        <Icon v-else :name="n.level === 'error' ? 'error' : n.level === 'warn' ? 'warn' : n.level === 'tip' ? 'info' : 'check'" :size="18" class="t-ic" />
        <div class="t-txt"><b>{{ n.title }}</b><span v-if="n.message">{{ n.message }}</span></div>
        <button v-if="n.action" class="btn sm tonal t-act" @click="act(n)">{{ n.action.label }}</button>
        <button class="ib sm t-x" aria-label="Close" @click="dismissToast(n.id)"><Icon name="close" :size="16" /></button>
      </div>
    </TransitionGroup>
  </div>
</template>
