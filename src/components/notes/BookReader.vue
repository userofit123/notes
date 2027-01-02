<script setup>
// (R) The reader: a book (lib/books.js) read in the app. Every kind but PDF goes through foliate-js (lib/bookOpen.js);
// PDF through PDF.js. Pages turn by a tap on either side, a swipe, the arrow keys, Page Up/Down or Space, or the book
// scrolls; the contents, search in the book and how it looks (size, line spacing, margins, font, light, sepia or dark)
// are a tap away. Where you are in a book is kept on this device (as every setting is), and so is how it looks.
//   file(): the book's file (a File, or a core/rangeFile.js one read in pieces); kind: lib/books.js KINDS
//   place: the key it's remembered by (a note's id, or an outside file's name and size)
// Emits chrome (true: the bars show, false: hidden while reading, phone), info ({ title, author }), cant (why), and broken (the file itself
// couldn't be opened).
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../Icon.vue";
import { KINDS, cantSay } from "../../lib/books.js";
import { phone } from "../../core/device.js";
import { useBack } from "../../core/back.js";
import { animate, motionMs, movePx, EASE } from "../../core/motion.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { askPassword } from "../../core/ask.js";

const props = defineProps({ file: { type: Function, required: true }, kind: { type: String, required: true }, place: { type: String, required: true }, label: { type: String, default: "Book" } });
const emit = defineEmits(["chrome", "info", "cant", "broken"]);

// ---- this device's look for books, and where each book was left ----
const LOOK = "notes:reader";
const LOOKS = { auto: "Like Notes", light: "Light", sepia: "Sepia", dark: "Dark" };
const FONTS = { book: "The book's", serif: "Serif", sans: "Sans" };
const MARGINS = { narrow: "Narrow", normal: "Normal", wide: "Wide" };
const read = (k, d) => { try { return { ...d, ...(JSON.parse(localStorage.getItem(k)) ?? {}) }; } catch { return d; } };
const look = reactive(read(LOOK, { size: 100, spacing: 1.5, margin: "normal", font: "book", look: "auto", flow: "paginated", justify: true }));
watch(look, () => { try { localStorage.setItem(LOOK, JSON.stringify(look)); } catch {} apply(); }, { deep: true });
const placeKey = computed(() => "notes:read:" + props.place);
const savePlace = (p) => { try { localStorage.setItem(placeKey.value, JSON.stringify({ ...p, at: Date.now() })); } catch {} };
const lastPlace = () => { try { return JSON.parse(localStorage.getItem(placeKey.value)); } catch { return null; } };

const state = ref("opening"); // opening | open | cant
const why = ref("");
const stage = ref(null), root = ref(null);
const fixed = ref(false); // pages of pictures (comics, Xteink, PDF): no text settings
const isPdf = computed(() => KINDS[props.kind]?.engine === "pdf");
const toc = ref([]);
const comic = computed(() => ["cbz", "cbr", "cb7"].includes(props.kind));
const at = reactive({ fraction: 0, label: "", left: null, page: 0, pages: 0, href: null });
const chromeOn = ref(true);
const gone = ref(false); // the book's file isn't anywhere it can be read from
const panel = ref(null); // "contents" | "search" | "look"
let view = null, book = null, pdf = null;
const bookDir = ref("ltr");

// the dark of the reader follows Notes' own unless a look is chosen
// (data-mode: what core/theme.js shows right now, whether chosen, the device's or the hour's)
const isDark = () => document.documentElement.dataset.mode === "dark";
const dark = ref(isDark());
const themeObs = new MutationObserver(() => { dark.value = isDark(); });
const tone = computed(() => (look.look === "auto" ? (dark.value ? "dark" : "light") : look.look));
const COLORS = { light: ["#fdfcfa", "#1b1b1f", "#3b5bdb"], sepia: ["#f4ecd8", "#4a3b2a", "#8a4b12"], dark: ["#141418", "#dddad3", "#8fb3ff"] };

// ---- opening ----
onMounted(async () => {
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode"] });
  addEventListener("keydown", onKey);
  try {
    const file = await props.file();
    if (!file) throw Object.assign(new Error("This book isn't on this device, and the server can't be reached now."), { cant: true });
    if (isPdf.value) await openPdf(file); else await openFoliate(file);
    state.value = "open";
    peek();
  } catch (e) {
    console.warn("Notes: the book didn't open:", e?.name, e?.message, e?.stack?.split("\n").slice(0, 3).join(" | "));
    state.value = "cant"; gone.value = !!e?.missing;
    why.value = e?.cant ? e.message : e?.name === "UnsupportedTypeError" ? cantSay(null) : /password/i.test(e?.message ?? "") ? "This PDF is locked with a password." : "This book couldn't be opened. The file may be damaged.";
    emit("cant", why.value);
    if (!e?.cant && !/password/i.test(e?.message ?? "")) emit("broken");
  }
});
onBeforeUnmount(() => {
  themeObs.disconnect(); fitObs?.disconnect();
  removeEventListener("keydown", onKey);
  clearTimeout(hideT);
  searchRun++;
  try { view?.close(); view?.remove(); book?.destroy?.(); } catch {}
  try { pdf?.viewer?.cleanup?.(); pdf?.doc?.destroy(); } catch {}
});

