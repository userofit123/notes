<script setup>
import { onMounted, ref } from "vue";
import { desktopApp, desk } from "../../core/desktopApp.js";
import { noServer } from "../../core/server.js";
import { update, checkUpdate, appBehind, serverBehind, openRelease, setReleaseToken, self, getUpdate, installUpdate, lookForUpdate, auto, setAuto } from "../../core/update.js";
import Icon from "../Icon.vue";
import { errorLog, errorText, clearErrors } from "../../core/errorLog.js";
import { notebook } from "../../stores/notebook.js";
import { toast } from "../../stores/notes.js";

// Settings > About: what Notes is, the versions of this app and the server, whether a newer Notes is out, and
// where it comes from (its repository, releases and license).
const inApp = !!(window.notesApp?.desktop || window.notesApp?.android);
const REPO = "https://github.com/userofit123/notes";
const isAndroid = !!window.notesApp?.android;
onMounted(() => (inApp ? lookForUpdate(true) : checkUpdate()));
const check = () => (inApp ? lookForUpdate(true) : checkUpdate(true));
const pct = () => (self.pct >= 0 ? ` ${Math.round(self.pct * 100)}%` : "");
const token = ref(""), tokenErr = ref("");
async function saveToken() {
  tokenErr.value = "";
  try { await setReleaseToken(token.value); token.value = ""; } catch { tokenErr.value = "That doesn't look like a GitHub token."; }
}
// What went wrong on this device (core/errorLog.js), to copy for a bug report; nothing of it is sent anywhere
async function copyErrors() {
  try { await navigator.clipboard.writeText(`Notes ${update.app || desk.version || ""}\n${errorText()}`); toast("Copied", { key: "errors", life: 1800 }); }
  catch { toast("Couldn't copy it", { level: "warn" }); }
}
// The licenses of the font and libraries, from the app's own files (scripts/licenses.mjs)
const made = ref(""), madeOpen = ref(false);
async function showMade() {
  if (madeOpen.value) { madeOpen.value = false; return; }
  try {
    if (!made.value) {
      const r = await fetch(new URL("licenses.txt", document.baseURI));
      // (a server answers a file it doesn't have with the page)
      if (!r.ok || /text\/html/.test(r.headers.get("content-type") ?? "")) throw new Error(String(r.status));
      made.value = await r.text();
    }
    madeOpen.value = true;
  } catch { toast("Couldn't read the licenses", { message: "Try again when Notes is connected.", level: "warn", key: "licenses" }); }
}
const ERR = { private: "Notes' releases can't be read without a GitHub token.", token: "GitHub refused the token.", unreachable: "GitHub isn't answering just now." };
</script>

