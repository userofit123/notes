<script setup>
// (R) A code block in a note: colours for its language (lib/noteFormat.js), a list to choose the language (Auto guesses
// it), and Copy, which copies the code alone. The bar sits on the block's top edge and stays out of the code.
import { computed, ref } from "vue";
import { NodeViewWrapper, NodeViewContent, nodeViewProps } from "@tiptap/vue-3";
import Icon from "../Icon.vue";
import { LANGUAGES } from "../../lib/noteFormat.js";

const props = defineProps(nodeViewProps);
const lang = computed(() => props.node.attrs.language ?? "");
const known = computed(() => (lang.value && !(lang.value in LANGUAGES) ? { [lang.value]: lang.value, ...LANGUAGES } : LANGUAGES));
const copied = ref(false);
let t = 0;
async function copy() {
  try { await navigator.clipboard.writeText(props.node.textContent); }
  catch { const a = document.createElement("textarea"); a.value = props.node.textContent; a.style.cssText = "position:fixed;opacity:0"; document.body.append(a); a.select(); document.execCommand("copy"); a.remove(); }
  copied.value = true; clearTimeout(t); t = setTimeout(() => (copied.value = false), 1500);
}
</script>

<template>
  <NodeViewWrapper class="nb-code" :data-lang="lang || null">
    <div class="nb-code-bar" contenteditable="false">
      <select v-if="editor.isEditable" class="nb-code-lang" :value="lang" aria-label="Language" @change="updateAttributes({ language: $event.target.value || null })" @mousedown.stop>
        <option v-for="(name, k) in known" :key="k" :value="k">{{ name }}</option>
      </select>
      <span v-else class="nb-code-lang ro">{{ known[lang] ?? "Code" }}</span>
      <button type="button" class="nb-code-copy" :class="{ done: copied }" :aria-label="copied ? 'Copied' : 'Copy the code'" @mousedown.prevent @click="copy"><Icon :name="copied ? 'check' : 'copy'" :size="14" />{{ copied ? "Copied" : "Copy" }}</button>
    </div>
    <pre><NodeViewContent as="code" :class="lang ? `language-${lang}` : null" /></pre>
  </NodeViewWrapper>
</template>
