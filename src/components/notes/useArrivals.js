// What comes from outside Notes: shared things, opened files, the widget and shortcuts, one after the other.
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, toRaw, watch } from "vue";
import { toast, dismissToast } from "../../stores/notes.js";
import { notebook, addBook, bookKind } from "../../stores/notebook.js";
import { onIncoming, fileFromApp, arrivals, arrived, nextTurn, heldFor } from "../../core/incoming.js";
import { cantSay } from "../../lib/books.js";
import { vault } from "../../core/vault.js";

export function useArrivals({ screen, noteList, newNotes, pages, win, props, open }) {
  const { lvl, desk } = screen;
  const { folderRows } = noteList;
  const { dropBlank, openToday, add, comes } = newNotes;
  const { browsing } = pages;

  // (R, Round B) from outside Notes (core/incoming.js): Share from another app opens "Save to Notes"; the widget and the
  // icon's shortcuts open a new note or today's note, ready to type
  const shared = ref(null);
  const asked = shallowRef(null); // { items, note }: what waits while the note asked for from outside is open (note: null, still opening)
  watch(() => [asked.value, lvl.value, win.nitem], () => { const h = asked.value; if (h?.note && (lvl.value !== 2 || win.nitem !== h.note)) asked.value = null; });
  onMounted(() => {
    if (props.solo) return;
    const stop = onIncoming((item) => {
      dropBlank(false);
      const open = item.kind === "today" ? openToday : item.kind === "new" ? add : null;
      // (a phone: what already waits would open over the note asked for, so it waits until that note is left)
      const hold = !desk.value && open && arrivals.length ? { items: new Set(arrivals), note: null } : null;
      if (hold) asked.value = hold;
      // (a book from outside would lie over the note: a phone closes it, a computer keeps its tab)
      if (desk.value) outside.value = null; else closeOut();
      if (open) comes(open).finally(() => { if (hold && asked.value === hold) asked.value = heldFor(hold, win.nitem, lvl.value); });
    });
    onUnmounted(stop);
  });
  const sharedDone = () => { arrived(toRaw(shared.value)); shared.value = null; };
  const sharedSaved = (id) => { sharedDone(); open(id); };
  // (R) a PDF or a book opened with Notes from outside: read at once, added only by "Save to Notes" (OutsideBook.vue)
  const outside = ref(null); // { id, file, kind }: the one shown
  // (review) a computer: each book opened from outside has its own tab, after the notes' tabs, marked as not in Notes yet;
  // going to another tab hides it, its tab brings it back, its close (or Save to Notes) ends it
  const outs = ref([]);
  const outName = (o) => o.file.name.replace(/\.[^.]+$/, "") || "Book";
  function showOut(o) { browsing.value = false; outside.value = o; }
  function closeOut(o = outside.value) { if (!o) return; outs.value = outs.value.filter((x) => x.id !== o.id); if (outside.value?.id === o.id) outside.value = null; }
  // a note's tab (or any note opened) takes the note's place back from a book opened from outside
  watch(() => win.nitem, () => { if (desk.value && outside.value) outside.value = null; });
  const outsideSaving = ref(false);
  const outsideFolders = computed(() => folderRows(false).map(({ f, lvl }) => ({ id: f.id, name: f.name, lvl })));
  // What came from outside, each in its turn (core/incoming.js arrivals): never while Notes is locked, and one thing at a
  // time. Only a computer's books don't wait for each other: each has its tab.
  let reading = false, ended = false;
  const mustWait = () => ended || props.solo || !notebook.loaded || vault.appLocked;
  const waiting = () => arrivals.filter((x) => !asked.value?.items.has(x));
  async function nextArrival() {
    const item = mustWait() ? null : nextTurn(waiting(), { desk: desk.value, shared: shared.value, outside: outside.value, reading });
    if (!item) return;
    if (item.kind === "share") { dropBlank(true); shared.value = item; return; }
    reading = true;
    try { await openOutside(item); } finally { reading = false; }
    nextArrival();
  }
  onMounted(nextArrival);
  onUnmounted(() => (ended = true));
  watch(() => [arrivals.length, notebook.loaded, vault.appLocked, shared.value, outside.value, desk.value, asked.value], nextArrival, { flush: "post" });
  // A phone's book from outside covers everything, so what waits for it to close is said, with a way on
  let waitSaid = null;
  const behind = computed(() => (desk.value || !outside.value || mustWait() ? 0 : waiting().length));
  watch(() => [behind.value, outside.value?.id], ([n]) => {
    if (!n) { if (waitSaid) dismissToast(waitSaid); waitSaid = null; return; }
    waitSaid = toast(`${whatWaits(waiting(), "What you shared")} when you close this book`, { key: "waiting", level: "tip", action: { label: "Open now", run: () => closeOut() } });
  });
  const whatWaits = (list, aShare) => (list.length > 1 ? `${list.length} more open` : `${list[0].kind === "share" ? aShare : `“${list[0].files?.[0]?.name ?? "A book"}”`} opens`);
  // "Save to Notes" says itself what opens after it (a phone's notices step back while a sheet is up)
  const afterShared = computed(() => {
    const list = shared.value ? waiting().filter((x) => x !== toRaw(shared.value) && (x.kind === "share" || !desk.value)) : [];
    return list.length ? `${whatWaits(list, "Something else you shared")} when you close this.` : "";
  });
  async function openOutside(item) {
    const [it] = item.files;
    let file;
    try { file = item.files[0] = await fileFromApp(it); } catch (e) { console.warn("Notes: a file from outside didn't come:", e?.message); toast(`${it?.name ?? "The file"} couldn't be opened.`, { level: "error" }); return arrived(item); }
    const got = await bookKind(file).catch((e) => { console.warn("Notes: a file from outside couldn't be read:", e?.message); return null; });
    if (!got?.kind) { toast(`${file.name}: ${cantSay(got)}`, { level: "error" }); return arrived(item); }
    if (mustWait() || asked.value?.items.has(item)) return; // (locked, signed out or a note asked for meanwhile: it waits, read already)
    arrived(item);
    dropBlank(true);
    await nextTick(); // (a change of the open note puts the book shown away: that change comes first)
    const o = { id: "out-" + crypto.randomUUID(), file, kind: got.kind };
    if (desk.value) outs.value = [...outs.value, o];
    showOut(o);
  }
  async function saveOutside(folder) {
    const o = outside.value;
    if (!o || outsideSaving.value) return;
    outsideSaving.value = true;
    try {
      const got = await addBook(o.file, { folder, kind: o.kind });
      if (got?.error) { toast(got.error, { level: "error" }); return; }
      closeOut(o);
      open(got.id);
    } finally { outsideSaving.value = false; }
  }

  return { shared, sharedDone, sharedSaved, outside, outs, outName, showOut, closeOut, outsideSaving, outsideFolders,
    afterShared, saveOutside };
}
