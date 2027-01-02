<script setup>
import { fullOf } from "../../lib/when.js";
// A note's details, in plain words: where it's kept, its folder, when it was made and last changed (and on which kind of
// device), and whether this note has reached the server. Shown in a panel beside the open note on a computer, or in a
// small window (a sheet on a phone) for any note (NotesApp: details).
import { computed } from "vue";
import Icon from "../Icon.vue";
import { noServer } from "../../core/server.js";
import { onDevice } from "../../core/device.js";

const props = defineProps({ note: Object, server: String, device: String, folder: String, offline: Boolean, state: String, panel: Boolean, linked: { type: Array, default: () => [] } });
defineEmits(["close", "open"]);

// "your server", or the server by its nickname ("the server Home")
const srv = computed(() => (!props.server || /^this server$/i.test(props.server) ? "your server" : `the server ${props.server}`));
const here = computed(() => (props.device ? props.device.toLowerCase() : "this device"));
const when = fullOf;
const kept = computed(() => {
  const n = props.note;
  if (!n) return "";
  if (n.link) return n.link.where === "server" ? `In a file on ${srv.value}` : `In a file on ${n.link.device ? `the ${n.link.device}` : "this device"}`;
  if (noServer()) return `On ${here.value} only`;
  if (!n.rev) return `On ${here.value} only, for now. It hasn't reached ${srv.value} yet`;
  return props.offline ? `On ${srv.value}, with a copy on ${here.value}` : `On ${srv.value} only. It opens here while the server can be reached`;
});
const saved = computed(() => {
  if (noServer() || props.note?.link) return "";
  return { saved: `Saved to ${srv.value}`, saving: "Saving…", here: "Waiting for the server. Your changes are kept here", file: "Not on your server yet. The book's file is only on this device so far", password: "Waiting for its password. Your changes are kept here", answer: "Waiting for your answer. Your changes are kept here", failed: "Not saved: this device can't keep it" }[props.state] ?? "";
});
const rows = computed(() => {
  const n = props.note;
  if (!n) return [];
  return [
    { icon: n.link ? "linkfile" : noServer() ? "devices" : "server", label: "Stored", value: kept.value },
    n.link && { icon: "file", label: "File", value: [n.link.root, n.link.path || n.link.name].filter(Boolean).join("/").replace(/\/{2,}/g, "/"), mono: true },
    { icon: "folder", label: "Folder", value: props.folder || "No folder" },
    { icon: "clock", label: "Created", value: [when(n.created), n.by?.made && onDevice(n.by.made)].filter(Boolean).join(", ") },
    { icon: "edit", label: "Last edited", value: [when(n.at), n.by?.edited && onDevice(n.by.edited)].filter(Boolean).join(", ") },
    saved.value && { icon: props.state === "saved" ? "check" : "sync", label: "This note", value: saved.value },
    { icon: n.type === "plain" ? "code" : "file", label: "Kind", value: n.type === "plain" ? "Markdown" : "Rich text" },
  ].filter(Boolean);
});
</script>

<template>
  <section class="nb-dets" :class="{ panel }" aria-label="Details">
    <header class="nb-dets-h">
      <h2>Details</h2>
      <button class="ib sm" aria-label="Close the details" :data-tip="panel ? 'Close · Esc' : 'Close'" @click="$emit('close')"><Icon name="close" :size="17" /></button>
    </header>
    <p v-if="note" class="nb-dets-t" dir="auto">{{ note.title?.trim().replace(/^#{1,6}\s+/, "") || "Untitled" }}</p>
    <dl class="nb-dets-l">
      <div v-for="r in rows" :key="r.label" class="nb-dets-r">
        <dt><Icon :name="r.icon" :size="15" />{{ r.label }}</dt>
        <dd :class="{ mono: r.mono }" dir="auto">{{ r.value }}</dd>
      </div>
    </dl>
    <!-- (R, Round B) the notes that link here; a tap opens one. Type [[ in a note to link to another. -->
    <section class="nb-dets-links" aria-label="Linked from">
      <h3><Icon name="link" :size="15" />Linked from<span v-if="linked.length" class="nb-dets-n">{{ linked.length }}</span></h3>
      <p v-if="!linked.length" class="nb-dets-none">No notes link here yet. Type [[ in another note to link to this one.</p>
      <ul v-else>
        <li v-for="l in linked" :key="l.id"><button type="button" class="nb-dets-link" @click="$emit('open', l.id)"><Icon name="file" :size="15" /><span dir="auto">{{ l.name }}</span><small v-if="l.folder" dir="auto">{{ l.folder }}</small></button></li>
      </ul>
    </section>
  </section>
</template>
