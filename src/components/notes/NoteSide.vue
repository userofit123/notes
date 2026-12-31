<script setup>
import { computed, defineAsyncComponent } from "vue";
import Icon from "../Icon.vue";
import { lazy } from "../../core/stale.js";
import { nameOf } from "../../lib/notebook.js";
import { editNote, noteById } from "../../stores/notebook.js";

// A second note, beside the first (its menu's "Open beside"): to read one while writing the other. Its own title and
// text; its pictures and other tools are in the main pane (Make main).
const NoteEditor = defineAsyncComponent(lazy(() => import("./NoteEditor.vue")));
const MdEditor = defineAsyncComponent(lazy(() => import("./MdEditor.vue"))); // (R, decision 11) the same Markdown editor as the main pane
const props = defineProps({ id: String });
const emit = defineEmits(["close", "main"]);
const note = computed(() => noteById(props.id));
</script>

<template>
  <section class="n-read nb-side" :aria-label="note ? `Beside: ${nameOf(note)}` : 'Beside'">
    <template v-if="note">
      <div class="n-rbar">
        <span class="nb-side-t"><Icon name="split" :size="15" /><bdi>{{ nameOf(note) }}</bdi></span>
        <span class="grow" />
        <button class="btn ghost sm" @click="emit('main')">Make main</button>
        <button class="ib" aria-label="Close the note beside" data-tip="Close" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </div>
      <div v-if="note.thin" class="n-empty nb-thin"><Icon name="cloud" :size="28" /><p>This note isn't kept on this device. It opens when the server can be reached.</p></div>
      <div v-else class="nb-page">
        <textarea class="nb-title" rows="1" :value="note.title" maxlength="200" placeholder="Title" aria-label="Title" dir="auto" @input="editNote(note.id, { title: $event.target.value.replace(/\n/g, ' ') })" />
        <div v-if="note.type === 'plain'" class="nb-plainwrap"><MdEditor :key="note.id" class="nb-plain" :value="note.body" placeholder="Write in Markdown…" label="Note, in Markdown" spellcheck @input="(v) => editNote(note.id, { body: v })" /></div>
        <NoteEditor v-else :key="note.id + note.type" :id="note.id" :body="note.body" :label="nameOf(note)" @change="(body, id) => editNote(id, { body })" />
      </div>
    </template>
  </section>
</template>
