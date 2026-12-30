// PDF.js's worker, with what an older Android web view lacks put in first (found on Android 14's own web view: every
// PDF "couldn't be opened"). PDF.js's legacy build still waits with Promise.withResolvers inside its worker, and the
// page's own fill-ins (core/polyfills.js) don't reach a worker. Imports run in order, so the fill-in comes first.
import "./workerPolyfills.js";
import "pdfjs-dist/legacy/build/pdf.worker.min.mjs";