async function openFoliate(file) {
  const { openBook } = await import("../../lib/bookOpen.js");
  await import("foliate-js/view.js");
  book = await openBook(file, props.kind);
  bookDir.value = book.dir === "rtl" ? "rtl" : "ltr";
  emit("info", { title: titleText(book.metadata?.title), author: await authorText(book.metadata?.author) });
  view = document.createElement("foliate-view");
  view.className = "bk-view";
  stage.value.append(view);
  // an Xteink file is an e-reader's own pages, one at a time: never two side by side
  if (props.kind === "xtc" || props.kind === "xtch") book.rendition = { ...(book.rendition ?? {}), layout: "pre-paginated", spread: "none" };
  await view.open(book);
  fixed.value = !!view.isFixedLayout;
  // (review) a comic's pages are named by their files ("pages/0001.jpg"): its contents and its place are "Page N"
  toc.value = comic.value ? flatToc(book.toc ?? []).map((t, i) => ({ ...t, label: `Page ${i + 1}`, depth: 0 })) : flatToc(book.toc ?? []);
  const { Overlayer } = await import("foliate-js/overlayer.js");
  view.addEventListener("draw-annotation", (e) => e.detail.draw(Overlayer.highlight, { color: "#f5c542" }));
  // a word found by search: foliate rings it in red; here it gets the soft yellow marker a search in a note has
  Overlayer.outline = (rects) => Overlayer.highlight(rects, { color: "#f5c542", padding: 1 });

  // a page drawn again gets the marks of what the search found on it
  view.addEventListener("create-overlay", (e) => { for (const m of marks.get(e.detail.index) ?? []) view.addAnnotation(m); });
  view.addEventListener("relocate", (e) => onRelocate(e.detail));
  // a tap in the page's margin, outside the book's own frame, turns or shows the bars as a tap on the text does
  view.addEventListener("click", (e) => { if (state.value === "open" && !e.composedPath().some((n) => n?.tagName === "IFRAME")) tapAt(e.clientX); });
  view.addEventListener("load", (e) => onDoc(e.detail.doc));
  view.addEventListener("external-link", (e) => { e.preventDefault(); window.open(e.detail.a.href, "_blank", "noopener"); });
  apply();
  const was = lastPlace();
  await view.init({ lastLocation: was?.cfi ?? null, showTextStart: !was });
}
const titleText = (t) => (!t ? "" : typeof t === "string" ? t : t[Object.keys(t)[0]] ?? "");
async function authorText(a) { const { authorOf } = await import("../../lib/bookOpen.js"); return authorOf(a); }
function flatToc(list, depth = 0, out = []) {
  for (const t of list) { out.push({ label: String(t.label ?? "").trim() || "Untitled", href: t.href, depth }); if (t.subitems?.length) flatToc(t.subitems, depth + 1, out); }
  return out.slice(0, 2000);
}

