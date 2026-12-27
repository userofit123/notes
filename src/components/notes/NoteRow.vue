<script setup>
// One note in the list, on its own (D-1): it draws again only when its own props change, not on every key typed in
// the open note (the list holds hundreds; drawing them all each key made typing lag). `ver` is the note's edit time,
// so a change to the note shows once the list takes it in (NotesApp: listTick).
import Icon from "../Icon.vue";
import { ago } from "../../lib/when.js";
import { nameOf, snippet, textDir } from "../../lib/notebook.js";
import { longPress } from "../../core/menu.js";
const props = defineProps({ n: Object, ver: Number, on: Boolean, pinSec: Boolean, showPath: Boolean, query: String, desk: Boolean, stack: Boolean, nowAt: Number, fx: Object });
const hold = longPress((e) => props.fx.menu(e, props.n));
// the words a search found, as pieces of text: [{ t, m }]
function found(text) {
  const words = (props.query ?? "").trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
  const s = String(text ?? "");
  if (!words.length || !s) return [{ t: s, m: false }];
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return s.split(re).filter(Boolean).map((t) => ({ t, m: words.includes(t.toLowerCase()) }));
}
</script>

<template>
  <li :class="{ 'in-pinned': pinSec }" @contextmenu="fx.menu($event, n)" v-bind="hold">
    <button class="n-item unread" :class="{ on }" :dir="textDir(fx.title(n))" :aria-current="on ? 'true' : undefined" :draggable="desk" @dragstart="fx.drag($event, n)" @click="fx.click($event, n.id)" @auxclick.prevent="$event.button === 1 && fx.tab(n.id)">
      <span class="n-title"><bdi><template v-if="query"><template v-for="(p, i) in found(fx.title(n))" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template></template><template v-else>{{ fx.title(n) }}</template></bdi></span>
      <span v-if="!n.thin && !fx.shut(n) && snippet(n) && snippet(n) !== nameOf(n)" class="n-sum"><template v-if="query"><template v-for="(p, i) in found(snippet(n))" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template></template><template v-else>{{ snippet(n) }}</template></span>
      <span class="n-meta"><Icon v-if="n.pinned" name="pin" :size="13" class="nb-pinmark" aria-label="Pinned" /><bdi class="n-when">{{ ago(n.at, nowAt) }}</bdi><template v-if="showPath && fx.path(n.folder)"><span aria-hidden="true">·</span><bdi>{{ fx.path(n.folder) }}</bdi></template><span v-if="n.missing" class="nb-missing">File missing</span>
        <span v-if="fx.marks(n).length" class="nb-marks"><template v-for="m in fx.marks(n)" :key="m.label"><span v-if="m.text" class="nb-mark-t" :aria-label="m.label">{{ m.text }}</span><Icon v-else :name="m.icon" :size="13" :aria-label="m.label" /></template></span></span>
    </button>
  </li>
</template>
