<script setup>
// (R) A code block in a note: colours for its language (lib/noteFormat.js), a list to choose the language (Auto guesses
// it), and Copy, which copies the code alone. The bar sits on the block's top edge and stays out of the code.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { drawDiagram, drawMath } from "../../lib/drawn.js";
import { NodeViewWrapper, NodeViewContent, nodeViewProps } from "@tiptap/vue-3";
import Icon from "../Icon.vue";
import { LANGUAGES } from "../../lib/noteFormat.js";

const props = defineProps(nodeViewProps);
const lang = computed(() => props.node.attrs.language ?? "");
// (audit E-14) whether the note can be written in now: View turns it off after the block is drawn, and the editor's own
// flag isn't watched, so the language list stayed (and a pick changed the note)
const editable = ref(props.editor.isEditable);
const onEd = () => { editable.value = props.editor.isEditable; };
props.editor.on("update", onEd); props.editor.on("transaction", onEd); props.editor.on("focus", onEd);
onBeforeUnmount(() => { props.editor.off("update", onEd); props.editor.off("transaction", onEd); props.editor.off("focus", onEd); });
const known = computed(() => (lang.value && !(lang.value in LANGUAGES) ? { [lang.value]: lang.value, ...LANGUAGES } : LANGUAGES));
// (R, Round B) a diagram (mermaid) or a formula (math, latex) is drawn under its code while you write, and alone in
// View mode (notes.css hides the code then); a mistake shows in plain words instead of the picture
const kind = computed(() => (lang.value === "mermaid" ? "diagram" : ["math", "latex"].includes(lang.value) ? "math" : null));
const picture = ref(null); // { svg } | { html } | { error }
let drawT = 0, drawRun = 0;
async function draw() {
  const run = ++drawRun, code = props.node.textContent;
  const got = kind.value === "diagram" ? await drawDiagram(code) : kind.value === "math" ? await drawMath(code, true) : null;
  if (run !== drawRun) return;
  picture.value = got;
  // (and the one for paper, ahead of time: the browser's own Print can't wait for it)
  if (got?.svg) drawDiagram(code, true);
}
watch(() => [kind.value, props.node.textContent], () => { clearTimeout(drawT); if (!kind.value) { picture.value = null; return; } drawT = setTimeout(draw, picture.value ? 450 : 0); }, { immediate: true });
// Notes turned light or dark (or took other colours), or locked and forgot its drawings: a diagram is drawn again
const again = () => { if (kind.value === "diagram") { clearTimeout(drawT); drawT = setTimeout(draw, 100); } };
const looks = new MutationObserver(again);
looks.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode", "style"] });
addEventListener("notes:relock", again);
onBeforeUnmount(() => { clearTimeout(drawT); looks.disconnect(); removeEventListener("notes:relock", again); });
const copied = ref(false);
let t = 0;
async function copy() {
  try { await navigator.clipboard.writeText(props.node.textContent); }
  catch { const a = document.createElement("textarea"); a.value = props.node.textContent; a.style.cssText = "position:fixed;opacity:0"; document.body.append(a); a.select(); document.execCommand("copy"); a.remove(); }
  copied.value = true; clearTimeout(t); t = setTimeout(() => (copied.value = false), 1500);
}
</script>

<template>
  <NodeViewWrapper class="nb-code" :class="{ drawn: kind }" :data-lang="lang || null">
    <div class="nb-code-bar" contenteditable="false">
      <select v-if="editable" class="nb-code-lang" :value="lang" aria-label="Language" @change="updateAttributes({ language: $event.target.value || null })" @mousedown.stop>
        <option v-for="(name, k) in known" :key="k" :value="k">{{ name }}</option>
      </select>
      <span v-else class="nb-code-lang ro">{{ known[lang] ?? "Code" }}</span>
      <button type="button" class="nb-code-copy" :class="{ done: copied }" :aria-label="copied ? 'Copied' : 'Copy the code'" @mousedown.prevent @click="copy"><Icon :name="copied ? 'check' : 'copy'" :size="14" />{{ copied ? "Copied" : "Copy" }}</button>
    </div>
    <pre><NodeViewContent as="code" :class="lang ? `language-${lang}` : null" /></pre>
    <div v-if="kind" class="nb-drawn" :class="kind" contenteditable="false" :aria-label="kind === 'diagram' ? 'Diagram' : 'Formula'" role="img">
      <p v-if="!picture" class="nb-drawn-wait">Drawing…</p>
      <p v-else-if="picture.error" class="nb-drawn-err"><Icon name="info" :size="14" />{{ kind === "diagram" ? "This diagram can't be drawn yet" : "This formula can't be drawn yet" }}: {{ picture.error }}</p>
      <div v-else-if="picture.svg" class="nb-drawn-svg" v-html="picture.svg" />
      <div v-else class="nb-drawn-math" v-html="picture.html" />
    </div>
  </NodeViewWrapper>
</template>
