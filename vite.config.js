import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { VitePWA } from "vite-plugin-pwa";

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url)));

// Installable app: manifest + service worker (opens offline with the last page it loaded).
// The Android app's build (npm run build:android, into dist-android) is the same app without the service worker:
// the app carries its own files, and a phone's own account keeps its notes in the app (no server).
export default defineConfig(({ mode }) => ({
  base: "./",
  define: { "import.meta.env.VITE_APP_VERSION": JSON.stringify(version) },
  // In development, /api goes to the server (npm start)
  server: { proxy: { "/api": "http://localhost:8080" } },
  ...(mode === "android" ? { build: { outDir: "dist-android" } } : {}),
  plugins: mode === "android" ? [vue()] : [
    vue(),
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
