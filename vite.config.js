import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { VitePWA } from "vite-plugin-pwa";
import { licenses } from "./scripts/licenses.mjs";

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url)));

// (R) Books: the comic reader for RAR and 7z (libarchive.js) runs in a worker with its WebAssembly beside it; both are
// served at libarchive/ as they come, in the build and while working on the app.
const LIBARCHIVE = { "libarchive/worker-bundle.js": "node_modules/libarchive.js/dist/worker-bundle.js", "libarchive/libarchive.wasm": "node_modules/libarchive.js/dist/libarchive.wasm" };
const libarchive = () => ({
  name: "notes-libarchive",
  generateBundle() { for (const [fileName, from] of Object.entries(LIBARCHIVE)) this.emitFile({ type: "asset", fileName, source: readFileSync(new URL(from, import.meta.url)) }); },
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const hit = Object.keys(LIBARCHIVE).find((k) => req.url?.split("?")[0].endsWith("/" + k));
      if (!hit) return next();
      res.setHeader("content-type", hit.endsWith(".wasm") ? "application/wasm" : "text/javascript");
      res.end(readFileSync(new URL(LIBARCHIVE[hit], import.meta.url)));
    });
  },
});
// (R) the kinds an installed web app offers to open (a computer's "Open with"): PDF and the books Notes reads
const OPENS = { "application/pdf": [".pdf"], "application/epub+zip": [".epub"], "application/x-mobipocket-ebook": [".mobi", ".prc", ".azw", ".azw3"], "application/x-fictionbook+xml": [".fb2", ".fbz"], "application/vnd.comicbook+zip": [".cbz"], "application/vnd.comicbook-rar": [".cbr"], "application/x-cb7": [".cb7"], "application/x-xtc": [".xtc", ".xtch"], "application/octet-stream": [".htmlz", ".txtz", ".pdb"] };

// Installable app: manifest + service worker (opens offline with the last page it loaded).
// The Android app's build (npm run build:android, into dist-android) is the same app without the service worker:
// the app carries its own files, and a phone's own account keeps its notes in the app (no server).

// (books) foliate-js reads a page's <body> and <html> as it lays the page out; a page with no body (a picture page
// in SVG) or one being closed as the reader goes threw in the console. Each read is guarded here, at build time, so
// the package itself stays as it came.
function foliateGuards() {
  const fixes = [
    ["const getBackground = doc => {", "const getBackground = doc => {\n    if (!doc?.body || !doc.documentElement) return 'none'"],
    ["const setStylesImportant = (el, styles) => {", "const setStylesImportant = (el, styles) => {\n    if (!el) return"],
    ["const { writingMode, direction } = defaultView.getComputedStyle(doc.body)", "const { writingMode, direction } = defaultView.getComputedStyle(doc.body ?? doc.documentElement)"],
    ["const htmlStyle = doc.defaultView.getComputedStyle(doc.documentElement)", "if (!doc.documentElement || !doc.defaultView) return\n        const htmlStyle = doc.defaultView.getComputedStyle(doc.documentElement)"],
    // a page laid out again just as its frame goes (a book closed or turned mid-layout): nothing left to size
    // the page's frame went (a book closed or moved on mid-layout): no place to tell, so nothing is told
    ["    #afterScroll(reason) {\n        const range = this.#getVisibleRange()", "    #afterScroll(reason) {\n        if (!this.#view?.document?.body) return\n        const range = this.#getVisibleRange()"],
    ["    expand() {\n        const { documentElement } = this.document", "    expand() {\n        if (!this.document?.documentElement) return\n        const { documentElement } = this.document"],
    ["        const doc = this.document\n        for (const el of doc.body.querySelectorAll('img, svg, video')) {", "        const doc = this.document\n        if (!doc?.body || !doc.defaultView) return\n        for (const el of doc.body.querySelectorAll('img, svg, video')) {"],
  ];
  return {
    name: "foliate-guards",
    transform(code, id) {
      if (!/foliate-js[\\/]paginator\.js(?:\?|$)/.test(id)) return null;
      let out = code;
      for (const [from, to] of fixes) { if (!out.includes(from)) throw new Error("foliate-guards: not found: " + from); out = out.replace(from, to); }
      return { code: out, map: null };
    },
  };
}
// (review 1, 3) the pages that open from the sidebar's foot or a note's menu come after start (audit P-H2), but the page
// asks the browser for them at once, at its lowest priority (rel=prefetch: after everything the page needs, with
// nothing run), so an early open finds them here, as when they came with the app
const LATER_PAGES = /(FileBrowser|RecentlyDeleted|VersionHistory)\.vue$/;
function prefetchPages() {
  return {
    name: "notes-prefetch-pages",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle }) {
        if (!bundle) return html;
        // (and the pieces they bring that the page itself doesn't load at start)
        const atStart = new Set(), files = new Set();
        const walk = (name, into) => { const c = bundle[name]; if (!c || c.type !== "chunk" || into.has(name)) return; into.add(name); for (const i of c.imports ?? []) walk(i, into); };
        for (const c of Object.values(bundle)) if (c.type === "chunk" && c.isEntry) walk(c.fileName, atStart);
        for (const c of Object.values(bundle)) {
          if (c.type !== "chunk" || !c.facadeModuleId || !LATER_PAGES.test(c.facadeModuleId)) continue;
          const mine = new Set(); walk(c.fileName, mine);
          // (not the editor: the page fetches it itself as it starts)
          for (const f of mine) { if (atStart.has(f) || /NoteEditor\.vue$/.test(bundle[f].facadeModuleId ?? "")) continue; files.add(f); for (const css of bundle[f].viteMetadata?.importedCss ?? []) files.add(css); }
        }
        return { html, tags: [...files].map((f) => ({ tag: "link", attrs: { rel: "prefetch", href: "./" + f, ...(f.endsWith(".css") ? { as: "style" } : { as: "script", crossorigin: "" }) }, injectTo: "head" })) };
      },
    },
  };
}
// What the app is built for: the browsers Vite 6 built for (an Android phone's own web view can be a few versions old,
// and Vite 8's default leaves those out), and the same CSS minifier, so the CSS comes out as it did.
const OLD_TARGET = ["es2020", "edge88", "firefox78", "chrome87", "safari14"];

