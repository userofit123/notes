// A file dropped where nothing takes it: the browser would open it in place of Notes, and what was on the page is gone.
// It's refused instead. What takes files itself says so first (preventDefault): the list, the folders, the editors. A
// place to type gets its chance (the pointer doesn't say no there), and a file field takes files by itself.
const files = (e) => !!e.dataTransfer?.types?.includes("Files") && !e.defaultPrevented && !e.target?.closest?.("input[type=file]");
addEventListener("dragover", (e) => {
  if (!files(e)) return;
  e.preventDefault();
  if (!e.target?.closest?.("[contenteditable], input, textarea")) e.dataTransfer.dropEffect = "none";
});
addEventListener("drop", (e) => { if (files(e)) e.preventDefault(); });