// ---- PDF ----
let fitObs = null;
async function openPdf(file) {
  const { pdfDocument, pdfLib } = await import("../../lib/bookOpen.js");
  const lib = await pdfLib();
  globalThis.pdfjsLib = lib;
  const ui = await import("pdfjs-dist/legacy/web/pdf_viewer.mjs");
  await import("pdfjs-dist/legacy/web/pdf_viewer.css");
  let doc = null, password = null;
  for (let tries = 0; !doc; tries++) {
    try { doc = await pdfDocument(file, { password }); }
    catch (e) {
      if (e?.name !== "PasswordException" || tries > 4) throw e;
      password = await askPassword({ title: "This PDF has a password", text: tries ? "That password didn't open it. Try again." : "Type its password to read it.", yes: "Open" });
      if (!password) throw Object.assign(new Error("This PDF is locked with a password."), { cant: true });
    }
  }
  fixed.value = true;
  const meta = await doc.getMetadata().catch(() => null);
  emit("info", { title: String(meta?.info?.Title ?? "").trim(), author: String(meta?.info?.Author ?? "").trim() });
  const box = document.createElement("div"); box.className = "bk-pdf";
  const inner = document.createElement("div"); inner.className = "pdfViewer";
  box.append(inner); stage.value.append(box);
  const bus = new ui.EventBus();
  const links = new ui.PDFLinkService({ eventBus: bus });
  const find = new ui.PDFFindController({ eventBus: bus, linkService: links });
  const viewer = new ui.PDFViewer({ container: box, viewer: inner, eventBus: bus, linkService: links, findController: find, textLayerMode: 1, annotationMode: lib.AnnotationMode.ENABLE, removePageBorders: true });
  links.setViewer(viewer);
  viewer.setDocument(doc); links.setDocument(doc);
  pdf = { doc, viewer, bus, find, links, ui, box };
  // the page fits the pane it's in, also when the pane changes size (a window resized, the sidebar shown or hidden):
  // a fit made while the pane was still being laid out left a small page in the corner
  let fitW = 0, fitH = 0;
  fitObs = new ResizeObserver(([en]) => {
    const { width, height } = en.contentRect;
    if (Math.abs(width - fitW) < 2 && Math.abs(height - fitH) < 2) return;
    fitW = width; fitH = height;
    // eslint-disable-next-line no-self-assign -- (on purpose: pdf.js works the page size out again for the new width)
    if (viewer.pagesCount && /^page-/.test(String(viewer.currentScaleValue))) viewer.currentScaleValue = viewer.currentScaleValue;
  });
  fitObs.observe(box);
  bus.on("pagesinit", () => {
    pdfFlow();
    const was = lastPlace();
    if (was?.page) viewer.currentPageNumber = Math.min(doc.numPages, was.page);
  });
  bus.on("pagechanging", () => pdfAt());
  bus.on("updatefindmatchescount", ({ matchesCount }) => { found.count = matchesCount?.total ?? 0; found.current = matchesCount?.current ?? 0; found.busy = false; });
  bus.on("updatefindcontrolstate", ({ state: s, matchesCount }) => { found.count = matchesCount?.total ?? found.count; found.current = matchesCount?.current ?? found.current; if (s !== 3) found.busy = false; });
  box.addEventListener("click", (e) => { if (e.target.closest("a")) return; tapAt(e.clientX); });
  box.addEventListener("touchstart", onPdfTouch, { passive: true });
  box.addEventListener("touchmove", onPdfMove, { passive: false });
  box.addEventListener("touchend", onPdfEnd);
  box.addEventListener("wheel", onPdfWheel, { passive: false });
  const outline = await doc.getOutline().catch(() => null);
  const walk = (list, depth, out) => { for (const o of list ?? []) { out.push({ label: String(o.title ?? "").trim() || "Untitled", dest: o.dest, depth }); walk(o.items, depth + 1, out); } return out; };
  toc.value = walk(outline, 0, []).slice(0, 2000);
  pdfAt();
}
function pdfFlow() {
  if (!pdf) return;
  const { viewer, ui } = pdf;
  viewer.scrollMode = look.flow === "scrolled" ? ui.ScrollMode.VERTICAL : ui.ScrollMode.PAGE;
  viewer.currentScaleValue = look.flow === "scrolled" ? "page-width" : "page-fit";
}
function pdfAt() {
  if (!pdf) return;
  const n = pdf.viewer.currentPageNumber, total = pdf.doc.numPages;
  Object.assign(at, { page: n, pages: total, fraction: total > 1 ? (n - 1) / (total - 1) : 1, label: `Page ${n} of ${total}`, left: null });
  savePlace({ page: n, fraction: at.fraction });
}
// a phone: pages turn by a swipe; two fingers make it bigger or smaller
let pt = null;
function onPdfTouch(e) {
  if (e.touches.length === 2) { const [a, b] = e.touches; pt = { pinch: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), scale: pdf.viewer.currentScale }; return; }
  pt = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now() };
}
function onPdfMove(e) {
  if (!pt?.pinch || e.touches.length !== 2) return;
  e.preventDefault();
  const [a, b] = e.touches, k = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pt.pinch;
  pdf.viewer.currentScale = Math.min(6, Math.max(0.4, pt.scale * k));
}
function onPdfEnd(e) {
  if (!pt || pt.pinch) { pt = null; return; }
  const t = e.changedTouches[0], dx = t.clientX - pt.x, dy = t.clientY - pt.y, fast = performance.now() - pt.t < 500;
  pt = null;
  const zoomed = pdf.box.scrollWidth > pdf.box.clientWidth + 4;
  if (look.flow === "paginated" && !zoomed && fast && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) { dx < 0 ? turn(1, "swipe") : turn(-1, "swipe"); }
}
function onPdfWheel(e) {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  pdf.viewer.currentScale = Math.min(6, Math.max(0.4, pdf.viewer.currentScale * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
}

// ---- moving through the book ----
// how: "tap" | "swipe" | "key": a key turns at once (it's repeated: no animation), a tap or swipe slides
async function turn(dir, how = "tap") {
  if (state.value !== "open") return;
  if (pdf) {
    const v = pdf.viewer;
    const next = Math.min(pdf.doc.numPages, Math.max(1, v.currentPageNumber + dir));
    if (next === v.currentPageNumber) return;
    v.currentPageNumber = next;
    if (how !== "key" && look.flow === "paginated") slideIn(dir);
    return;
  }
  const r = view?.renderer;
  if (!r) return;
  const anim = how !== "key" && !fixed.value && motionMs(1) > 0;
  if (anim) r.setAttribute("animated", ""); else r.removeAttribute("animated");
  const rtl = book?.dir === "rtl";
  // (a book that reads right to left turns forward to the left)
  await (dir > 0 ? (rtl && fixed.value ? view.goLeft() : view.next()) : (rtl && fixed.value ? view.goRight() : view.prev()));
  if (fixed.value && how !== "key") slideIn(rtl ? -dir : dir);
}
// a page of pictures has no slide of its own: it comes in a little from the side it was turned to
function slideIn(dir) { animate(stage.value, [{ transform: `translateX(${dir * movePx(18)}px)`, opacity: 0.55 }, { transform: "none", opacity: 1 }], { duration: 200, easing: EASE.out }); }

function onRelocate(d) {
  const r = view?.renderer;
  const left = !fixed.value && r?.pages ? Math.max(0, r.pages - r.page - 2) : null;
  Object.assign(at, { fraction: d.fraction ?? 0, label: d.tocItem?.label?.trim() ?? "", left, href: d.tocItem?.href ?? null,
    page: (d.location?.current ?? 0) + 1, pages: d.location?.total ?? 0 });
  if (fixed.value && d.section) Object.assign(at, { page: d.section.current + 1, pages: d.section.total, label: at.label && !comic.value && !/^page[-_ ]?\d+/i.test(at.label) ? at.label : `Page ${d.section.current + 1} of ${d.section.total}` });
  if (d.cfi) savePlace({ cfi: d.cfi, fraction: at.fraction });
}
const percent = computed(() => `${Math.round(at.fraction * 100)}%`);
const where = computed(() => {
  if (fixed.value || isPdf.value) return at.label || (at.pages ? `Page ${at.page} of ${at.pages}` : "");
  const left = at.left == null ? "" : at.left === 0 ? "Last page in this part" : at.left === 1 ? "1 page left in this part" : `${at.left} pages left in this part`;
  return [at.label, left].filter(Boolean).join(" · ");
});
// the slider: dragged, the book goes there when it's let go (while dragging, the place shows)
const sliding = ref(null);
function slide(v) { sliding.value = Number(v); }
async function slid() {
  const f = sliding.value; sliding.value = null;
  if (f == null) return;
  if (pdf) pdf.viewer.currentPageNumber = Math.max(1, Math.round(f * (pdf.doc.numPages - 1)) + 1);
  else { view?.renderer.removeAttribute("animated"); await view?.goToFraction(f); }
}

// taps on the page: the sides turn, the middle shows or hides the bars (a phone)
function tapAt(x) {
  if (panel.value) { panel.value = null; return; }
  const r = root.value?.getBoundingClientRect();
  if (!r) return;
  const p = (x - r.left) / r.width;
  if (look.flow === "scrolled" && !fixed.value) { toggleChrome(); return; }
  if (p < 0.3) turn(book?.dir === "rtl" && !fixed.value ? 1 : -1);
  else if (p > 0.7) turn(book?.dir === "rtl" && !fixed.value ? -1 : 1);
  else toggleChrome();
}
function onDoc(doc) {
  doc.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.target.closest?.("a, button, input, textarea, select, label, summary")) return;
    if (!doc.getSelection()?.isCollapsed) return;
    const frame = e.view?.frameElement?.getBoundingClientRect?.();
    const x = (frame?.left ?? 0) + e.clientX;
    // (gate) after a finger lifts, foliate settles the page where it is on the next frame; a turn started before that
    // was undone by it (every other tap did nothing), so the turn waits two frames
    requestAnimationFrame(() => requestAnimationFrame(() => tapAt(x)));
  });
  doc.addEventListener("keydown", onKey);
  // a page of pictures: turned by a swipe too (the text pages have foliate's own, which follows the finger)
  if (fixed.value) {
    let s = null;
    doc.addEventListener("touchstart", (e) => { s = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), n: e.touches.length }; }, { passive: true });
    doc.addEventListener("touchend", (e) => {
      if (!s || s.n > 1) { s = null; return; }
      const t = e.changedTouches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
      if (performance.now() - s.t < 500 && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) { dx < 0 ? turn(book?.dir === "rtl" ? -1 : 1, "swipe") : turn(book?.dir === "rtl" ? 1 : -1, "swipe"); }
      s = null;
    });
  }
}
function onKey(e) {
  if (state.value !== "open" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  if (!root.value?.isConnected || root.value.closest("[inert]") || document.querySelector(".set-catch, .menu-catch, .ask-catch")) return;
  if (e.target?.closest?.("input, textarea, [contenteditable=true], select")) return;
  const k = e.key;
  if (k === "Escape" && panel.value) { panel.value = null; e.preventDefault(); return; }
  if (panel.value) return;
  const fwd = ["ArrowRight", "PageDown", "ArrowDown"].includes(k) || (k === " " && !e.shiftKey);
  const back = ["ArrowLeft", "PageUp", "ArrowUp"].includes(k) || (k === " " && e.shiftKey);
  // scrolling: up and down scroll the page as any page does
  if (look.flow === "scrolled" && (k === "ArrowUp" || k === "ArrowDown")) return;
  if (!fwd && !back) return;
  e.preventDefault();
  const rtl = book?.dir === "rtl" && (k === "ArrowLeft" || k === "ArrowRight");
  turn((fwd ? 1 : -1) * (rtl ? -1 : 1), "key");
}

// ---- the bars (a phone: they go while reading, a tap in the middle brings them back) ----
let hideT = /** @type {any} */ (0);
function toggleChrome(v = !chromeOn.value) { chromeOn.value = v; emit("chrome", v); clearTimeout(hideT); }
// on opening the bars show for a moment, then the page has the screen
function peek() { if (!phone.value) return; toggleChrome(true); hideT = setTimeout(() => { if (!panel.value) toggleChrome(false); }, 2200); }
watch(panel, (p) => { if (p) clearTimeout(hideT); });

// ---- how it looks ----
const cssFor = () => {
  const [, fg, link] = COLORS[tone.value];
  const family = look.font === "serif" ? "'Literata', 'Iowan Old Style', Georgia, 'Noto Serif', serif" : look.font === "sans" ? "'Inter Variable', system-ui, sans-serif" : null;
  return `
    html { color-scheme: ${tone.value === "dark" ? "dark" : "light"}; background: transparent !important; color: ${fg} !important; font-size: ${look.size}% !important; }
    body { background: transparent !important; color: inherit !important; }
    a:link, a:visited { color: ${link} !important; }
    ${family ? `body, p, li, div, span, blockquote, dd, dt, td, th, h1, h2, h3, h4, h5, h6 { font-family: ${family} !important; }` : ""}
    p, li, blockquote, dd { line-height: ${look.spacing} !important; text-align: ${look.justify ? "justify" : "start"}; hyphens: auto; -webkit-hyphens: auto; widows: 2; orphans: 2; }
    [align="left"] { text-align: left; } [align="right"] { text-align: right; } [align="center"] { text-align: center; }
    pre { white-space: pre-wrap !important; }
    img, svg, video { max-width: 100%; height: auto; }
    ${tone.value === "dark" ? "img { filter: brightness(.92); }" : ""}
    ::selection { background: color-mix(in srgb, ${link} 30%, transparent); }
    aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
  `;
};
const MARGIN = { narrow: ["4%", 900, 24], normal: ["7%", 720, 40], wide: ["12%", 620, 56] };
function apply() {
  root.value?.style.setProperty("--bk-bg", COLORS[tone.value][0]);
  root.value?.style.setProperty("--bk-fg", COLORS[tone.value][1]);
  // the page is see-through and the reader's own ground shows behind it, so a new look fills the whole pane at once
  // (foliate keeps the book's first ground beside the text, which left a light frame round a sepia or dark page);
  // the frame takes the page's scheme, or the browser paints a light page white under a dark app
  root.value?.style.setProperty("color-scheme", tone.value === "dark" ? "dark" : "light");
  if (pdf) { pdfFlow(); return; }
  const r = view?.renderer;
  if (!r) return;
  if (!fixed.value) {
    const [gap, width, margin] = MARGIN[look.margin] ?? MARGIN.normal;
    r.setAttribute("flow", look.flow);
    r.setAttribute("gap", gap);
    r.setAttribute("max-inline-size", `${width}px`);
    r.setAttribute("margin", `${phone.value ? Math.round(margin * 0.6) : margin}px`);
    r.setAttribute("max-column-count", "2");
    r.setStyles?.(cssFor());
  }
}
watch(tone, apply);
const sizeStep = (d) => { look.size = Math.min(220, Math.max(70, look.size + d)); };

// ---- contents ----
const tocAt = computed(() => (at.href ? toc.value.findIndex((t) => t.href === at.href) : -1));
async function goToc(t) {
  panel.value = null;
  if (pdf) { if (t.dest) await pdf.links.goToDestination(t.dest); return; }
  view?.renderer.removeAttribute("animated");
  await view?.goTo(t.href);
}
watch(panel, async (p) => {
  if (p !== "contents") return;
  await nextTick();
  root.value?.querySelector(".bk-toc .on")?.scrollIntoView({ block: "center" });
});

// ---- search in the book ----
const query = ref("");
const found = reactive({ list: [], busy: false, done: false, count: 0, current: 0 });
let searchRun = 0;
const marks = new Map(); // chapter → what is marked in it
function clearFound() {
  for (const list of marks.values()) for (const m of list) view?.deleteAnnotation(m);
  marks.clear();
}
async function search() {
  const q = query.value.trim();
  const run = ++searchRun;
  Object.assign(found, { list: [], busy: !!q, done: false, count: 0, current: 0 });
  clearFound();
  if (!q) { pdf?.bus.dispatch("find", { type: "", query: "", highlightAll: false }); return; }
  if (pdf) { pdf.bus.dispatch("find", { source: null, type: "", query: q, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false, matchDiacritics: false }); return; }
  const { textWalker } = await import("foliate-js/text-walker.js");
  const { bookPlaces } = await import("../../lib/bookSearch.js");
  for (const [index, section] of book.sections.entries()) {
    if (run !== searchRun) return;
    if (!section.createDocument) continue;
    const doc = await section.createDocument();
    if (run !== searchRun) return;
    const hits = [...textWalker(doc, function* (strs, range) { for (const p of bookPlaces(strs, q)) yield { ...p, cfi: view.getCFI(index, range(...p.at)) }; })];
    if (!hits.length) continue;
    // (foliate's own name for a search's mark, which it draws with Overlayer.outline)
    marks.set(index, hits.map((h) => ({ value: "foliate-search:" + h.cfi })));
    for (const m of marks.get(index)) view.addAnnotation(m);
    const part = view.getProgressOf(index)?.tocItem?.label ?? "";
    for (const h of hits) if (found.list.length < 300) found.list.push({ cfi: h.cfi, part, pre: h.pre, match: h.match, post: h.post });
  }
  if (run === searchRun) Object.assign(found, { busy: false, done: true, count: found.list.length });
}
let searchT = /** @type {any} */ (0);
watch(query, () => { clearTimeout(searchT); searchT = setTimeout(search, 350); });
async function goFound(r) {
  panel.value = null;
  view?.renderer.removeAttribute("animated");
  await view?.goTo(r.cfi);
}
function pdfFindStep(back = false) { pdf?.bus.dispatch("find", { source: null, type: "again", query: query.value.trim(), caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: back, matchDiacritics: false }); }

// ---- the panels: sheets on a phone, a panel at the side on a computer ----
const sheet = ref(null);
// Back (Android, the browser) closes a panel first
useBack(computed(() => !!panel.value), () => (panel.value = null));
const swipe = useSheetSwipe(() => (phone.value ? sheet.value : null), () => (panel.value = null), { handle: ".bk-sheet-head" });
function openPanel(p) { panel.value = panel.value === p ? null : p; if (p === "search") nextTick(() => root.value?.querySelector(".bk-q")?.focus()); }
defineExpose({ openPanel, turn, chromeOn, toggleChrome });
</script>

<template>
  <div ref="root" class="bk" :class="['bk-' + tone, { 'bk-chrome': chromeOn, 'bk-fixed': fixed, 'bk-phone': phone, 'bk-scroll': look.flow === 'scrolled' }]" :aria-label="label">
    <div v-if="state === 'opening'" class="bk-wait" role="status"><span class="bk-spin" aria-hidden="true" />Opening the book…</div>
    <div v-else-if="state === 'cant'" class="bk-cant" role="alert"><Icon name="alert" :size="28" class="bk-cant-ic" /><p><b>{{ why }}</b></p><div class="bk-cant-do"><slot name="cant" :missing="gone" /></div></div>
    <div ref="stage" class="bk-stage" :class="{ gone: state !== 'open' }" />

    <footer v-if="state === 'open'" class="bk-foot">
      <div class="bk-tools">
        <button class="ib" :class="{ on: panel === 'contents' }" aria-label="Contents" data-tip="Contents" :aria-expanded="panel === 'contents'" :disabled="!toc.length" @click="openPanel('contents')"><Icon name="toc" :size="20" /></button>
        <button class="ib" :class="{ on: panel === 'search' }" aria-label="Search in the book" data-tip="Search in the book" :aria-expanded="panel === 'search'" @click="openPanel('search')"><Icon name="search" :size="20" /></button>
        <button class="ib" :class="{ on: panel === 'look' }" aria-label="How it looks" data-tip="Text and look" :aria-expanded="panel === 'look'" @click="openPanel('look')"><Icon name="typeface" :size="20" /></button>
      </div>
      <div class="bk-prog">
        <input class="bk-slider" type="range" min="0" max="1" step="0.0005" :value="sliding ?? at.fraction" :style="{ '--f': sliding ?? at.fraction }" aria-label="Where you are in the book" :aria-valuetext="`${percent}${where ? ', ' + where : ''}`" :dir="bookDir"
               @input="slide($event.target.value)" @change="slid" @pointerup="slid" />
        <p class="bk-where"><span class="bk-where-t" dir="auto">{{ sliding != null ? `${Math.round(sliding * 100)}%` : where }}</span><span class="bk-pct">{{ percent }}</span></p>
      </div>
    </footer>

    <Transition :name="phone ? 'bk-sheet' : 'bk-side'">
      <div v-if="panel" class="bk-catch" @pointerdown.self="panel = null">
        <section ref="sheet" class="bk-panel glass-pop" role="dialog" :aria-label="panel === 'contents' ? 'Contents' : panel === 'search' ? 'Search in the book' : 'Text and look'" tabindex="-1" @keydown.esc.stop="panel = null"
                 @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
          <header class="bk-sheet-head">
            <span v-if="phone" class="bk-grab" aria-hidden="true" />
            <h2>{{ panel === "contents" ? "Contents" : panel === "search" ? "Search in the book" : "Text and look" }}</h2>
            <button class="ib sm" aria-label="Done" @click="panel = null"><Icon name="close" :size="18" /></button>
          </header>

          <nav v-if="panel === 'contents'" class="bk-toc" aria-label="Contents">
            <button v-for="(t, i) in toc" :key="i" class="bk-toc-i" :class="['d' + Math.min(t.depth, 3), { on: i === tocAt }]" :aria-current="i === tocAt ? 'location' : null" @click="goToc(t)"><bdi>{{ t.label }}</bdi></button>
          </nav>

          <div v-else-if="panel === 'search'" class="bk-find">
            <label class="bk-qwrap"><Icon name="search" :size="16" /><input v-model="query" class="bk-q" type="search" placeholder="Words in the book" aria-label="Words in the book" enterkeyhint="search" @keydown.enter="pdf ? pdfFindStep($event.shiftKey) : search()" /></label>
            <template v-if="pdf">
              <p v-if="query.trim()" class="bk-found-n">{{ found.busy ? "Looking…" : found.count ? `${found.current || 1} of ${found.count}` : "Not in this PDF" }}</p>
              <div v-if="found.count" class="bk-step"><button class="btn tonal sm" @click="pdfFindStep(true)">Previous</button><button class="btn tonal sm" @click="pdfFindStep(false)">Next</button></div>
            </template>
            <template v-else>
              <p v-if="query.trim()" class="bk-found-n" aria-live="polite">{{ found.busy ? (found.list.length ? `${found.list.length} found so far…` : "Looking…") : found.list.length ? (found.list.length >= 300 ? "The first 300" : found.list.length === 1 ? "1 place" : `${found.list.length} places`) : "Not in this book" }}</p>
              <div class="bk-results">
                <button v-for="(r, i) in found.list" :key="i" class="bk-r" @click="goFound(r)"><small v-if="r.part" dir="auto">{{ r.part }}</small><span dir="auto">…{{ r.pre }}<mark>{{ r.match }}</mark>{{ r.post }}…</span></button>
              </div>
            </template>
          </div>

          <div v-else class="bk-look">
            <div class="bk-row"><span class="bk-lbl">Look</span>
              <div class="seg" role="radiogroup" aria-label="Look"><button v-for="(l, v) in LOOKS" :key="v" role="radio" :class="{ on: look.look === v }" :aria-checked="look.look === v" @click="look.look = v">{{ l }}</button></div></div>
            <div class="bk-row"><span class="bk-lbl">Pages</span>
              <div class="seg" role="radiogroup" aria-label="Pages"><button role="radio" :class="{ on: look.flow === 'paginated' }" :aria-checked="look.flow === 'paginated'" @click="look.flow = 'paginated'">Turn</button><button role="radio" :class="{ on: look.flow === 'scrolled' }" :aria-checked="look.flow === 'scrolled'" @click="look.flow = 'scrolled'">Scroll</button></div></div>
            <template v-if="!fixed">
              <div class="bk-row"><span class="bk-lbl">Size</span>
                <div class="bk-stepper"><button class="ib" aria-label="Smaller" :disabled="look.size <= 70" @click="sizeStep(-10)"><Icon name="minus" :size="18" /></button><output aria-live="polite">{{ look.size }}%</output><button class="ib" aria-label="Bigger" :disabled="look.size >= 220" @click="sizeStep(10)"><Icon name="plus" :size="18" /></button></div></div>
              <div class="bk-row"><span class="bk-lbl">Line spacing</span>
                <div class="seg" role="radiogroup" aria-label="Line spacing"><button v-for="v in [1.25, 1.5, 1.8]" :key="v" role="radio" :class="{ on: look.spacing === v }" :aria-checked="look.spacing === v" @click="look.spacing = v">{{ v === 1.25 ? "Tight" : v === 1.5 ? "Normal" : "Loose" }}</button></div></div>
              <div class="bk-row"><span class="bk-lbl">Margins</span>
                <div class="seg" role="radiogroup" aria-label="Margins"><button v-for="(l, v) in MARGINS" :key="v" role="radio" :class="{ on: look.margin === v }" :aria-checked="look.margin === v" @click="look.margin = v">{{ l }}</button></div></div>
              <div class="bk-row"><span class="bk-lbl">Font</span>
                <div class="seg" role="radiogroup" aria-label="Font"><button v-for="(l, v) in FONTS" :key="v" role="radio" :class="{ on: look.font === v }" :aria-checked="look.font === v" @click="look.font = v">{{ l }}</button></div></div>
              <label class="bk-row bk-tog"><span class="bk-lbl">Even edges<small>Lines end in a straight edge</small></span><input v-model="look.justify" type="checkbox" /></label>
            </template>
            <p v-else class="muted bk-note">{{ isPdf ? "Pinch, or Ctrl and the mouse wheel, to zoom." : "This book is pages of pictures, so its text can't change." }}</p>
            <p class="muted bk-note">These are for this device.</p>
          </div>
        </section>
      </div>
    </Transition>
  </div>
</template>

<style>
.bk { --bk-bg: #fdfcfa; --bk-fg: #1b1b1f; --bk-hit: color-mix(in srgb, #f5c542 55%, transparent); position: relative; display: grid; grid-template-rows: minmax(0, 1fr) auto; min-height: 0; height: 100%; background: var(--bk-bg); color: var(--bk-fg); overflow: hidden; isolation: isolate; }
.bk-stage { position: relative; min-height: 0; grid-row: 1; grid-column: 1; contain: strict; }
.bk-stage.gone { visibility: hidden; }
.bk-view { position: absolute; inset: 0; display: block; }
/* pages of pictures keep a little room from the pane's edges, as a page on a desk does */
.bk-fixed .bk-view { inset: 16px; }
.bk-fixed.bk-phone .bk-view { inset: 8px 0; }
.bk-fixed .bk-stage { background: color-mix(in srgb, var(--bk-fg) 6%, var(--bk-bg)); }
.bk-wait, .bk-cant { grid-row: 1; grid-column: 1; z-index: 1; display: grid; place-content: center; justify-items: center; gap: 12px; padding: 24px; text-align: center; color: color-mix(in srgb, var(--bk-fg) 70%, transparent); font-size: var(--fs-body); }
.bk-cant p { margin: 0; max-width: 34ch; }
.bk-cant-ic { color: var(--danger, #d64545); }
.bk-cant-do { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.bk-spin { width: 22px; height: 22px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--bk-fg) 18%, transparent); border-top-color: var(--acc); animation: bk-spin 800ms linear infinite; }
@keyframes bk-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .bk-spin { animation-duration: 2400ms; } }

/* PDF: PDF.js's pages in a box that scrolls */
.bk-pdf { position: absolute; inset: 0; overflow: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
.bk-pdf .pdfViewer { padding: 12px 0 24px; }
.bk-pdf .pdfViewer .page { margin: 0 auto 12px; box-shadow: 0 1px 3px color-mix(in srgb, #000 18%, transparent); }
.bk-dark .bk-pdf .page canvas { filter: invert(.88) hue-rotate(180deg) contrast(.95); }
.bk-sepia .bk-pdf .page canvas { filter: sepia(.35) brightness(.98); }
.bk-pdf .textLayer ::selection { background: color-mix(in srgb, var(--acc) 35%, transparent); }

/* the bar at the foot: contents, search, look, and where you are */
.bk-foot { grid-row: 2; display: flex; align-items: center; gap: 10px; padding: 6px 12px calc(6px + var(--sb, 0px)); border-top: 1px solid color-mix(in srgb, var(--bk-fg) 10%, transparent); background: color-mix(in srgb, var(--bk-bg) 92%, transparent); color: var(--bk-fg);
  transition: transform var(--d-m) var(--ease-out), opacity var(--d-m) var(--ease-out); }
.bk-foot .ib { color: color-mix(in srgb, var(--bk-fg) 78%, transparent); }
.bk-foot .ib.on { color: var(--acc); background: color-mix(in srgb, var(--acc) 12%, transparent); }
.bk-foot .ib:disabled { opacity: .35; }
.bk-tools { display: flex; gap: 2px; flex: none; }
.bk-prog { flex: 1; min-width: 0; display: grid; gap: 2px; }
.bk-where { display: flex; gap: 10px; margin: 0; font-size: var(--fs-label); color: color-mix(in srgb, var(--bk-fg) 62%, transparent); font-variant-numeric: tabular-nums; }
.bk-where-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bk-pct { flex: none; }
.bk-slider { --f: 0; width: 100%; height: 22px; margin: 0; background: none; appearance: none; -webkit-appearance: none; cursor: pointer; }
.bk-slider::-webkit-slider-runnable-track { height: 3px; border-radius: 3px; background: linear-gradient(to right, var(--acc) calc(var(--f) * 100%), color-mix(in srgb, var(--bk-fg) 16%, transparent) 0); }
.bk-slider[dir=rtl]::-webkit-slider-runnable-track { background: linear-gradient(to left, var(--acc) calc(var(--f) * 100%), color-mix(in srgb, var(--bk-fg) 16%, transparent) 0); }
.bk-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; margin-top: -5.5px; border-radius: 50%; background: var(--acc); border: 2px solid var(--bk-bg); box-shadow: 0 1px 3px color-mix(in srgb, #000 25%, transparent); transition: transform var(--d-press) var(--ease-out); }
.bk-slider:active::-webkit-slider-thumb { transform: scale(1.2); }
.bk-slider::-moz-range-track { height: 3px; border-radius: 3px; background: color-mix(in srgb, var(--bk-fg) 16%, transparent); }
.bk-slider::-moz-range-progress { height: 3px; border-radius: 3px; background: var(--acc); }
.bk-slider::-moz-range-thumb { width: 14px; height: 14px; border-radius: 50%; background: var(--acc); border: 2px solid var(--bk-bg); }
.bk-slider:focus-visible { outline: var(--focus-ring); outline-offset: 2px; border-radius: 6px; }

/* a phone: while reading, the bar at the foot goes, and comes back with a tap in the middle */
.bk-phone:not(.bk-chrome) .bk-foot { transform: translateY(100%); opacity: 0; pointer-events: none; }
.bk-phone .bk-foot { position: absolute; inset: auto 0 0 0; z-index: 2; backdrop-filter: blur(18px) saturate(1.4); -webkit-backdrop-filter: blur(18px) saturate(1.4); }
.bk-phone { grid-template-rows: minmax(0, 1fr); }

/* the panels: a sheet from the foot on a phone; at the side, over the book, on a computer */
.bk-catch { position: absolute; inset: 0; z-index: 3; display: flex; justify-content: flex-end; }
.bk-phone .bk-catch { position: fixed; z-index: var(--z-ask); align-items: flex-end; background: var(--scrim); }
.bk-panel { position: relative; display: grid; grid-template-rows: auto minmax(0, 1fr); width: min(360px, 100%); height: 100%; border-inline-start: 1px solid var(--ol); background: var(--pop); color: var(--tx); -webkit-backdrop-filter: var(--pop-fx); backdrop-filter: var(--pop-fx); outline: none; }
.bk-phone .bk-panel { width: 100%; height: auto; max-height: min(78vh, 640px); border: 0; border-radius: var(--r-xl) var(--r-xl) 0 0; padding-bottom: var(--sb, 0px); }
.bk-sheet-head { position: relative; display: flex; align-items: center; gap: 8px; padding: 14px 12px 8px 18px; }
.bk-sheet-head h2 { flex: 1; margin: 0; font-size: var(--fs-title); font-weight: var(--fw-medium); }
.bk-grab { position: absolute; top: 6px; left: 50%; width: 36px; height: 4px; margin-left: -18px; border-radius: 4px; background: color-mix(in srgb, var(--tx) 22%, transparent); }
.bk-toc, .bk-results { overflow: auto; overscroll-behavior: contain; padding: 0 8px 16px; display: grid; align-content: start; gap: 1px; }
.bk-toc-i { display: block; width: 100%; min-height: 40px; padding: 9px 12px; border: 0; border-radius: var(--r-sm); background: none; color: var(--tx); font: inherit; font-size: var(--fs-row); text-align: start; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bk-toc-i.d1 { padding-inline-start: 28px; color: var(--tx2); } .bk-toc-i.d2 { padding-inline-start: 44px; color: var(--tx2); font-size: var(--fs-body); } .bk-toc-i.d3 { padding-inline-start: 60px; color: var(--tx2); font-size: var(--fs-body); }
.bk-toc-i.on { background: color-mix(in srgb, var(--acc) 12%, transparent); color: var(--acc); font-weight: var(--fw-medium); }
@media (hover: hover) and (pointer: fine) { .bk-toc-i:hover, .bk-r:hover { background: var(--hover); } }
.bk-find { display: grid; grid-template-rows: auto auto minmax(0, 1fr); min-height: 0; gap: 8px; padding: 0 0 0; }
.bk-qwrap { display: flex; align-items: center; gap: 8px; margin: 0 16px; padding: 0 12px; height: var(--field-h); border-radius: var(--r-md); background: var(--s1, color-mix(in srgb, var(--tx) 6%, transparent)); border: 1px solid var(--ol); color: var(--tx2); }
.bk-qwrap:focus-within { border-color: var(--acc); box-shadow: 0 0 0 3px color-mix(in srgb, var(--acc) 22%, transparent); }
/* (review) one field: the words go straight into the box round them (the app's own field look stays off the input) */
.bk-qwrap .bk-q, .bk-qwrap .bk-q:focus, .bk-qwrap .bk-q:focus-visible { border: 0; border-radius: 0; background: none; box-shadow: none; padding: 0; appearance: none; -webkit-appearance: none; outline: none; }
.bk-qwrap .bk-q::-webkit-search-decoration { -webkit-appearance: none; }
.bk-q { flex: 1; min-width: 0; height: 100%; border: 0; background: none; color: var(--tx); font: inherit; font-size: var(--fs-row); outline: none; }
.bk-found-n { margin: 0 18px; font-size: var(--fs-label); color: var(--tx2); }
.bk-step { display: flex; gap: 8px; margin: 0 16px; }
.bk-r { display: grid; gap: 2px; width: 100%; padding: 9px 12px; border: 0; border-radius: var(--r-sm); background: none; color: var(--tx); font: inherit; font-size: var(--fs-body); text-align: start; cursor: pointer; }
.bk-r small { color: var(--tx2); font-size: var(--fs-label); }
.bk-r mark { background: color-mix(in srgb, #f5c542 45%, transparent); color: inherit; border-radius: 3px; padding: 0 1px; }
.bk-look { overflow: auto; padding: 4px 16px 18px; display: grid; gap: 14px; align-content: start; }
.bk-row { display: grid; gap: 6px; }
.bk-row .seg { width: 100%; }
.bk-lbl { display: grid; gap: 2px; font-size: var(--fs-label); font-weight: var(--fw-medium); color: var(--tx2); }
.bk-lbl small { font-weight: var(--fw-regular); }
.bk-tog { grid-template-columns: 1fr auto; align-items: center; }
.bk-stepper { display: flex; align-items: center; gap: 6px; }
.bk-stepper output { min-width: 56px; text-align: center; font-variant-numeric: tabular-nums; font-weight: var(--fw-medium); }
.bk-note { margin: 0; font-size: var(--fs-label); }

/* the panels come and go: from the side on a computer, from the foot on a phone */
.bk-side-enter-active, .bk-side-leave-active { transition: opacity var(--d-s) var(--ease-out); }
.bk-side-enter-active .bk-panel, .bk-side-leave-active .bk-panel { transition: transform var(--d-m) var(--ease-drawer); }
.bk-side-enter-from, .bk-side-leave-to { opacity: 0; }
.bk-side-enter-from .bk-panel, .bk-side-leave-to .bk-panel { transform: translateX(24px); }
:root[dir=rtl] .bk-side-enter-from .bk-panel, :root[dir=rtl] .bk-side-leave-to .bk-panel { transform: translateX(-24px); }
.bk-sheet-enter-active, .bk-sheet-leave-active { transition: background-color var(--d-m) var(--ease-out); }
.bk-sheet-enter-active .bk-panel { transition: transform var(--d-l) var(--ease-drawer); }
.bk-sheet-leave-active .bk-panel { transition: transform var(--d-m) var(--ease-drawer); }
.bk-sheet-enter-from, .bk-sheet-leave-to { background-color: transparent !important; }
.bk-sheet-enter-from .bk-panel, .bk-sheet-leave-to .bk-panel { transform: translateY(100%); }
</style>
