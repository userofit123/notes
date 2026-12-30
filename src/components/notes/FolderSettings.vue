<script setup>
import { vSheet } from "../../lib/sheetSwipe.js";
import { computed, nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";
import { noServer } from "../../core/server.js";
import { notebook, saveFolder, templateNotes } from "../../stores/notebook.js";
import { effective, ownSet, DIRS, dirLabels } from "../../lib/settings.js";
import { ancestors, canNest } from "../../lib/folders.js";
import FolderSecurity from "./FolderSecurity.vue";
import PickButton from "../app/PickButton.vue";
import { openMenu } from "../../core/menu.js";

// A folder's own settings: its name, the folder it's in, its colour, and what it does differently from its parent
// ("Same as …" shows what it gets from there, and from where). Every change counts at once.
const props = defineProps({ id: String });
const emit = defineEmits(["close"]);
const f = computed(() => notebook.folders.find((x) => x.id === props.id));
// where it can go: any folder but itself and those inside it, as deep as src/lib/folders.js allows; shown as paths
const pathOf = (id) => [...ancestors(notebook.folders, id).reverse(), id].map((x) => notebook.folders.find((y) => y.id === x)?.name ?? "").join(" › ");
const others = computed(() => notebook.folders.filter((x) => !x.gone && x.id !== props.id && canNest(notebook.folders, props.id, x.id)).map((x) => ({ ...x, path: pathOf(x.id) })).sort((a, b) => a.path.localeCompare(b.path)));
const name = ref(f.value?.name ?? "");
const box = ref(null), nameEl = ref(null);
useBack(() => true, () => emit("close"));
onMounted(() => nextTick(() => box.value?.focus({ preventScroll: true })));

function rename() { const n = name.value.replace(/\s+/g, " ").trim().slice(0, 80); if (n && n !== f.value.name) saveFolder(n, f.value.id); else name.value = f.value.name; }
// (audit N-2) from the folder's whole set, this device's own keys too: built from the server's set alone, one change wiped
// this device's colour, sort and the rest
const setKey = (k, v) => { const set = { ...ownSet("folder", f.value) }; if (v === null) delete set[k]; else set[k] = v; saveFolder(null, f.value.id, { set }); };
const own = (k) => { const s = ownSet("folder", f.value); return Object.hasOwn(s, k) ? s[k] : null; }; // this device's own, and the lock
// what it would be without its own: from the folder it's in, or the account
const fromAbove = (k) => effective(k, { folder: f.value.parent, folders: notebook.folders, account: notebook.settings });
// "Default · On" (the account's), or "Same as Work · On" (the folder it's in)
const sameLabel = (k, show) => { const u = fromAbove(k); return `${u.from === "account" ? "Default" : `Same as ${u.from}`} · ${show(u.value)}`; };

const COLORS = [0, 1, 2, 3, 4, 5, 6, 7];
const onOff = (v) => (v ? "On" : "Off");
const TYPES = { rich: "Rich", plain: "Markdown" };
const SORTS = { edited: "Last edited", created: "Created", name: "Name" };
// Each choice is a row that says what it is now ("Same as Notes settings · On", or this folder's own); a tap lists the
// choices, the one in use ticked. Easier to read at a glance than three buttons side by side.
// (R) the template its new notes start from: one of the notes in the Templates folder, or a blank note
const tplName = (id) => (id ? notebook.notes.find((n) => n.id === id && !n.gone)?.title || "A template" : "A blank note");
const CHOICES = { offline: [[true, "On"], [false, "Off"]], type: Object.entries(TYPES), sort: Object.entries(SORTS), get template() { return [["", "A blank note"], ...templateNotes().map((t) => [t.id, t.title || "Untitled"])]; } };
// (R, decision 18) the order's direction, in words for the order this folder uses
const sortHere = () => effective("sort", { folder: f.value.id, folders: notebook.folders, account: notebook.settings }).value;
Object.defineProperty(CHOICES, "dir", { get: () => DIRS.map((d) => [d, dirLabels(sortHere())[d]]), enumerable: true });
const SHOW = { offline: onOff, type: (v) => TYPES[v], sort: (v) => SORTS[v], dir: (v) => dirLabels(sortHere())[v === "up" ? "up" : "down"], template: tplName };
const valueOf = (k) => (own(k) === null ? sameLabel(k, SHOW[k]).replace(/^Default · /, "Same as your settings · ") : SHOW[k](own(k)));
const choose = (e, k) => openMenu(e, [
  { label: sameLabel(k, SHOW[k]).replace(/^Default · /, "Same as your settings · "), icon: own(k) === null ? "check" : "blank", run: () => setKey(k, null) },
  "-",
  ...CHOICES[k].map(([v, l]) => ({ label: l, icon: own(k) === v ? "check" : "blank", run: () => setKey(k, v) })),
], { at: e.currentTarget.getBoundingClientRect() });
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section v-trap ref="box" class="set glass-pop nb-fset" v-sheet="{ close: () => emit('close'), handle: '.set-head' }" role="dialog" aria-modal="true" aria-labelledby="fset-t" tabindex="-1" @keydown.esc.stop="emit('close')">
      <header class="set-head">
        <h2 id="fset-t"><Icon name="folder" :size="18" :style="Number.isInteger(own('color')) && { color: `var(--fc${own('color')})` }" />Folder settings</h2>
        <button class="ib sm" aria-label="Close folder settings" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="set-body">
        <section class="grp">
          <div class="sbox">
            <label class="srow col"><span class="lbl"><b>Name</b></span>
              <input ref="nameEl" v-model="name" class="fld-in" maxlength="80" dir="auto" @blur="rename" @keydown.enter.prevent="$event.target.blur()" /></label>
            <div class="srow col">
              <span class="lbl"><b>Inside</b><small class="wrap">Folders go up to 8 levels deep.</small></span>
              <PickButton class="fld-in" :model-value="f.parent ?? null" :options="[{ value: null, label: 'The top (no folder)' }, ...others.map((o) => ({ value: o.id, label: o.path }))]" label="Inside" @update:model-value="(v) => saveFolder(null, f.id, { parent: v || null })" />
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
            <button v-if="!noServer()" type="button" class="srow nb-pickrow" aria-haspopup="menu" @click="choose($event, 'offline')">
              <span class="lbl"><b>Keep offline</b><small class="wrap">Kept on this device, to open without a connection. Off: the notes open only when the server can be reached.</small><small class="nb-pickv">{{ valueOf("offline") }}</small></span><Icon name="chevron" :size="16" class="nb-pickc" />
            </button>
            <button type="button" class="srow nb-pickrow" aria-haspopup="menu" @click="choose($event, 'type')">
              <span class="lbl"><b>New notes are</b><small class="nb-pickv">{{ valueOf("type") }}</small></span><Icon name="chevron" :size="16" class="nb-pickc" />
            </button>
            <button type="button" class="srow nb-pickrow" aria-haspopup="menu" @click="choose($event, 'template')">
              <span class="lbl"><b>New notes start from</b><small class="wrap">A note in your Templates folder, filled in with today's date where it says {{ "\{\{date\}\}" }}.</small><small class="nb-pickv">{{ valueOf("template") }}</small></span><Icon name="chevron" :size="16" class="nb-pickc" />
            </button>
            <button type="button" class="srow nb-pickrow" aria-haspopup="menu" @click="choose($event, 'sort')">
              <span class="lbl"><b>Sort notes by</b><small class="nb-pickv">{{ valueOf("sort") }}</small></span><Icon name="chevron" :size="16" class="nb-pickc" />
            </button>
            <button type="button" class="srow nb-pickrow" aria-haspopup="menu" @click="choose($event, 'dir')">
              <span class="lbl"><b>Order</b><small class="nb-pickv">{{ valueOf("dir") }}</small></span><Icon name="chevron" :size="16" class="nb-pickc" />
            </button>
          </div>
        </section>
        <FolderSecurity :id="f.id" />
        <p class="set-note nb-fset-note">Folders inside this one use these settings too, unless they set their own. A note can also set its own Keep offline and lock, from its menu.</p>
      </div>
    </section>
  </div>
</template>
