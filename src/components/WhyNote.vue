<script setup>
import Icon from "./Icon.vue";

// A line saying something failed, with the full reason in a tip that can be copied (core/tip.js): rest the mouse on it,
// reach it with the keyboard, or tap it.
defineProps({ text: { type: String, required: true }, why: { type: String, default: "" } }); // no why: the text says it all
</script>

<template>
  <span class="why-line" role="alert"><button v-if="why" type="button" class="srv-err why-note" :data-why="why" data-why-open>{{ text }}<Icon name="info" :size="14" /></button><span v-else class="srv-err">{{ text }}</span></span>
</template>
