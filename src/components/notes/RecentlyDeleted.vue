<script setup>
// (R) Recently deleted: notes and folders deleted in the last 30 days, newest first. Each can be put back where it was
// (a folder with what was in it), or deleted for good now; Empty deletes them all. A window over the app (a sheet on a
// phone), like Files and Settings. stores/notebook.js keeps the list: on the server, or on this device without one.
import { computed, nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";
import { ask } from "../../core/ask.js";
import { trashList, restoreTrash, forgetTrash, trashNote, trashFolderKids, notebook, KEEP_DELETED } from "../../stores/notebook.js";
import { markdownToHtml, cleanHtml, isHtml } from "../../lib/noteFormat.js";
import { toast } from "../../stores/notes.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { phone } from "../../core/device.js";

const emit = defineEmits(["close", "open"]);
useBack(() => true, () => (peek.value ? closePeek() : emit("close")));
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

// (R) a deleted note opens in a preview to read before putting it back (as it looks when viewed, nothing to edit);
// a deleted folder shows what was in it (those stay where they are now, so a note there opens the same preview)
const peek = ref(null), peekBox = ref(null);
const noPics = (h) => String(h).replace(/<img\b[^>]*>/gi, "");
async function openPeek(x, from = null) {
  if (busy.value) return;
  if (x.kind === "folder") { peek.value = { x, kids: trashFolderKids(x) }; }
  else {
    peek.value = { x, from, html: null };
    try {
      const n = x.live ? x.live : await trashNote(x);
      if (peek.value?.x !== x) return;
      const body = String(n.body ?? "");
      peek.value = { ...peek.value, html: n.enc ? "" : noPics(isHtml(body) ? cleanHtml(body) : markdownToHtml(body)), locked: !!n.enc };
    } catch { if (peek.value?.x === x) peek.value = { ...peek.value, html: "", err: "This note can't be read now. It opens when the server can be reached." }; }
  }
  await nextTick(); peekBox.value?.focus({ preventScroll: true });
}
function closePeek() { const back = peek.value?.from; peek.value = null; if (back) openPeek(back); else nextTick(() => box.value?.focus({ preventScroll: true })); }
const peekOfLive = (n, folder) => openPeek({ kind: "note", id: n.id, title: n.title, live: { body: notebook.notes.find((y) => y.id === n.id)?.body ?? "", title: n.title } }, folder);
async function peekRestore() { const x = peek.value?.x; if (!x || x.live) return; peek.value = null; await restore(x); }
async function peekForget() { const x = peek.value?.x; if (!x || x.live) return; peek.value = null; await forget(x); }

async function restore(x) {
  busy.value = x.id;
  try { await restoreTrash(x); items.value = items.value.filter((y) => y !== x); toast(x.kind === "folder" ? `“${nameOf(x)}” is back` : "The note is back", { message: x.kind === "folder" ? "With the folders and notes that were in it." : x.folderName ? `In ${x.folderName}.` : "In All notes.", key: "trash" }); }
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
    <section v-trap ref="box" class="set glass-pop rd" role="dialog" aria-modal="true" aria-labelledby="rd-t" tabindex="-1" @keydown.esc.stop="emit('close')" @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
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
          <li v-for="x in items" :key="x.kind + x.id" class="rd-row" role="button" tabindex="0" :aria-label="x.kind === 'folder' ? `See what was in ${nameOf(x)}` : `Read ${nameOf(x)}`" @click="(e) => !e.target.closest('.rd-acts') && openPeek(x)" @keydown.enter.self.prevent="openPeek(x)" @keydown.space.self.prevent="openPeek(x)">
            <span class="rd-ic"><Icon :name="x.kind === 'folder' ? 'folder' : x.enc ? 'lock' : 'file'" :size="18" /></span>
            <span class="rd-t"><b dir="auto">{{ nameOf(x) }}</b><small v-if="preview(x)" dir="auto">{{ preview(x) }}</small><small class="rd-m">{{ metaOf(x) }}</small></span>
            <span class="rd-acts">
              <button class="btn tonal sm" :disabled="!!busy" @click="restore(x)"><Icon name="undo" :size="15" />Put back</button>
              <button class="ib sm danger-t" :disabled="!!busy" :aria-label="`Delete ${nameOf(x)} for good`" data-tip="Delete for good" @click="forget(x)"><Icon name="trash" :size="16" /></button>
            </span>
          </li>
        </TransitionGroup>
      </div>
      <Transition name="rd-peek">
        <div v-if="peek" class="rd-peekcatch" @pointerdown.self="closePeek">
          <section v-trap ref="peekBox" class="rd-peek" role="dialog" aria-modal="true" aria-labelledby="rd-pt" tabindex="-1" @keydown.esc.stop="closePeek">
            <header class="rd-ph">
              <button v-if="peek.from" class="ib sm" aria-label="Back" @click="closePeek"><Icon name="chevron" :size="16" class="flip" /></button>
              <span class="rd-ic"><Icon :name="peek.x.kind === 'folder' ? 'folder' : peek.locked ? 'lock' : 'file'" :size="16" /></span>
              <h3 id="rd-pt" dir="auto">{{ peek.x.live ? (peek.x.title || "Untitled") : nameOf(peek.x) }}</h3>
              <button class="ib sm" aria-label="Close" @click="peek = null; nextTick(() => box?.focus({ preventScroll: true }))"><Icon name="close" :size="18" /></button>
            </header>
            <div class="rd-pb">
              <template v-if="peek.x.kind === 'folder'">
                <p class="muted rd-plede">What was in this folder. When it was deleted, these moved up to where the folder was, and they're still there.</p>
                <ul v-if="peek.kids.folders.length || peek.kids.notes.length" class="rd-kids">
                  <li v-for="f in peek.kids.folders" :key="'f' + f.id"><Icon name="folder" :size="16" /><span dir="auto">{{ f.name }}</span></li>
                  <li v-for="n in peek.kids.notes" :key="'n' + n.id"><button class="rd-kid" @click="peekOfLive(n, peek.x)"><Icon name="file" :size="16" /><span dir="auto">{{ n.title || "Untitled" }}</span><Icon name="chevron" :size="14" /></button></li>
                </ul>
                <p v-else class="muted">It was empty.</p>
              </template>
              <p v-else-if="peek.err" class="err" role="alert">{{ peek.err }}</p>
              <p v-else-if="peek.locked" class="muted">This note is locked. Put it back to open it with its password.</p>
              <div v-else-if="peek.html === null" class="rd-wait" aria-busy="true"><i v-for="k in 3" :key="k" /></div>
              <div v-else class="rd-view nb-body" v-html="peek.html || '<p></p>'" />
            </div>
            <footer v-if="!peek.x.live" class="rd-pf">
              <button class="btn ghost sm danger-t" :disabled="!!busy" @click="peekForget"><Icon name="trash" :size="15" />Delete for good</button>
              <button class="btn sm" :disabled="!!busy" @click="peekRestore"><Icon name="undo" :size="15" />Put back</button>
            </footer>
          </section>
        </div>
      </Transition>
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
.rd-wait i { display: block; height: 52px; border-radius: var(--r-md); background: color-mix(in srgb, var(--tx) 6%, transparent); animation: pulse 1.2s ease-in-out infinite; /* (audit C-28) one waiting pulse */ }
.rd-foot { display: flex; justify-content: flex-end; padding: 10px 16px calc(10px + var(--sb, 0px)); border-top: 1px solid var(--ol); }
.rd-row { cursor: pointer; transition: background-color var(--d-hover, 120ms) ease; }
@media (hover: hover) { .rd-row:hover { background: var(--hover); } }
.rd-row:focus-visible { outline: 2px solid var(--acc); outline-offset: -2px; }
.rd { position: relative; }
.rd-peekcatch { position: absolute; inset: 0; z-index: 5; display: grid; place-items: center; padding: 16px; background: color-mix(in srgb, var(--bg) 40%, transparent); border-radius: inherit; }
.rd-peek { width: 100%; max-height: 100%; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; border-radius: var(--r-lg, 14px); background: var(--bg);
  box-shadow: 0 0 0 1px var(--ol), 0 18px 48px -12px color-mix(in srgb, #000 35%, transparent); outline: none; overflow: hidden; }
.rd-ph { display: flex; align-items: center; gap: 10px; padding: 10px 10px 10px 14px; border-bottom: 1px solid var(--ol); }
.rd-ph .rd-ic { width: 28px; height: 28px; }
.rd-ph h3 { flex: 1; min-width: 0; margin: 0; font-size: var(--fs-row); font-weight: var(--fw-bold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-pb { overflow-y: auto; overscroll-behavior: contain; padding: 14px 18px 18px; min-height: 120px; }
.rd-view { font-size: var(--fs-body, 15px); line-height: 1.55; }
.rd-view > :first-child { margin-top: 0; }
.rd-view img { display: none; }
.rd-plede { margin: 0 0 10px; }
.rd-kids { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.rd-kids li { display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 0 8px; color: var(--tx2); }
.rd-kids li:has(> .rd-kid) { padding: 0; }
.rd-kid { all: unset; display: flex; align-items: center; gap: 10px; width: 100%; min-height: 40px; padding: 0 8px; border-radius: var(--r-sm); color: var(--tx); cursor: pointer; box-sizing: border-box; }
.rd-kid span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (hover: hover) { .rd-kid:hover { background: var(--hover); } }
.rd-kid:focus-visible { outline: 2px solid var(--acc); outline-offset: -2px; }
.rd-pf { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 14px calc(10px + var(--sb, 0px)); border-top: 1px solid var(--ol); }
.rd-pf .btn { gap: 6px; }
.rd-peek-enter-active { transition: opacity calc(160ms * var(--motion-scale, 1)) var(--ease-out); } .rd-peek-enter-active .rd-peek { transition: transform calc(200ms * var(--motion-scale, 1)) cubic-bezier(.23,1,.32,1), opacity calc(160ms * var(--motion-scale, 1)) var(--ease-out); }
.rd-peek-leave-active { transition: opacity calc(120ms * var(--motion-scale, 1)) var(--ease-out); } .rd-peek-leave-active .rd-peek { transition: transform calc(120ms * var(--motion-scale, 1)) var(--ease-out), opacity calc(120ms * var(--motion-scale, 1)) var(--ease-out); }
.rd-peek-enter-from, .rd-peek-leave-to { opacity: 0; } .rd-peek-enter-from .rd-peek, .rd-peek-leave-to .rd-peek { transform: scale(.97); opacity: 0; }
/* (review) on a computer the preview is the Recently deleted window itself, turned to the note: one card, not a card
   inside a card. It fills the window edge to edge and keeps its corners */
html:not(.phone) .rd-peekcatch { padding: 0; place-items: stretch; background: none; }
html:not(.phone) .rd-peek { height: 100%; max-height: none; border: 0; box-shadow: none; border-radius: inherit; }
html:not(.phone) .rd-peek-enter-from .rd-peek, html:not(.phone) .rd-peek-leave-to .rd-peek { transform: none; }
html.phone .rd-peekcatch { padding: 0; place-items: end stretch; }
html.phone .rd-peek { border-radius: var(--r-lg, 14px) var(--r-lg, 14px) 0 0; max-height: 92%; }
html.phone .rd-peek-enter-from .rd-peek, html.phone .rd-peek-leave-to .rd-peek { transform: translateY(40px); }
@media (prefers-reduced-motion: reduce) { .rd-peek-enter-from .rd-peek, .rd-peek-leave-to .rd-peek { transform: none !important; } }
/* a phone: the name gets the whole width, the buttons go on a line under it, well apart */
html.phone .rd-row { flex-wrap: wrap; row-gap: 6px; }
html.phone .rd-t { flex: 1 1 calc(100% - 48px); }
html.phone .rd-acts { flex: 1 1 100%; margin-inline-start: 48px; justify-content: space-between; gap: 16px; }
html.phone .rd-acts .btn, html.phone .rd-acts .ib { min-height: 44px; }
html.phone .rd-acts .ib { width: 44px; }
@media (prefers-reduced-motion: reduce) { .rd-wait i { animation: none; } }
</style>
