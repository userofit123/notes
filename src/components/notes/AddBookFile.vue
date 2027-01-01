<script setup>
// (R) A book whose file is gone (put back from a backup without the books): its file is picked again, into the same note.
import { ref } from "vue";
import { giveBookFile } from "../../stores/notebook.js";
import { toast } from "../../stores/notes.js";
import { pickAccept } from "../../lib/books.js";
import Icon from "../Icon.vue";

const props = defineProps({ id: { type: String, required: true } });
const busy = ref(false);
async function add(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  busy.value = true;
  const { error } = await giveBookFile(props.id, file).catch(() => ({ error: "The file couldn't be read." }));
  busy.value = false;
  if (error) toast("The file wasn't added", { message: error, level: "error" });
}
</script>

<template>
  <label class="btn tonal sm bk-file" :class="{ off: busy }"><Icon name="upload" :size="15" />{{ busy ? "Adding…" : "Add the file" }}<input type="file" :accept="pickAccept()" :disabled="busy" @change="add" /></label>
</template>