<template>
  <div class="set-tab">
    <section class="set-sec" aria-labelledby="ab-cal">
      <h3 id="ab-cal">Notes</h3>
      <p class="muted set-note">Notes for your own server: rich or Markdown notes with pictures, in folders, the same on all your devices. They work offline too.</p>
      <p class="set-row">{{ inApp ? "This app" : "Notes" }} <b>{{ update.app || desk.version }}</b></p>
      <p v-if="update.server && (inApp || update.server !== update.app)" class="set-row">The server <b>{{ update.server }}</b></p>
    </section>
    <section class="set-sec" aria-labelledby="set-ver">
      <h3 id="set-ver">Updates</h3>
      <template v-if="inApp">
        <label class="set-row">Auto check for updates
          <input type="checkbox" class="switch" :checked="auto.check" @change="setAuto('check', $event.target.checked)" />
        </label>
        <label v-if="self.can" class="set-row">Auto download updates
          <input type="checkbox" class="switch" :checked="auto.download" @change="setAuto('download', $event.target.checked)" />
        </label>
        <!-- only a phone has mobile data to save -->
        <template v-if="isAndroid">
          <label class="set-row">Use mobile data for updates
            <input type="checkbox" class="switch" :checked="auto.data" @change="setAuto('data', $event.target.checked)" />
          </label>
          <p class="muted set-note">Off: Notes checks and downloads by itself only on Wi-Fi. Check now always works.</p>
        </template>
      </template>
      <template v-if="!noServer() || isAndroid">
        <template v-if="self.can">
          <p v-if="self.state === 'ready'" class="set-warn"><Icon name="download" :size="16" /><span><b>Notes {{ self.version }} is ready.</b> {{ desktopApp ? "The app restarts to finish; your notes and settings stay." : "Android asks you to confirm; your notes and settings stay." }}</span></p>
          <p v-else-if="self.state === 'downloading'" class="muted set-note">Downloading Notes {{ self.version }}…{{ pct() }}</p>
          <p v-else-if="self.state === 'checking'" class="muted set-note">Checking for a newer version…</p>
          <p v-else-if="self.state === 'failed'" class="muted set-note">The update didn't download: {{ self.error }}</p>
          <p v-else-if="appBehind()" class="set-warn"><Icon name="download" :size="16" /><span><b>Notes {{ update.latest }} is out.</b> It downloads automatically, or now with Download.</span></p>
        </template>
        <p v-else-if="appBehind()" class="set-warn"><Icon name="download" :size="16" /><span><b>Notes {{ update.latest }} is out.</b> Download it from the release page and install it over this one; your settings stay.</span></p>
        <p v-if="serverBehind()" class="muted set-note">The server can be updated to {{ update.latest }}: in its folder, run <code>git pull</code> and <code>docker compose up -d --build</code>.</p>
        <p v-else-if="(self.current || (update.latest && !appBehind())) && !['ready', 'downloading', 'checking', 'installing'].includes(self.state)" class="muted set-note">You're up to date ({{ update.app || update.latest }}).</p>
        <p v-if="update.error" class="muted set-note">{{ ERR[update.error] }}</p>
        <div class="set-acts">
          <button v-if="self.state === 'ready'" class="btn filled sm" @click="installUpdate"><Icon name="download" :size="15" />{{ desktopApp ? "Restart to update" : "Install" }}</button>
          <button v-else-if="self.can && appBehind() && (self.state === '' || self.state === 'failed')" class="btn tonal sm" @click="getUpdate"><Icon name="download" :size="15" />{{ self.state === "failed" ? "Try again" : "Download" }}</button>
          <button v-if="update.url && ((appBehind() && !self.can) || serverBehind())" class="btn tonal sm" @click="openRelease"><Icon name="external" :size="15" />Release page</button>
          <button class="btn ghost sm" :disabled="update.busy || ['checking', 'downloading'].includes(self.state)" @click="check"><Icon name="refresh" :size="15" />{{ update.busy || self.state === "checking" ? "Checking…" : "Check now" }}</button>
        </div>
        <form v-if="update.canSetToken && (update.error === 'private' || update.error === 'token' || update.token)" class="set-form" @submit.prevent="saveToken">
          <label class="fld">GitHub token (admins)
            <input v-model="token" type="password" autocomplete="off" spellcheck="false" :placeholder="update.token ? 'A token is set' : 'github_pat_…'" />
            <small>A fine-grained token that can only read this repository's contents. It stays on the server.</small>
          </label>
          <p v-if="tokenErr" class="err" role="alert">{{ tokenErr }}</p>
          <div class="set-btns">
            <button v-if="update.token" type="button" class="btn ghost sm" @click="token = ''; saveToken()">Remove</button>
            <button class="btn filled sm" :disabled="!token">Save</button>
          </div>
        </form>
      </template>
    </section>
    <section v-if="errorLog.lines.length || notebook.syncError || notebook.unread" class="set-sec" aria-labelledby="ab-err">
      <h3 id="ab-err">Problems on this device</h3>
      <p v-if="notebook.syncError" class="set-warn"><Icon name="info" :size="16" /><span><b>Notes can't sync just now.</b> {{ notebook.syncError }} Your changes are kept on this device meanwhile.</span></p>
      <p v-if="notebook.unread" class="set-warn"><Icon name="info" :size="16" /><span><b>The server can't read {{ notebook.unread === 1 ? "one" : notebook.unread }} of your notes.</b> Its log says which {{ notebook.unread === 1 ? "file" : "files" }}. Your other notes sync as usual.</span></p>
      <p class="muted set-note">{{ errorLog.lines.length === 1 ? "One thing" : `${errorLog.lines.length} things` }} went wrong here lately, the newest at {{ new Date(errorLog.lines.at(-1)?.at ?? Date.now()).toLocaleString() }}. Copy them for a bug report; they stay on this device.</p>
      <div class="set-acts">
        <button class="btn tonal sm" @click="copyErrors"><Icon name="copy" :size="15" />Copy details</button>
        <button class="btn ghost sm" @click="clearErrors">Clear</button>
      </div>
    </section>
    <section class="set-sec" aria-labelledby="ab-src">
      <h3 id="ab-src">Source and license</h3>
      <ul class="ab-links">
        <li><a :href="REPO" target="_blank" rel="noopener"><Icon name="external" :size="15" />The code on GitHub</a><small>userofit123/notes</small></li>
        <li><a :href="update.url || REPO + '/releases'" target="_blank" rel="noopener"><Icon name="external" :size="15" />What's new</a><small>Release notes for every version</small></li>
        <li><a :href="REPO + '/blob/main/LICENSE'" target="_blank" rel="noopener"><Icon name="external" :size="15" />License</a><small>PolyForm Noncommercial 1.0.0: free to use, change and share, not to sell</small></li>
        <li><button type="button" :aria-expanded="madeOpen" aria-controls="ab-made" @click="showMade"><Icon name="file" :size="15" />Font and library licenses<Icon name="chevron" :size="14" class="ab-chev" :class="{ down: madeOpen }" /></button><small>The work of others that Notes is made with</small>
          <pre v-if="madeOpen" id="ab-made" class="ab-made" tabindex="0" aria-label="Font and library licenses">{{ made }}</pre></li>
      </ul>
    </section>
  </div>
</template>

<style>
.ab-links { list-style: none; margin: 0; padding: 0; display: grid; }
.ab-links li { display: grid; gap: 1px; padding: 10px 0; }
.ab-links li + li { border-top: 1px solid var(--ol); }
.ab-links :is(a, button) { display: inline-flex; align-items: center; gap: 8px; width: max-content; color: var(--acc); font-weight: var(--fw-medium); text-decoration: none; }
.ab-links button { padding: 0; border: 0; background: none; font-family: inherit; font-size: inherit; line-height: inherit; cursor: pointer; }
.ab-links .ab-chev { margin-inline-start: -2px; transition: transform calc(160ms * var(--motion-scale, 1)) var(--ease-out); }
.ab-links .ab-chev.down { transform: rotate(90deg); }
.ab-links :is(a, button):hover { text-decoration: underline; }
.ab-made { margin: 10px 0 0; padding: 12px; max-height: 320px; overflow: auto; overscroll-behavior: contain; white-space: pre-wrap; overflow-wrap: anywhere; border: 1px solid var(--ol); border-radius: var(--r-sm); color: var(--tx2); font-size: var(--fs-small); line-height: 1.5; user-select: text; }
.ab-links small { color: var(--tx2); font-size: var(--fs-small); padding-inline-start: 23px; }
</style>
