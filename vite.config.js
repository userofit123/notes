import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { VitePWA } from "vite-plugin-pwa";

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
      if (!/foliate-js[\\/]paginator\.js$/.test(id)) return null;
      let out = code;
      for (const [from, to] of fixes) { if (!out.includes(from)) throw new Error("foliate-guards: not found: " + from); out = out.replace(from, to); }
      return { code: out, map: null };
    },
  };
}
export default defineConfig(({ mode }) => ({
  base: "./",
  define: { "import.meta.env.VITE_APP_VERSION": JSON.stringify(version) },
  // In development, /api goes to the server (npm start)
  server: { proxy: { "/api": "http://localhost:8080" } },
  // (books) a module file kept as an asset (PDF.js's worker is .mjs) is named .js, so every server and the Android
  // app's own file server send it as a script
  build: { ...(mode === "android" ? { outDir: "dist-android" } : {}), rollupOptions: { output: { assetFileNames: (a) => (/\.mjs$/.test(a.names?.[0] ?? a.name ?? "") ? "assets/[name]-[hash].js" : "assets/[name]-[hash][extname]") } } },
  plugins: mode === "android" ? [vue(), libarchive(), foliateGuards()] : [
    vue(),
    libarchive(),
    foliateGuards(),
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
}));
