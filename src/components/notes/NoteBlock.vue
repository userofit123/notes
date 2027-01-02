<script setup>
// A run of notes in a long list, drawn on its own (lib/rowBlocks.js): adding the next one, or changing a note in
// another, doesn't touch it, and the browser skips it whole while it's far from the screen (.n-block, notes.css).
import { onMounted, onUnmounted, ref } from "vue";
import NoteRow from "./NoteRow.vue";
import { scrollPane } from "../../lib/scrollPane.js";
const props = defineProps({ rows: Array, on: String, showPath: Boolean, query: String, desk: Boolean, stack: Boolean, nowAt: Number, fx: Object });
// On a phone it's drawn long before it's in sight: left to itself the browser starts about a screen ahead, and a fast
// swipe can outrun that and show an empty place.
const el = ref(null), near = ref(false);
let seen = null;
onMounted(() => {
  if (!props.stack) return;
  seen = new IntersectionObserver((e) => { near.value = e.at(-1).isIntersecting; }, { root: scrollPane(el.value), rootMargin: "4000px 0px" });
  seen.observe(el.value);
});
onUnmounted(() => seen?.disconnect());
</script>

<template>
  <li ref="el" class="n-block" :class="{ near }" role="presentation" :style="{ '--rows': rows.length }"><ul class="n-rows">
    <NoteRow v-for="r in rows" :key="r.key" :n="r.n" :ver="r.ver" :on="r.key === on" :pin-sec="r.pinSec" :show-path="showPath" :query="query" :desk="desk" :stack="stack" :now-at="nowAt" :fx="fx" />
  </ul></li>
</template>
