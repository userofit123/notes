<script setup>
import { EASE, motionMs } from "../../core/motion.js";
// (R) "how do I close a note? And close all notes?": the notes you have open, each with its own close button (and,
// on a phone, swipe a row sideways to close it), Close all at the top, and Close others on a row's menu (hold it or
// right-click it). Closing never deletes a note and never loses what was typed: the note stays in its folder.
// A sheet on a phone (swipe it down to close), a small window on a computer.
import { nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { phone } from "../../core/device.js";

const props = defineProps({ ids: { type: Array, required: true }, current: { type: String, default: null }, title: { type: Function, required: true }, where: { type: Function, required: true }, shut: { type: Function, required: true } });
const emit = defineEmits(["close", "open", "shut", "shut-others", "shut-all", "menu"]);
useBack(() => true, () => emit("close"));
const box = ref(null);
onMounted(() => nextTick(() => box.value?.focus({ preventScroll: true })));
const swipe = useSheetSwipe(() => (phone.value ? box.value : null), () => emit("close"), { handle: ".set-head" });

// a row swiped sideways past a third of its width (or flicked) slides away and closes that note; less, it springs back.
// (R) The row is moved straight on its element (its own `translate`), not through the list's render: the list's
// re-render on every move ran its "rows moved" step, which wiped the moving row's position on every row but the first.
const drag = { value: null }; // not reactive: nothing in the list is drawn again while a row moves
function rowStart(e, id) { const t = e.touches[0]; drag.value = { id, el: e.currentTarget, x: t.clientX, y: t.clientY, dx: 0, on: false, v: 0, lt: performance.now(), lx: t.clientX }; }
function rowMove(e) {
  const d = drag.value; if (!d) return;
  const t = e.touches[0], dx = t.clientX - d.x, dy = t.clientY - d.y;
  if (!d.on) { if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag.value = null; return; } if (Math.abs(dx) < 10) return; d.on = true; d.x += Math.sign(dx) * 10; }
  e.preventDefault(); e.stopPropagation();
  const now = performance.now(); d.v = (t.clientX - d.lx) / Math.max(1, now - d.lt); d.lt = now; d.lx = t.clientX;
  d.dx = t.clientX - d.x;
  d.el.style.transition = "none";
  d.el.style.translate = `${d.dx}px 0`;
  d.el.style.opacity = String(1 - Math.min(0.6, Math.abs(d.dx) / 400));
}
function rowEnd() {
  const d = drag.value; drag.value = null;
  if (!d?.on) return;
  const el = d.el, w = el.getBoundingClientRect().width, still = motionMs(200) === 0;
  const go = Math.abs(d.dx) > w / 3 || (Math.abs(d.v) > 0.5 && Math.sign(d.v) === Math.sign(d.dx) && Math.abs(d.dx) > 24);
  if (go) {
    const ms = still ? 0 : motionMs(Math.round(Math.max(120, (1 - Math.abs(d.dx) / w) * 220)));
    el.style.transition = ms ? `translate ${ms}ms ${EASE.out}, opacity ${ms}ms ${EASE.out}` : "none";
    el.style.translate = `${Math.sign(d.dx) * w}px 0`; el.style.opacity = "0";
    setTimeout(() => emit("shut", d.id), ms);
  } else {
    el.style.transition = still ? "none" : `translate ${motionMs(220)}ms ${EASE.out}, opacity ${motionMs(220)}ms ${EASE.out}`;
    el.style.translate = ""; el.style.opacity = "";
    setTimeout(() => { el.style.transition = ""; }, 240);
  }
}
function rowCancel() { const d = drag.value; drag.value = null; if (d?.el) { d.el.style.translate = ""; d.el.style.opacity = ""; d.el.style.transition = ""; } }
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section v-trap ref="box" class="set glass-pop on-notes" role="dialog" aria-modal="true" aria-labelledby="on-t" tabindex="-1" @keydown.esc.stop="emit('close')" @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
      <header class="set-head">
        <h2 id="on-t">Open notes <span class="on-n">{{ ids.length }}</span></h2>
        <button v-if="ids.length > 1" class="btn ghost sm" @click="emit('shut-all')">Close all</button>
        <button class="ib sm" aria-label="Close" data-tip="Close" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="set-body">
        <TransitionGroup tag="ul" name="nbl" class="on-list">
          <li v-for="id in ids" :key="id" class="on-row" :class="{ on: id === current }"
              @touchstart="rowStart($event, id)" @touchmove="rowMove" @touchend="rowEnd" @touchcancel="rowCancel" @contextmenu.prevent="emit('menu', $event, id)">
            <button class="on-open" :aria-current="id === current ? 'page' : undefined" @click="emit('open', id)">
              <Icon :name="shut(id) ? 'lock' : 'file'" :size="18" />
              <span class="on-t"><b dir="auto">{{ title(id) }}</b><small dir="auto">{{ id === current ? "On screen · " : "" }}{{ where(id) }}</small></span>
            </button>
            <button class="ib on-x" :aria-label="`Close ${title(id)}`" data-tip="Close" @click="emit('shut', id)"><Icon name="close" :size="18" /></button>
          </li>
        </TransitionGroup>
        <p v-if="ids.length" class="muted on-hint">Closing a note only takes it off this list. It stays in its folder.</p>
        <div v-else class="on-empty">
          <Icon name="opennotes" :size="26" />
          <b>No open notes</b>
          <p class="muted">Notes you open show up here, so you can go back to them in one tap.</p>
        </div>
      </div>
    </section>
  </div>
</template>

<style>
.on-notes { width: min(480px, 100%); height: auto; max-height: min(620px, 100%); grid-template-rows: auto minmax(0, 1fr); }
.on-notes .set-head { gap: 8px; }
.on-notes .set-head h2 { flex: 1; display: flex; align-items: baseline; gap: 8px; }
.on-n { color: var(--tx2); font-size: var(--fs-label); font-weight: var(--fw-medium); font-variant-numeric: tabular-nums; }
.on-notes .set-head .ib { position: relative; }
.on-notes .set-body { display: grid; align-content: start; gap: 10px; padding-bottom: calc(var(--sb, 0px) + 16px); }
.on-list { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; position: relative; }
.on-row { display: flex; align-items: center; gap: 4px; border-radius: var(--r-md); transition: transform var(--dur-2) var(--ease-out), opacity var(--dur-2) var(--ease-out); touch-action: pan-y; }
.on-row.on { background: color-mix(in srgb, var(--acc) 10%, transparent); }
.on-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 6px 4px 6px 12px; border: 0; border-radius: inherit; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
.on-open > .icon { flex: none; color: var(--tx2); }
.on-row.on .on-open > .icon { color: var(--acc); }
@media (hover: hover) and (pointer: fine) { .on-open:hover { background: var(--hover); } }
.on-t { flex: 1; min-width: 0; display: grid; gap: 2px; }
.on-t b { font-weight: var(--fw-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.on-t small { color: var(--tx2); font-size: var(--fs-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.on-x { flex: none; position: relative; width: 44px; height: 44px; color: var(--tx2); }
.on-hint { margin: 4px 12px 0; font-size: var(--fs-label); }
.on-empty { display: grid; justify-items: center; gap: 6px; padding: 20px 16px 28px; text-align: center; }
.on-empty > .icon { color: var(--tx2); margin-bottom: 4px; }
.on-empty b { font-weight: var(--fw-medium); }
.on-empty p { margin: 0; max-width: 32ch; font-size: var(--fs-label); }
</style>
