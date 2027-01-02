<script setup>
import { clockOf } from "../../lib/when.js";
// (R, Round B) Version history: a note's earlier versions, newest first (one per sitting: stores/notebook.js), each with
// when and on which kind of device. Pick one to read it as it was; "Put this version back" makes it the note's words,
// and what was there becomes a version too, so nothing is lost. A window over the app (a sheet on a phone).
import { computed, nextTick, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import NoteEditor from "./NoteEditor.vue";
import { useBack } from "../../core/back.js";
import { ask } from "../../core/ask.js";
import { versionList, versionOf, restoreVersion, noteById } from "../../stores/notebook.js";
import { toast } from "../../stores/notes.js";
import { openShut } from "../../core/locks.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { phone, onDevice, Cap } from "../../core/device.js";
import { nameOf, plainText } from "../../lib/notebook.js";

const props = defineProps({ id: String });
const emit = defineEmits(["close"]);
const note = computed(() => noteById(props.id));
const box = ref(null);
const list = ref(null), err = ref(""), pick = ref(null), shown = ref(null), busy = ref(false);
// (audit D-M5) what changed: this version's words against the note now, word by word (removed struck through, added
// marked). Long texts compare by line, so it stays quick.
const diffOn = ref(false);
function diffWords(a, b) {
  const lines = a.length + b.length > 6000;
  const A = lines ? a.split(/(\n)/) : a.split(/(\s+)/), B = lines ? b.split(/(\n)/) : b.split(/(\s+)/);
  const n = A.length, m = B.length;
  if (n * m > 4_000_000) return [{ t: b, k: "same" }];
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = []; let i = 0, j = 0;
  const add = (t, k) => { const l = out[out.length - 1]; if (l && l.k === k) l.t += t; else out.push({ t, k }); };
  while (i < n && j < m) { if (A[i] === B[j]) { add(A[i], "same"); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) { add(A[i], "del"); i++; } else { add(B[j], "add"); j++; } }
  while (i < n) add(A[i++], "del"); while (j < m) add(B[j++], "add");
  return out;
}
const diff = computed(() => (diffOn.value && shown.value?.body != null && note.value ? diffWords(plainText(shown.value.body), plainText(note.value.body)) : null));
useBack(() => true, () => (phone.value && pick.value ? (pick.value = null) : emit("close")));
const swipe = useSheetSwipe(() => (phone.value ? box.value : null), () => emit("close"), { handle: ".set-head" });
async function load() {
  err.value = "";
  try { list.value = await versionList(note.value); if (!phone.value && list.value.length) choose(list.value[0]); }
  catch { list.value = list.value ?? []; err.value = "Version history can't be read now. It opens when the server can be reached."; }
}
onMounted(() => { nextTick(() => box.value?.focus({ preventScroll: true })); load(); });
async function choose(v) {
  pick.value = v; shown.value = null;
  try { const got = await versionOf(note.value, v.at); if (pick.value === v) shown.value = got; }
  catch { if (pick.value === v) shown.value = { error: true }; }
}
async function unlock() { const v = pick.value; if (v && shown.value?.shut && (await openShut(shown.value))) choose(v); }
const day = (t) => { const d = new Date(t), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  const same = (a, b) => a.toDateString() === b.toDateString();
  return same(d, now) ? "Today" : same(d, y) ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" }); };
const clock = clockOf;
// (audit D-L18) versions saved in the same minute read apart: their seconds show
const sameMin = (a, b) => Math.floor(a / 60000) === Math.floor(b / 60000);
const clockIn = (t, all) => (all.some((o) => o.at !== t && sameMin(o.at, t)) ? new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" }) : clock(t));
const words = (s) => (plainText(String(s ?? "")).match(/\S+/g) ?? []).length;
const nowWords = computed(() => words(note.value?.body));
const change = computed(() => {
  const s = shown.value; if (!s || s.shut || s.error) return "";
  const w = words(s.body), d = w - nowWords.value;
  return `${w} ${w === 1 ? "word" : "words"}${d ? `, ${Math.abs(d)} ${d > 0 ? "more" : "fewer"} than now` : ", as many as now"}`;
});
async function putBack() {
  const s = shown.value, n = note.value; if (!s || s.shut || !n) return;
  if (!(await ask("Put this version back?", `The note goes back to how it was ${day(pick.value.at).toLowerCase() === "today" ? "today" : "on " + day(pick.value.at)} at ${clock(pick.value.at)}. What's there now is kept as a version, so you can come back to it.`, "Put it back", { danger: false }))) return;
  busy.value = true;
  const back = await restoreVersion(n, s).catch(() => false);
  if (!back) { busy.value = false; toast("This version isn't back yet", { message: "Your newest words have to reach the server first, or they'd be lost. Try again in a moment.", level: "warn", key: "version" }); return; }
  toast("This version is back", { message: "What was there is in Version history.", key: "version" });
  busy.value = false; emit("close");
}
async function copy() {
  const s = shown.value; if (!s || s.shut) return;
  const text = [s.title, plainText(s.body)].filter(Boolean).join("\n\n");
  try { await navigator.clipboard.writeText(text); toast("Copied", { key: "version" }); } catch { toast("Couldn't copy it", { level: "warn" }); }
}
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section v-trap ref="box" class="set glass-pop vh" :class="{ picked: !!pick }" role="dialog" aria-modal="true" aria-labelledby="vh-t" tabindex="-1" @keydown.esc.stop="emit('close')" @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
      <header class="set-head">
        <button v-if="phone && pick" class="ib sm vh-back" aria-label="Back to the versions" @click="pick = null"><Icon name="chevron" :size="18" /></button>
        <h2 id="vh-t">{{ phone && pick ? `${day(pick.at)}, ${clock(pick.at)}` : "Version history" }}</h2>
        <button class="ib sm" aria-label="Close" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="vh-body">
        <nav v-show="!phone || !pick" class="vh-list" aria-label="Versions">
          <p class="vh-for" dir="auto">{{ note ? nameOf(note) : "" }}</p>
          <p v-if="err" class="err" role="alert">{{ err }}</p>
          <div v-if="list === null" class="rd-wait" aria-busy="true"><i v-for="k in 3" :key="k" /></div>
          <div v-else-if="!list.length && !err" class="vh-empty"><Icon name="history" :size="26" /><p><b>No earlier versions yet</b></p><p>Each time you come back to this note and change it, the version before is kept here.</p></div>
          <ul v-else>
            <li><span class="vh-now"><b>Now</b><small>{{ nowWords }} {{ nowWords === 1 ? "word" : "words" }}</small></span></li>
            <li v-for="v in list" :key="v.at">
              <button type="button" class="vh-row" :class="{ on: pick?.at === v.at }" :aria-current="pick?.at === v.at ? 'true' : null" @click="choose(v)">
                <span><b>{{ day(v.at) }}, {{ clockIn(v.at, list) }}</b><small>{{ v.by ? Cap(onDevice(v.by)) : "Earlier version" }}<template v-if="v.enc"> · locked</template></small></span>
                <Icon v-if="phone" name="chevron" :size="16" />
              </button>
            </li>
          </ul>
        </nav>
        <article v-if="!phone || pick" class="vh-show" aria-live="polite">
          <template v-if="!pick"><div class="vh-empty"><p>Pick a version to see it.</p></div></template>
          <div v-else-if="!shown" class="rd-wait" aria-busy="true"><i v-for="k in 4" :key="k" /></div>
          <div v-else-if="shown.error" class="vh-empty"><p>This version can't be read now.</p></div>
          <div v-else-if="shown.shut" class="vh-empty"><Icon name="lock" :size="24" /><p><b>Locked</b></p><p>This version is locked with a password this device doesn't have now (an earlier one, perhaps).</p><button v-if="shown.rec || shown.enc === 1" class="btn tonal sm" @click="unlock"><Icon name="unlock" :size="15" />Unlock</button></div>
          <template v-else>
            <p class="vh-meta">{{ change }}</p>
            <h3 class="vh-title" dir="auto">{{ shown.title || "Untitled" }}</h3>
            <div class="vh-modes seg even" role="radiogroup" aria-label="Show"><button role="radio" :class="{ on: !diffOn }" :aria-checked="!diffOn" @click="diffOn = false">This version</button><button role="radio" :class="{ on: diffOn }" :aria-checked="diffOn" @click="diffOn = true">Changes since</button></div>
            <div v-if="diff" class="vh-read vh-diff" dir="auto"><template v-for="(d, k) in diff" :key="k"><del v-if="d.k === 'del'">{{ d.t }}</del><ins v-else-if="d.k === 'add'">{{ d.t }}</ins><template v-else>{{ d.t }}</template></template></div>
            <div v-else class="vh-read"><NoteEditor :key="pick.at" :id="`version-${pick.at}`" :body="shown.body" :readonly="shown.type === 'plain'" viewing :pictures="false" label="Earlier version" /></div>
          </template>
        </article>
      </div>
      <footer v-if="pick && shown && !shown.shut && !shown.error" class="rd-foot vh-foot">
        <button class="btn ghost sm" @click="copy"><Icon name="copy" :size="15" />Copy</button>
        <button class="btn filled sm" :disabled="busy" @click="putBack"><Icon name="undo" :size="15" />Put this version back</button>
      </footer>
    </section>
  </div>
</template>

<style>
.set.vh { width: min(920px, 100%); height: min(680px, 100%); grid-template-rows: auto minmax(0, 1fr) auto; }
.vh .set-head .ib { position: relative; }
.vh-back .icon { transform: scaleX(-1); }
:dir(rtl) .vh-back .icon { transform: none; }
.vh-body { display: grid; grid-template-columns: 260px minmax(0, 1fr); min-height: 0; }
.vh-list { min-height: 0; overflow-y: auto; padding: 4px 8px 12px 16px; border-inline-end: 1px solid var(--ol); }
.vh-for { margin: 0 0 8px; color: var(--tx2); font-size: var(--fs-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vh-list ul { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
.vh-now, .vh-row span { display: grid; gap: 1px; min-width: 0; }
.vh-now { padding: 8px 10px; }
.vh-now b, .vh-row b { font-weight: var(--fw-medium); font-size: var(--fs-row); }
.vh-now small, .vh-row small { color: var(--tx2); font-size: var(--fs-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vh-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 8px 10px; border: 0; border-radius: var(--r-sm); background: none; color: var(--tx); font: inherit; text-align: start; cursor: pointer; transition: background var(--dur-1) var(--ease-out); }
.vh-row:hover { background: color-mix(in srgb, var(--tx) 6%, transparent); }
.vh-row.on { background: color-mix(in srgb, var(--acc) 14%, transparent); }
.vh-row.on b { color: var(--acc); }
.vh-show { min-height: 0; overflow-y: auto; padding: 8px 24px 24px; }
.vh-meta { margin: 0 0 4px; color: var(--tx3, var(--tx2)); font-size: var(--fs-label); }
.vh-title { margin: 0 0 8px; font-size: 1.18125rem; font-weight: var(--fw-bold); overflow-wrap: anywhere; }
.vh-read .nb-body { padding: 0; }
.vh-empty { display: grid; justify-items: center; gap: 4px; padding: 40px 16px; color: var(--tx2); text-align: center; }
.vh-empty .btn { margin-top: 8px; }
.vh-empty p { margin: 0; max-width: 320px; }
.vh-empty b { color: var(--tx); }
.vh-foot { gap: 8px; }
.vh-foot .btn { gap: 6px; }
/* a phone: the list fills the sheet; a picked version replaces it, with a back arrow */
html.phone .set.vh { width: 100%; height: auto; max-height: min(88dvh, 100%); }
html.phone .vh-body { grid-template-columns: minmax(0, 1fr); }
html.phone .vh-list { border: 0; padding: 4px 12px 12px; }
html.phone .vh-row { min-height: 52px; }
html.phone .vh-show { padding: 4px 16px 16px; }
html.phone .vh-foot { justify-content: stretch; }
html.phone .vh-foot .btn { flex: 1; min-height: 44px; justify-content: center; }
</style>
