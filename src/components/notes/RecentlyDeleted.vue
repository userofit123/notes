<script setup>
// (R) Recently deleted: notes and folders deleted in the last 30 days, newest first. Each can be put back where it was
// (a folder with what was in it), or deleted for good now; Empty deletes them all. A window over the app (a sheet on a
// phone), like Files and Settings. stores/notebook.js keeps the list: on the server, or on this device without one.
import { computed, nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";
import { ask } from "../../core/ask.js";
import { trashList, restoreTrash, forgetTrash, KEEP_DELETED } from "../../stores/notebook.js";
import { toast } from "../../stores/notes.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { phone } from "../../core/device.js";

const emit = defineEmits(["close", "open"]);
useBack(() => true, () => emit("close"));
const box = ref(null);
const items = ref(null), err = ref(""), busy = ref(null);
async function load() {
  err.value = "";
  try {
    const t = await trashList();
    items.value = [...(t.folders ?? []).map((f) => ({ ...f, kind: "folder" })), ...(t.notes ?? []).map((n) => ({ ...n, kind: "note" }))].sort((a, z) => z.deleted - a.deleted);
  } catch { items.value = items.value ?? []; err.value = "Recently deleted can't be read now. It opens when the server can be reached."; }
}
onMounted(() => { nextTick(() => box.value?.focus({ preventScroll: true })); load(); });
const swipe = useSheetSwipe(() => (phone.value ? box.value : null), () => emit("close"), { handle: ".set-head" });

const DAY = 86_400_000;
const ago = (t) => { const d = Math.floor((Date.now() - t) / DAY); return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`; };
const left = (t) => { const d = Math.max(0, Math.ceil((t + KEEP_DELETED - Date.now()) / DAY)); return d <= 1 ? "goes for good tomorrow" : `${d} days left`; };
const nameOf = (x) => (x.kind === "folder" ? x.name : x.enc ? "Locked note" : (x.title || x.start?.split(/\n/)[0] || "Untitled").replace(/^#{1,6}\s+/, "").slice(0, 80));
const metaOf = (x) => [x.kind === "folder" ? [x.folders && `${x.folders} ${x.folders === 1 ? "folder" : "folders"}`, x.notes && `${x.notes} ${x.notes === 1 ? "note" : "notes"}`].filter(Boolean).join(", ") || "Empty folder" : x.folderName ? `From ${x.folderName}` : "From All notes", `Deleted ${ago(x.deleted)}`, left(x.deleted)].filter(Boolean).join(" · ");
const preview = (x) => (x.kind === "note" && !x.enc ? String(x.start ?? "").replace(/<[^>]+>/g, " ").replace(/^#{1,6}\s+/gm, "").replace(/\s+/g, " ").trim().slice(0, 140) : "");
const count = computed(() => items.value?.length ?? 0);

async function restore(x) {
  busy.value = x.id;
  try { await restoreTrash(x); items.value = items.value.filter((y) => y !== x); toast(x.kind === "folder" ? `“${nameOf(x)}” is back` : "The note is back", { message: x.kind === "folder" ? "With the folders and notes that were in it." : x.folderName ? `In ${x.folderName}.` : "In All notes.", key: "trash", life: 3500 }); }
  catch (e) { toast("Couldn't put it back", { message: e?.data?.error === "too-many" ? "There's no room for more on the server." : "Try again when the server can be reached.", level: "warn" }); }
  busy.value = null;
}
async function forget(x) {
  if (!(await ask(`Delete “${nameOf(x)}” for good?`, x.kind === "folder" ? "The folder goes for good. The notes that were in it stay where they are now." : "It can't be brought back.", "Delete for good"))) return;
  busy.value = x.id;
  try { await forgetTrash(x); items.value = items.value.filter((y) => y !== x); } catch { toast("Couldn't delete it", { level: "warn" }); }
  busy.value = null;
}
async function emptyAll() {
  if (!(await ask("Empty Recently deleted?", `All ${count.value} ${count.value === 1 ? "item" : "items"} go for good. They can't be brought back.`, "Empty"))) return;
  busy.value = "all";
  try { await forgetTrash("all"); items.value = []; } catch { toast("Couldn't empty it", { level: "warn" }); }
  busy.value = null;
}
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section ref="box" class="set glass-pop rd" role="dialog" aria-modal="true" aria-labelledby="rd-t" tabindex="-1" @keydown.esc.stop="emit('close')" @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
      <header class="set-head">
        <h2 id="rd-t">Recently deleted</h2>
        <button class="ib sm" aria-label="Close" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="set-body">
        <p class="muted rd-lede">Deleted notes and folders wait here for 30 days, then go for good. Put one back to return it to where it was.</p>
        <p v-if="err" class="err" role="alert">{{ err }}</p>
        <div v-if="items === null" class="rd-wait" aria-busy="true"><i v-for="k in 3" :key="k" /></div>
        <div v-else-if="!count && !err" class="rd-empty"><Icon name="trash" :size="28" /><p><b>Nothing here</b></p><p>Notes and folders you delete show up here for 30 days.</p></div>
        <TransitionGroup v-else tag="ul" name="nbl" class="rd-list">
          <li v-for="x in items" :key="x.kind + x.id" class="rd-row">
            <span class="rd-ic"><Icon :name="x.kind === 'folder' ? 'folder' : x.enc ? 'lock' : 'file'" :size="18" /></span>
            <span class="rd-t"><b dir="auto">{{ nameOf(x) }}</b><small v-if="preview(x)" dir="auto">{{ preview(x) }}</small><small class="rd-m">{{ metaOf(x) }}</small></span>
            <span class="rd-acts">
              <button class="btn tonal sm" :disabled="!!busy" @click="restore(x)"><Icon name="undo" :size="15" />Put back</button>
              <button class="ib sm danger-t" :disabled="!!busy" :aria-label="`Delete ${nameOf(x)} for good`" data-tip="Delete for good" @click="forget(x)"><Icon name="trash" :size="16" /></button>
            </span>
          </li>
        </TransitionGroup>
      </div>
      <footer v-if="count" class="rd-foot"><button class="btn ghost sm danger-t" :disabled="!!busy" @click="emptyAll">Empty Recently deleted</button></footer>
    </section>
  </div>
</template>

<style>
.rd { width: min(600px, 100%); height: auto; max-height: min(680px, 100%); grid-template-rows: auto minmax(0, 1fr) auto; } /* (review) as tall as its rows, up to a limit */
.rd .set-body { display: grid; align-content: start; gap: 12px; }
.rd-lede { margin: 0; }
.rd-list { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; position: relative; }
.rd-row { display: flex; align-items: center; gap: 12px; padding: 10px 8px; border-radius: var(--r-md); min-width: 0; }
.rd-row + .rd-row { border-top: 1px solid var(--ol); }
.rd-ic { flex: none; display: grid; place-items: center; width: 36px; height: 36px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--tx) 6%, transparent); color: var(--tx2); }
.rd-t { flex: 1; min-width: 0; display: grid; gap: 2px; }
.rd-t b { font-weight: var(--fw-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-t small { color: var(--tx2); font-size: var(--fs-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-t small.rd-m { color: var(--tx3, var(--tx2)); }
.rd-acts { flex: none; display: flex; align-items: center; gap: 4px; }
.rd-acts .ib, .rd .set-head .ib { position: relative; } /* its 44px touch area (notes.css) stays around it */
.rd-acts .btn { gap: 6px; }
.rd-empty { display: grid; justify-items: center; gap: 4px; padding: 48px 16px; color: var(--tx2); text-align: center; }
.rd-empty p { margin: 0; }
.rd-empty b { color: var(--tx); }
.rd-wait { display: grid; gap: 10px; }
.rd-wait i { display: block; height: 52px; border-radius: var(--r-md); background: color-mix(in srgb, var(--tx) 6%, transparent); animation: rd-pulse 1.2s ease-in-out infinite alternate; }
@keyframes rd-pulse { to { opacity: .5; } }
.rd-foot { display: flex; justify-content: flex-end; padding: 10px 16px calc(10px + var(--sb, 0px)); border-top: 1px solid var(--ol); }
/* a phone: the name gets the whole width, the buttons go on a line under it, well apart */
html.phone .rd-row { flex-wrap: wrap; row-gap: 6px; }
html.phone .rd-t { flex: 1 1 calc(100% - 48px); }
html.phone .rd-acts { flex: 1 1 100%; margin-inline-start: 48px; justify-content: space-between; gap: 16px; }
html.phone .rd-acts .btn, html.phone .rd-acts .ib { min-height: 44px; }
html.phone .rd-acts .ib { width: 44px; }
@media (prefers-reduced-motion: reduce) { .rd-wait i { animation: none; } }
</style>
