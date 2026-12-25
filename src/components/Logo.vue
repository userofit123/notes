<script setup>
// The app's mark: a note with lines in the look's accent colour. The same drawing as public/icon.svg.
defineProps({ size: { type: Number, default: 52 } });
</script>

<template>
  <svg class="logo" :width="size" :height="size" viewBox="0 0 64 64" aria-hidden="true">
    <rect x="2" y="2" width="60" height="60" rx="16" fill="var(--acc)" />
    <path d="M18 14h28a3 3 0 0 1 3 3v22L38 50H18a3 3 0 0 1-3-3V17a3 3 0 0 1 3-3z" fill="none" stroke="var(--on)" stroke-width="4" stroke-linejoin="round" />
    <path d="M22 24h20M22 32h20M22 40h10" stroke="var(--on)" stroke-width="4" stroke-linecap="round" />
  </svg>
</template>
