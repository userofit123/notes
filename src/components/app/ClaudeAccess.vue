<script setup>
// (R, Round B) Settings → Claude access: Claude can read the notes in folders you choose (server/claude.js), off until
// you turn it on. Read only; locked and encrypted folders are never shared. Kept on your server (it decides what Claude
// may read), so it's the same on every device. The key shows once, when it's made.
import { computed, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { call, serverBase } from "../../core/server.js";
import { ask } from "../../core/ask.js";
import { notebook } from "../../stores/notebook.js";
import { chainOf } from "../../lib/settings.js";
import { toast } from "../../stores/notes.js";

const state = ref(null), err = ref(""), key = ref(""), busy = ref(false);
async function load() { err.value = ""; try { state.value = await call("claude"); } catch { err.value = "This can't be read now. It opens when the server can be reached."; } }
onMounted(load);
const base = computed(() => new URL(serverBase() || location.origin, location.href).origin);
const url = computed(() => `${base.value}/mcp`);
// (review) on plain http the key would cross the network as plain text (a computer of its own is fine)
const plainHttp = computed(() => base.value.startsWith("http:") && !/^http:\/\/(localhost|127\.|\[::1\])/.test(base.value));
const codeCmd = computed(() => (key.value ? `claude mcp add --transport http notes ${base.value}/mcp --header "Authorization: Bearer ${key.value}"` : ""));
const pathOf = (id) => [...chainOf(id, notebook.folders)].reverse().map((f) => f.name).join(" › ");
const rows = computed(() => [{ id: "none", name: "Notes in no folder", depth: 0 },
  ...notebook.folders.filter((f) => !f.gone && !f.link).map((f) => ({ id: f.id, name: f.name, path: pathOf(f.id), depth: chainOf(f.id, notebook.folders).length - 1 }))
    .sort((a, z) => a.path.localeCompare(z.path))]);
const blocked = (id) => state.value?.blocked?.includes(id);
// (coordinator) why a folder can't be shared, in plain words
const WHY = { locked: "Locked", "in-locked": "Inside a locked folder", encrypted: "Set to encrypt", "in-encrypted": "Inside a folder set to encrypt",
  "notebook-encrypted": "Your notes are set to encrypt (Settings, Security)", "notebook-locked": "Notes is locked with a password", linked: "A linked folder" };
const whyOf = (id) => WHY[state.value?.why?.[id]] ?? "Locked or encrypted";
const chosen = (id) => state.value?.folders?.includes(id);
// a chosen folder shares the folders inside it too: those show ticked and can't be unticked on their own
const inChosen = (id) => id !== "none" && chainOf(id, notebook.folders).slice(1).some((f) => chosen(f.id));
async function turnOn() {
  busy.value = true;
  try { key.value = (await call("claude/key", { method: "POST", body: { folders: [] } })).key; await load(); }
  catch { toast("Couldn't turn it on", { message: "Try again when the server can be reached.", level: "warn" }); }
  busy.value = false;
}
async function newKey() {
  if (!(await ask("Make a new key?", "The key Claude uses now stops working. You'll add the new one in Claude.", "Make a new key"))) return;
  await turnOn();
}
async function turnOff() {
  if (!(await ask("Turn off Claude access?", "Claude can't read any of your notes from now on. The key stops working.", "Turn off"))) return;
  busy.value = true;
  try { await call("claude/off", { method: "POST", body: {} }); key.value = ""; await load(); } catch { toast("Couldn't turn it off", { message: "Try again when the server can be reached.", level: "warn" }); }
  busy.value = false;
}
async function toggle(id, on) {
  const next = new Set(state.value.folders);
  if (on) next.add(id); else next.delete(id);
  try { state.value.folders = (await call("claude/folders", { method: "PUT", body: { folders: [...next] } })).folders; }
  catch { toast("Couldn't change it", { message: "Try again when the server can be reached.", level: "warn" }); }
}
async function copy(text, what) { try { await navigator.clipboard.writeText(text); toast(`${what} copied`, { key: "claude", life: 1800 }); } catch { toast("Couldn't copy it", { level: "warn" }); } }
const when = (t) => (t ? new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
</script>

<template>
  <section class="grp ca">
    <h3>Claude access</h3>
    <div class="sbox">
      <p class="ca-lede muted wrap">Claude can read the notes in folders you choose, to answer questions about them. It can't change anything. Locked and encrypted folders are never shared, nor are notes in a folder inside one. This is kept on your server, so it's the same on all your devices. Use your server over HTTPS, so the key never crosses the network as plain text.</p>
      <p v-if="plainHttp" class="ca-warn wrap" role="note"><Icon name="info" :size="15" />This server is reached over plain http. Anyone on the same network could read the key and your shared notes on their way. Set up HTTPS before you turn this on (see the README).</p>
      <p v-if="err" class="err" role="alert">{{ err }}</p>
      <template v-else-if="state">
        <div v-if="!state.on" class="srow">
          <span class="lbl"><b>Off</b><small class="wrap">Claude can't read any of your notes.</small></span>
          <button class="btn tonal sm" :disabled="busy" @click="turnOn">Turn on</button>
        </div>
        <template v-else>
          <div v-if="key" class="ca-key" role="status">
            <p class="wrap"><b>Add this to Claude now.</b> The key shows only this once.</p>
            <span class="ca-k"><small>In Claude Code</small><code>{{ codeCmd }}</code><button class="ib sm" aria-label="Copy the command" data-tip="Copy" @click="copy(codeCmd, 'Command')"><Icon name="copy" :size="16" /></button></span>
            <span class="ca-k"><small>In any other Claude app that adds a server by address and header</small><code>{{ url }}</code><button class="ib sm" aria-label="Copy the address" data-tip="Copy" @click="copy(url, 'Address')"><Icon name="copy" :size="16" /></button></span>
            <span class="ca-k"><small>With the header</small><code>Authorization: Bearer {{ key }}</code><button class="ib sm" aria-label="Copy the header" data-tip="Copy" @click="copy(`Authorization: Bearer ${key}`, 'Header')"><Icon name="copy" :size="16" /></button></span>
            <p class="ca-note wrap">The key goes only in that header, never in the address. Claude reaches your server only where it can be reached, as this app does.</p>
          </div>
          <div class="srow ca-on">
            <span class="lbl"><b>On</b><small class="wrap">Key made {{ when(state.at) }}<template v-if="state.used">, last used {{ when(state.used) }}</template>.</small></span>
            <span class="ca-acts"><button class="btn ghost sm" :disabled="busy" @click="newKey">New key</button><button class="btn ghost sm danger-t" :disabled="busy" @click="turnOff">Turn off</button></span>
          </div>
          <p class="ca-h">Folders Claude can read <small>(with the folders inside them)</small></p>
          <ul class="ca-list">
            <li v-for="r in rows" :key="r.id" :style="{ '--lvl': r.depth }">
              <label class="ca-row" :class="{ off: blocked(r.id) }">
                <Icon :name="r.id === 'none' ? 'inbox' : blocked(r.id) ? 'lock' : 'folder'" :size="16" /><span dir="auto">{{ r.name }}</span>
                <small v-if="blocked(r.id)" class="ca-why">{{ whyOf(r.id) }}</small><small v-else-if="inChosen(r.id)">With its folder</small>
                <input type="checkbox" :checked="!blocked(r.id) && (chosen(r.id) || inChosen(r.id))" :disabled="blocked(r.id) || inChosen(r.id)" :aria-label="`Claude can read ${r.name}`" @change="toggle(r.id, $event.target.checked)" />
              </label>
            </li>
          </ul>
        </template>
      </template>
      <div v-else class="rd-wait" aria-busy="true"><i /></div>
    </div>
  </section>
</template>

<style>
.ca-lede { margin: 0 0 4px; padding: 0; font-size: var(--fs-small); line-height: 1.45; }
.ca-warn { display: flex; gap: 8px; align-items: flex-start; margin: 4px 0 8px; padding: 10px 12px; border-radius: var(--r-md); background: color-mix(in srgb, var(--warn, #e0a030) 14%, transparent); color: var(--tx); font-size: var(--fs-small); line-height: 1.45; }
.ca-warn .icon { flex: none; margin-top: 2px; color: var(--warn, #e0a030); }
.ca .err { margin: 8px 0; }
.ca-key { display: grid; gap: 8px; margin: 8px 0; padding: 12px; border-radius: var(--r-md); background: color-mix(in srgb, var(--acc) 10%, transparent); }
.ca-key p { margin: 0; font-size: var(--fs-small); }
.ca-k { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 2px 8px; }
.ca-k small { grid-column: 1 / -1; color: var(--tx2); font-size: var(--fs-label); }
.ca-k code { min-width: 0; padding: 8px 10px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--bg) 70%, transparent); font: 12.5px/1.4 var(--mono, ui-monospace, monospace); overflow-wrap: anywhere; user-select: all; }
.ca-k .ib { position: relative; }
.ca-note { color: var(--tx2); font-size: var(--fs-label) !important; }
.ca-acts { display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
.ca-h { margin: 12px 0 4px; color: var(--tx2); font-size: var(--fs-label); font-weight: var(--fw-medium); }
.ca-h small { font-weight: normal; }
.ca-list { display: grid; margin: 0 0 8px; padding: 0; list-style: none; }
.ca-row { display: flex; align-items: center; gap: 10px; min-height: 44px; margin-inline: -8px; padding: 0 8px; padding-inline-start: calc(8px + var(--lvl, 0) * 18px); border-radius: var(--r-sm); cursor: pointer; }
.ca-row:hover { background: color-mix(in srgb, var(--tx) 5%, transparent); }
.ca-row input { flex: none; margin: 0; }
.ca-row .icon { flex: none; color: var(--tx2); }
.ca-row span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ca-row small { flex: none; max-width: 55%; color: var(--tx3, var(--tx2)); font-size: var(--fs-label); text-align: end; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
html.phone .ca-row small.ca-why { white-space: normal; }
.ca-row.off { cursor: default; opacity: .6; }
html.phone .ca-row { min-height: 46px; }
html.phone .ca-on { flex-wrap: wrap; }
</style>
