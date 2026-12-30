<script setup>
// (R) A book's cover: its own picture (kept with the note, lib/books.js) or, without one, a plain cover with its kind
// on it. size: "row" (the list), "tile" (Tiles), "big" (Details).
import { ref, watch } from "vue";
import Icon from "../Icon.vue";
import { KINDS } from "../../lib/books.js";
import { pictureUrl } from "../../stores/notebook.js";
const props = defineProps({ cover: { type: String, default: null }, kind: { type: String, default: null }, size: { type: String, default: "row" } });
const src = ref(null), failed = ref(false);
watch(() => props.cover, async (id) => { src.value = null; failed.value = false; if (id) src.value = await pictureUrl(id).catch(() => null); }, { immediate: true });
</script>

<template>
  <span class="bkc" :class="['bkc-' + size, { pic: src && !failed }]" aria-hidden="true">
    <img v-if="src && !failed" :src="src" alt="" loading="lazy" decoding="async" draggable="false" @error="failed = true" />
    <Icon v-else name="book" :size="size === 'row' ? 16 : size === 'tile' ? 22 : 30" />
    <span v-if="kind && size !== 'row' && size !== 'tile'" class="bkc-kind">{{ KINDS[kind]?.badge ?? kind.toUpperCase() }}</span>
  </span>
</template>

<style>
.bkc { position: relative; flex: none; display: inline-grid; place-items: center; overflow: hidden; border-radius: 4px; background: linear-gradient(160deg, color-mix(in srgb, var(--acc) 22%, var(--s1, var(--bg))), color-mix(in srgb, var(--acc) 8%, var(--s1, var(--bg)))); color: color-mix(in srgb, var(--acc) 80%, var(--tx)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 10%, transparent); }
.bkc.pic { background: color-mix(in srgb, var(--tx) 6%, transparent); }
.bkc img { width: 100%; height: 100%; object-fit: cover; display: block; }
.bkc.pic::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px color-mix(in srgb, #000 12%, transparent); pointer-events: none; }
.bkc-row { width: 30px; height: 42px; border-radius: 3px; }
.bkc-tile { width: 100%; aspect-ratio: 2 / 3; max-height: 168px; border-radius: 6px; }
.bkc-big { width: 112px; aspect-ratio: 2 / 3; border-radius: 6px; }
.bkc-kind { position: absolute; inset: auto 6px 6px auto; padding: 1px 5px; border-radius: 4px; background: color-mix(in srgb, #000 62%, transparent); color: #fff; font-size: 10px; font-weight: var(--fw-bold); letter-spacing: .02em; line-height: 16px; }
</style>
