<script setup>
import { computed, nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";
import { noServer } from "../../core/server.js";
import { notebook, saveFolder } from "../../stores/notebook.js";
import { effective } from "../../lib/settings.js";
import FolderSecurity from "./FolderSecurity.vue";

// A folder's own settings: its name, the folder it's in, its colour, and what it does differently from its parent
// ("Same as …" shows what it gets from there, and from where). Every change counts at once.
const props = defineProps({ id: String });
const emit = defineEmits(["close"]);
const f = computed(() => notebook.folders.find((x) => x.id === props.id));
const others = computed(() => notebook.folders.filter((x) => !x.gone && !x.parent && x.id !== props.id).sort((a, b) => a.name.localeCompare(b.name)));
const hasSubs = computed(() => notebook.folders.some((x) => !x.gone && x.parent === props.id));
const name = ref(f.value?.name ?? "");
const box = ref(null), nameEl = ref(null);
useBack(() => true, () => emit("close"));
onMounted(() => nextTick(() => box.value?.focus({ preventScroll: true })));

function rename() { const n = name.value.replace(/\s+/g, " ").trim().slice(0, 80); if (n && n !== f.value.name) saveFolder(n, f.value.id); else name.value = f.value.name; }
const setKey = (k, v) => { const set = { ...(f.value.set ?? {}) }; if (v === null) delete set[k]; else set[k] = v; saveFolder(null, f.value.id, { set }); };
const own = (k) => (f.value.set && Object.hasOwn(f.value.set, k) ? f.value.set[k] : null);
// what it would be without its own: from the folder it's in, or the account
const fromAbove = (k) => effective(k, { folder: f.value.parent, folders: notebook.folders, account: notebook.settings });
// "Default · On" (the account's), or "Same as Work · On" (the folder it's in)
const sameLabel = (k, show) => { const u = fromAbove(k); return `${u.from === "account" ? "Default" : `Same as ${u.from}`} · ${show(u.value)}`; };

const COLORS = [0, 1, 2, 3, 4, 5, 6, 7];
const onOff = (v) => (v ? "On" : "Off");
const TYPES = { rich: "Rich", plain: "Markdown" };
const SORTS = { edited: "Last edited", created: "Created", name: "Name" };
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section ref="box" class="set glass-pop nb-fset" role="dialog" aria-modal="true" aria-labelledby="fset-t" tabindex="-1" @keydown.esc.stop="emit('close')">
      <header class="set-head">
        <h2 id="fset-t"><Icon name="folder" :size="18" :style="Number.isInteger(f.set?.color) && { color: `var(--fc${f.set.color})` }" />Folder settings</h2>
        <button class="ib sm" aria-label="Close folder settings" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="set-body">
        <section class="grp">
          <div class="sbox">
            <label class="srow col"><span class="lbl"><b>Name</b></span>
              <input ref="nameEl" v-model="name" class="fld-in" maxlength="80" dir="auto" @blur="rename" @keydown.enter.prevent="$event.target.blur()" /></label>
            <div class="srow col">
              <span class="lbl"><b>Inside</b><small class="wrap">{{ hasSubs ? "It has folders in it, so it stays at the top." : "Folders go one level deep." }}</small></span>
              <select class="fld-in" :value="f.parent ?? ''" :disabled="hasSubs" aria-label="Inside" @change="saveFolder(null, f.id, { parent: $event.target.value || null })">
                <option value="">The top (no folder)</option>
                <option v-for="o in others" :key="o.id" :value="o.id">{{ o.name }}</option>
              </select>
            </div>
            <div class="srow col">
              <span class="lbl"><b>Colour</b></span>
              <div class="nb-swatches" role="radiogroup" aria-label="Colour">
                <button role="radio" class="nb-sw none" :class="{ on: own('color') === null }" :aria-checked="own('color') === null" aria-label="No colour" @click="setKey('color', null)"><Icon name="close" :size="14" /></button>
                <button v-for="c in COLORS" :key="c" role="radio" class="nb-sw" :class="{ on: own('color') === c }" :aria-checked="own('color') === c" :aria-label="`Colour ${c + 1}`" :style="{ '--c': `var(--fc${c})` }" @click="setKey('color', c)" />
              </div>
            </div>
          </div>
        </section>
        <section class="grp">
          <h3>What this folder does</h3>
          <div class="sbox">
            <div v-if="!noServer()" class="srow col">
              <span class="lbl"><b>Keep offline</b><small class="wrap">Kept on this device, to open without a connection. Off: the notes open only when the server can be reached.</small></span>
              <div class="seg wrap" role="radiogroup" aria-label="Keep offline">
                <button role="radio" :class="{ on: own('offline') === null }" :aria-checked="own('offline') === null" @click="setKey('offline', null)">{{ sameLabel("offline", onOff) }}</button>
                <button role="radio" :class="{ on: own('offline') === true }" :aria-checked="own('offline') === true" @click="setKey('offline', true)">On</button>
                <button role="radio" :class="{ on: own('offline') === false }" :aria-checked="own('offline') === false" @click="setKey('offline', false)">Off</button>
              </div>
            </div>
            <div class="srow col">
              <span class="lbl"><b>New notes are</b></span>
              <div class="seg wrap" role="radiogroup" aria-label="New notes are">
                <button role="radio" :class="{ on: own('type') === null }" :aria-checked="own('type') === null" @click="setKey('type', null)">{{ sameLabel("type", (v) => TYPES[v]) }}</button>
                <button v-for="(l, v) in TYPES" :key="v" role="radio" :class="{ on: own('type') === v }" :aria-checked="own('type') === v" @click="setKey('type', v)">{{ l }}</button>
              </div>
            </div>
            <div class="srow col">
              <span class="lbl"><b>Sort notes by</b></span>
              <div class="seg wrap" role="radiogroup" aria-label="Sort notes by">
                <button role="radio" :class="{ on: own('sort') === null }" :aria-checked="own('sort') === null" @click="setKey('sort', null)">{{ sameLabel("sort", (v) => SORTS[v]) }}</button>
                <button v-for="(l, v) in SORTS" :key="v" role="radio" :class="{ on: own('sort') === v }" :aria-checked="own('sort') === v" @click="setKey('sort', v)">{{ l }}</button>
              </div>
            </div>
          </div>
        </section>
        <FolderSecurity :id="f.id" />
        <p class="set-note nb-fset-note">Folders inside this one use these settings too, unless they set their own. A note can also set its own Keep offline and lock, from its menu.</p>
      </div>
    </section>
  </div>
</template>
