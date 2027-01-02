<script setup>
// (R) "Open with" Notes: a PDF or a book opened from outside the app (the phone's Files, a mail, the computer's file
// manager) shows in the reader at once, without being added. "Save to Notes" adds it, to the folder picked; closing
// leaves nothing behind. A computer: in the note's place, as Files does; a phone: the whole screen.
import { computed, ref } from "vue";
import { defineAsyncComponent } from "vue";
import Icon from "../Icon.vue";
import { KINDS, sizeText } from "../../lib/books.js";
import { useBack } from "../../core/back.js";
import { openMenu } from "../../core/menu.js";

const BookReader = defineAsyncComponent(() => import("./BookReader.vue"));
const props = defineProps({
  file: { type: Object, required: true }, // a File
  kind: { type: String, required: true },
  folders: { type: /** @type {import("vue").PropType<any[]>} */ (Array), default: () => [] }, // [{ id, name, lvl }] to save into
  saving: { type: Boolean, default: false },
  tabbed: { type: Boolean, default: false }, // a computer: it has a tab, so a press beside it doesn't close it
});
const emit = defineEmits(["close", "save"]);
useBack(() => true, () => emit("close"));
const name = computed(() => props.file.name.replace(/\.[^.]+$/, "") || "Book");
const what = computed(() => `${KINDS[props.kind]?.badge ?? props.kind.toUpperCase()} · ${sizeText(props.file.size)}`);
const title = ref("");
const shown = computed(() => title.value || name.value);
function saveMenu(e) {
  openMenu(e, [
    { head: "Save to" },
    { label: "No folder", icon: "file", run: () => emit("save", null) },
    ...props.folders.map((f) => ({ label: "   ".repeat(f.lvl) + f.name, icon: "folder", run: () => emit("save", f.id) })),
  ]);
}
</script>

<template>
  <div class="set-catch" @pointerdown.self="!tabbed && emit('close')">
    <section class="set glass-pop fb obk" role="dialog" aria-modal="true" aria-labelledby="obk-t" tabindex="-1" @keydown.esc.stop="emit('close')">
      <header class="set-head obk-head">
        <div class="obk-name">
          <h2 id="obk-t"><bdi>{{ shown }}</bdi></h2>
          <small>{{ what }} · not in Notes yet</small>
        </div>
        <button class="btn filled sm obk-save" :disabled="saving" aria-haspopup="menu" @click="saveMenu"><Icon name="download" :size="16" />{{ saving ? "Saving…" : "Save to Notes" }}</button>
        <button class="ib" aria-label="Close" data-tip="Close" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="obk-page">
        <BookReader :file="() => file" :kind="kind" :place="'outside:' + file.name + ':' + file.size" :label="shown" @info="(i) => (title = i?.title || '')" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.obk { display: flex; flex-direction: column; padding: 0; overflow: hidden; }
.obk-head { display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 16px; border-bottom: 1px solid var(--ol); flex: none; }
.obk-name { flex: 1; min-width: 0; }
.obk-name h2 { margin: 0; font-size: var(--fs-row); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.obk-name small { display: block; color: var(--tx2); font-size: var(--fs-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.obk-save { flex: none; display: inline-flex; align-items: center; gap: 6px; position: relative; z-index: 1; } /* above the close button's wider touch area */
.obk-page { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.obk-page > :deep(.bk) { flex: 1; }
/* a computer: the whole note area, as Files has, not a box in the middle */
:global(.nb.desk .set-catch > .fb.obk > *) { max-width: none; }
:global(html.phone .set-catch:has(> .obk)) { padding: 0; }
:global(html.phone .set-catch > .set.obk) { width: 100%; height: 100%; max-height: none; border-radius: 0; padding-top: var(--st, 0px); }
:global(html.phone .set-catch > .set.obk > .obk-head) { padding-top: 10px; }
:global(html.phone .obk > .obk-head::before) { content: none; } /* a page, not a sheet: nothing to drag */
</style>
