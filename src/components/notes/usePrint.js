// Printing the open note, or saving it as a PDF.
import { onUnmounted, watch } from "vue";
import { accountNow } from "../../stores/notebook.js";

export function usePrint({ screen, noteActions, win, open }) {
  const { root, plainWriting, area, source, note, preview } = screen;
  const { sourceText } = noteActions;

  // Print, or save as PDF from the print window: only the note is printed
  // (audit E-3) printing (or saving as PDF) lays the note out on its own, as a plain page under the body: printed inside
  // the app's fixed, scrolling panes it was cut to the first page
  let wholeNote = null, getReady = null, printDrawn = null, drawing = null, whole = null; // lib/wholeNote.js once it's here, and what it drew for the print
  const loadWhole = () => import("../../lib/wholeNote.js").then((m) => { wholeNote = m.wholeNote; getReady = m.getReady; printDrawn = m.printDrawn; }).catch(() => null);
  function printSheet() {
    if (document.getElementById("print-note")) return true;
    const page = root.value?.querySelector(":scope > .n-read:not(.nb-side) .nb-page"); if (!page) return false;
    const sheet = document.createElement("div"); sheet.id = "print-note";
    const copy = page.cloneNode(true);
    for (const x of copy.querySelectorAll("[contenteditable]")) x.removeAttribute("contenteditable");
    for (const x of copy.querySelectorAll(".nb-tools, .nb-pull")) x.remove();
    drawing = printDrawn?.(copy) ?? null;
    // a note's Markdown being written shows only the lines in sight: the whole note goes in its place, as View shows it
    // (its Markdown, where that can't be drawn yet)
    const md = copy.querySelector(".nb-plain"), text = plainWriting() ? area.value.value : source.value ? sourceText.value : note.value?.body ?? "";
    if (md) {
      whole = source.value ? null : wholeNote?.(text, { doneLast: !!accountNow.value.doneLast }) ?? null;
      const words = whole?.el ?? document.createElement("div");
      if (!whole) { words.className = "nb-printmd"; words.dir = "auto"; words.textContent = text; }
      (md.closest(".nb-plainwrap") ?? md).replaceWith(words);
    }
    sheet.append(copy); document.body.append(sheet); document.documentElement.classList.add("printing");
    return true;
  }
  function printDone() { whole?.done(); whole = null; document.getElementById("print-note")?.remove(); document.documentElement.classList.remove("printing"); }
  // the browser's own Print (its menu) gets the same copy
  addEventListener("beforeprint", printSheet); 
  addEventListener("afterprint", printDone);
  onUnmounted(() => { removeEventListener("beforeprint", printSheet); removeEventListener("afterprint", printDone); });
  function printNote(n) {
    if (win.nitem !== n.id) open(n.id);
    setTimeout(async () => {
      await loadWhole();
      // pictures, diagrams and formulas first, so the copy has them at once (10 seconds at most)
      await Promise.race([getReady?.(plainWriting() ? area.value.value : note.value?.body ?? ""), new Promise((r) => setTimeout(r, 10000))]);
      printSheet(); await Promise.all([whole?.ready, drawing]); window.print();
    }, 300);
  }
  // The browser's own Print gives no time: what it can't make at once is got ready while a Markdown note is written,
  // once the typing rests (only for a note with pictures, diagrams or formulas)
  let readyT = /** @type {any} */ (0);
  watch(() => (note.value?.type === "plain" && !preview.value ? note.value.body : null), (body) => {
    clearTimeout(readyT);
    if (body) readyT = setTimeout(async () => { if (/note-image:|\$|(```|~~~)[ \t]*(mermaid|math|latex)/.test(body)) { await loadWhole(); getReady?.(body); } }, 1200);
  }, { immediate: true });
  onUnmounted(() => clearTimeout(readyT));

  return { loadWhole, printNote };
}
