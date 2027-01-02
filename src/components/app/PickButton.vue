<script setup>
// (audit P-L7) The app's own dropdown: a button that shows the choice and opens the app's menu of choices, in place of
// the browser's own <select>, which looked foreign on a phone and a computer alike.
import Icon from "../Icon.vue";
import { computed } from "vue";
import { openMenu } from "../../core/menu.js";

const props = defineProps({ modelValue: { type: [String, Number, null], default: null }, options: { type: /** @type {import("vue").PropType<any[]>} */ (Array), required: true }, label: String, disabled: Boolean });
const emit = defineEmits(["update:modelValue"]);
const current = computed(() => props.options.find((o) => (o.value ?? null) === (props.modelValue ?? null)) ?? props.options[0]);
function pick(e) {
  if (props.disabled) return;
  openMenu(e, props.options.map((o) => ({ label: o.label, icon: (o.value ?? null) === (props.modelValue ?? null) ? "check" : undefined, run: () => emit("update:modelValue", o.value ?? null) })), { at: e.currentTarget.getBoundingClientRect() });
}
</script>

<template>
  <button type="button" class="pickbtn" :disabled="disabled" :aria-label="label ? `${label}: ${current?.label ?? ''}` : undefined" aria-haspopup="menu" @click="pick">
    <span class="pickbtn-t" dir="auto">{{ current?.label }}</span><Icon name="chevron" :size="14" class="pickbtn-c" />
  </button>
</template>

<style>
.pickbtn { display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; max-width: 100%; min-height: 36px; padding: 0 10px 0 12px;
  border: 1px solid var(--ol); border-radius: var(--r-pill, 999px); background: var(--fill, color-mix(in srgb, var(--tx) 5%, transparent)); color: var(--tx); font: inherit; font-size: var(--fs-body); cursor: pointer;
  transition: background-color var(--d-hover, 120ms) ease; }
.pickbtn:disabled { opacity: .5; cursor: default; }
@media (hover: hover) and (pointer: fine) { .pickbtn:not(:disabled):hover { background: color-mix(in srgb, var(--tx) 9%, transparent); } }
.pickbtn:focus-visible { outline: 2px solid var(--acc); outline-offset: 2px; }
.pickbtn-t { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pickbtn-c { flex: none; rotate: 90deg; color: var(--tx2); }
</style>