// (the offline copy's own code, workbox, is put in after the page is built)
const WORKBOX = Object.keys(JSON.parse(readFileSync(new URL("node_modules/workbox-build/package.json", import.meta.url))).dependencies).filter((d) => d.startsWith("workbox-"));

export default defineConfig(({ mode }) => {
  const made = licenses([...Object.values(LIBARCHIVE), ...(mode === "android" ? [] : WORKBOX.map((d) => `node_modules/${d}/`))].map((f) => fileURLToPath(new URL(f, import.meta.url))));
  return {
  base: "./",
  define: { "import.meta.env.VITE_APP_VERSION": JSON.stringify(version) },
  // In development, /api goes to the server (npm start)
  server: { proxy: { "/api": "http://localhost:8080" } },
  // (and as it comes, not packed first: the guards above see only its own files)
  optimizeDeps: { exclude: ["foliate-js"] },
  // (books) a module file kept as an asset (PDF.js's worker is .mjs) is named .js, so every server and the Android
  // app's own file server send it as a script
  build: { ...(mode === "android" ? { outDir: "dist-android" } : {}), target: OLD_TARGET, cssTarget: OLD_TARGET, cssMinify: "esbuild", rollupOptions: { output: { assetFileNames: (a) => (/\.mjs$/.test(a.names?.[0] ?? a.name ?? "") ? "assets/[name]-[hash].js" : "assets/[name]-[hash][extname]") } } },
  // (es: what draws diagrams, lib/drawnFrame.js, loads each kind of diagram only when one is drawn)
  worker: { format: "es", plugins: () => [made.worker] },
  plugins: mode === "android" ? [vue(), libarchive(), foliateGuards(), made.page] : [prefetchPages(),
    vue(),
    libarchive(),
    foliateGuards(),
    made.page,
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false, // src/core/swUpdate.js registers it, and loads a new build as soon as it is there
      manifest: {
        name: "Notes",
        short_name: "Notes",
        description: "Your notes, on your own server",
        display: "standalone",
        background_color: "#111218",
        theme_color: "#111218",
        start_url: ".",
        // (R, Round B) an installed web app shows in the phone's Share as Notes too: text and links (core/incoming.js)
        share_target: { action: "./?share", method: "GET", params: { title: "title", text: "text", url: "url" } },
        // (R) "Open with" Notes for PDF and books on a computer: the file opens in the reader (core/incoming.js)
        file_handlers: [{ action: "./?open", accept: OPENS }],
        launch_handler: { client_mode: "focus-existing" },
        // (R, Round B) a long press on the app's icon: New note and Today's note
        shortcuts: [{ name: "New note", url: "./?new", icons: [{ src: "icon-192.png", sizes: "192x192" }] }, { name: "Today's note", url: "./?today", icons: [{ src: "icon-192.png", sizes: "192x192" }] }],
        icons: [
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: { globPatterns: ["**/*.{js,css,html,svg,png,woff2}"], navigateFallbackDenylist: [/^\/api\//], skipWaiting: true, clientsClaim: true,
        // the PDF reader's worker (an .mjs, 1.3 MB): kept once it has been used, so PDFs open offline too, without making
        // every install download it (best-practice audit P-H7)
        runtimeCaching: [{ urlPattern: ({ url }) => url.pathname.endsWith(".mjs") && url.pathname.includes("/assets/"), handler: "CacheFirst", options: { cacheName: "notes-workers", expiration: { maxEntries: 4 } } }] },
    }),
  ],
  };
});
