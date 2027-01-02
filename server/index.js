// Notes server: serves the app, keeps the owner's notes, folders and pictures (notebook.js), and tells every open page
// about a change straight away, so a note written on one device shows on the others.
import { createDictionaries } from "./dictionaries.js";
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import crypto from "node:crypto";
import zlib from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAuth } from "./auth.js";
import { createNotebook } from "./notebook.js";
import { createRelease } from "./release.js";
import { createFiles } from "./files.js";
import { hostAllowed, hostList, hostName, ownNames } from "./hosts.js";

// A log that can't be written (a full disk, a closed pipe) never stops the server, nor the requests it's about.
for (const out of [process.stdout, process.stderr]) out.on("error", () => {});

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8080);
const WEB = path.resolve(process.env.WEB_DIR ?? path.join(here, "..", "dist"));
const DATA = path.resolve(process.env.DATA_DIR ?? path.join(here, "..", "data"));
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
// (R, 2026-12-29) Claude access was removed: the key record an older version kept (claude.json, only the key's hash) goes
try { fs.rmSync(path.join(DATA, "claude.json"), { force: true }); } catch {}

// Sign-ins, wrong passwords and account changes go to the server's log (docker compose logs notes).
const authLog = (e) => (e.level === "warn" ? console.warn : console.log)(`Notes: ${e.what}${e.user ? ` (${e.user})` : ""}${e.ip ? ` from ${e.ip}` : ""}`);
// The names this server answers to with sign-in off (server/hosts.js, security audit H-1): addresses written as
// numbers, localhost, this computer's own name, home-network names (nas, nas.local, .lan, .home.arpa), and ALLOWED_HOSTS.
const ALLOWED = hostList(process.env.ALLOWED_HOSTS), OWN = ownNames();
const hostOk = (req) => hostAllowed(req.headers.host, { allowed: ALLOWED, own: OWN });
const auth = createAuth(DATA, { log: authLog, hostOk, fromApp: (req) => fromApp(req), ended: () => closeEnded() });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8" };

// Live updates: every open page keeps one of these open. Each one belongs to a person; a change to someone's
// notes goes only to them.
const listeners = new Set();
function broadcast(type, data, user = null) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of listeners) if (!user || res.user === user) res.write(msg);
}
// A live connection whose sign-in has ended (signed out, signed out everywhere, a new password, Settings > Devices)
// is closed at once, and checked again with every heartbeat (security audit L-1).
function closeEnded() { for (const res of listeners) if (res.session && !auth.alive(res.session)) { listeners.delete(res); res.end(); } }
setInterval(() => { closeEnded(); for (const res of listeners) res.write(": still here\n\n"); }, 25_000);

// The newest release, so the apps can say there is a newer version (Settings → About).
const VERSION = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8")).version;
const release = createRelease(DATA, { current: VERSION, isAdmin: (u) => auth.list().some((x) => x.id === u && x.admin) });
// spelling dictionaries for apps from before 0.1.27, from the app's own copy, never fetched (server/dictionaries.js)
const dictionaries = createDictionaries(WEB);

// Other apps and the Android app ask from another origin, so every answer says it may be read. A browser never sends
// cookies with "*", and with sign-in on only a real key gets in.
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization, x-notes-device", "access-control-allow-methods": "GET,PUT,PATCH,POST,DELETE" };
// Anyone who can reach the server may use it with sign-in off, or when a login service in front of it knows them by their
// network or device alone, but another website open in the same browser must not read or change it for them. So the
// API then answers only this app (with a login service: auth.js who), and only this app makes the first account
// without the setup code: its own page (the browser says so with
// Sec-Fetch-Site, or names the page asking and that is this server), the desktop app (its page is a file, and Electron
// sends no Origin), the Android app (its page is https://localhost; http://localhost before) or a script (no browser, no Origin).
const APP_ORIGINS = new Set(["http://localhost", "https://localhost"]);
const fromApp = (req) => !req.headers.origin || APP_ORIGINS.has(req.headers.origin) || req.headers["sec-fetch-site"] === "same-origin" ||
  (() => { try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; } })();
// Changing notes only from Notes' own page or the apps (fromApp), as JSON (which a plain form on another site can't
// send), or with a key (a browser switched here from another Notes server): a key can't be forged, but only one that
// really signed someone in counts, as any website can send a made-up one.
const signedInByKey = (req) => /^bearer /i.test(req.headers.authorization ?? "") && auth.who(req, new URL(req.url, "http://x"))?.via === "password";
const sameOrigin = (req) => fromApp(req) || signedInByKey(req);
const ownPage = (req) => /^application\/json\b/i.test(req.headers["content-type"] ?? "") && sameOrigin(req);
// The notes, folders and pictures (notebook.js). A change made on one device is told to the person's other pages.
const notebook = createNotebook(DATA, { broadcast, ownPage, sameOrigin });
// Files already on the server, shown without moving them (files.js, NOTES_FILES)
const files = createFiles(process.env.NOTES_FILES ?? "", { sameOrigin });

// Sent smaller when the asker takes it (brotli, else gzip): a list of events is a fifteenth of its size that way, which
// counts on a phone's mobile data. A GET answer carries a tag of its content, so a look that would
// bring back the same (the 2-minute look) is answered "not modified" with nothing in it, and the asker's own copy used.
// (`at`, the moment it was sent, isn't part of the tag: it differs every time and says nothing new.)
const packed = (req) => { const a = String(req?.headers["accept-encoding"] ?? ""); return /\bbr\b/.test(a) ? "br" : /\bgzip\b/.test(a) ? "gzip" : null; };
function pack(how, buf) {
  return how === "br" ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })
    : zlib.gzipSync(buf, { level: 6 });
}
function send(res, code, data) {
  const req = res.req, body = Buffer.from(JSON.stringify(data));
  const head = { "content-type": "application/json", "cache-control": "no-store", vary: "accept-encoding", "x-content-type-options": "nosniff", ...CORS };
  if (code === 200 && req?.method === "GET" && body.length > 1024) {
    const plain = data && typeof data === "object" && !Array.isArray(data) && "at" in data ? JSON.stringify({ ...data, at: 0 }) : body;
    const tag = `"${crypto.createHash("sha1").update(plain).digest("base64url").slice(0, 22)}"`;
    // (kept by the asker, but asked about each time: no-cache, not no-store, or there is nothing to tag)
    Object.assign(head, { etag: tag, "cache-control": "private, no-cache" });
    if (req.headers["if-none-match"] === tag) { delete head["content-type"]; res.writeHead(304, head); return res.end(); }
  }
  const how = body.length > 1024 ? packed(req) : null;
  if (how) { head["content-encoding"] = how; res.writeHead(code, head); return res.end(pack(how, body)); }
  res.writeHead(code, head);
  res.end(body);
}
// The app's own files, sent packed. The build packs them once (scripts/precompress.mjs writes file.br and file.gz
// beside each one) and those are sent as they are. A file without them (a build from before) is packed once in the
// background and kept; until then it goes as it is. Never packed on the spot: at the best setting that held the whole
// server for seconds after each start (best-practice audit P-H5), while saves and sign-ins waited.
const PACKS = new Set([".html", ".js", ".mjs", ".css", ".svg", ".json", ".webmanifest", ".txt", ".map"]);
const filePacks = new Map(), packing = new Set();
function packedFile(file, how, st) {
  const ext = how === "br" ? ".br" : ".gz";
  try { const pre = fs.statSync(file + ext); if (pre.mtimeMs >= st.mtimeMs) return { file: file + ext }; } catch { /* none built */ }
  const k = `${how}:${file}:${st.mtimeMs}:${st.size}`;
  if (filePacks.has(k)) return { buf: filePacks.get(k) };
  if (!packing.has(k)) {
    packing.add(k);
    fs.promises.readFile(file).then((raw) => new Promise((ok, no) => (how === "br"
      ? zlib.brotliCompress(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }, (e, b) => (e ? no(e) : ok(b)))
      : zlib.gzip(raw, { level: 9 }, (e, b) => (e ? no(e) : ok(b))))))
      .then((buf) => { for (const old of filePacks.keys()) if (old.startsWith(`${how}:${file}:`)) filePacks.delete(old); filePacks.set(k, buf); })
      .catch(() => {}).finally(() => packing.delete(k));
  }
  return null;
}

const routes = {
  // Your own wallpaper photo (Settings → Wallpaper): sent already made smaller by the app; named after its content, so
  // it can be kept long. The 40 newest are kept.
  "POST /api/wallpaper": async (req, res) => {
    const parts = []; let n = 0;
    for await (const d of req) { n += d.length; if (n > 12_000_000) return send(res, 413, { error: "too-big" }); parts.push(d); }
    const buf = Buffer.concat(parts);
    const kind = buf[0] === 0xff && buf[1] === 0xd8 ? "jpg" : buf.subarray(0, 4).toString("hex") === "89504e47" ? "png" : buf.subarray(8, 12).toString() === "WEBP" ? "webp" : null;
    if (!kind) return send(res, 415, { error: "not-a-picture" });
    const name = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 20) + "." + kind;
    const dir = path.join(DATA, "wallpapers");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, name), buf);
    send(res, 200, { photo: "server:" + name });
    try {
      const old = fs.readdirSync(dir).map((f) => /** @type {[string, number]} */ ([f, fs.statSync(path.join(dir, f)).mtimeMs])).sort((a, b) => b[1] - a[1]).slice(40);
      for (const [f] of old) fs.rmSync(path.join(dir, f), { force: true });
    } catch {}
  },
  "GET /api/wallpaper": (req, res, url) => {
    const f = url.searchParams.get("f") ?? "";
    if (!/^[a-f0-9]{20}\.(jpg|png|webp)$/.test(f) || !fs.existsSync(path.join(DATA, "wallpapers", f))) return send(res, 404, { error: "not-found" });
    res.writeHead(200, { "content-type": `image/${f.endsWith("jpg") ? "jpeg" : f.split(".").pop()}`, "cache-control": "private, max-age=31536000, immutable", ...CORS });
    fs.createReadStream(path.join(DATA, "wallpapers", f)).on("error", () => res.destroy()).pipe(res);
  },
  "GET /api/events": (req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", ...CORS });
    res.write("event: hello\ndata: {}\n\n");
    res.user = req.user.id;
    res.session = req.user.session ?? null;
    listeners.add(res);
    req.on("close", () => listeners.delete(res));
  },
};

// What the page itself may load and run: its own scripts only (nothing inline, no eval). The server it talks to can be
// another one (the desktop app, the Android app). index.html carries the same list.
// (R) books: the reader shows each part of a book in a frame of its own (blob:), with the book's own fonts (blob:), and diagrams
// are drawn in one (drawn.html, which has a stricter rule of its own and may stand only in Notes' own page); the
// comic and PDF readers run WebAssembly ('wasm-unsafe-eval', never eval). A book's own scripts never run (script-src).
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' blob:; img-src 'self' data: blob: http: https:; " +
  "font-src 'self' data: blob:; connect-src 'self' http: https:; frame-src 'self' blob:; worker-src 'self' blob:; " +
  "manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

// A request to a name this server doesn't answer to (sign-in off): a page that says exactly what to add and where
// (the app says the same when its requests get { error: "unknown-host" }), and a line in the log, once for each name.
const toldHosts = new Set();
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function unknownHost(req, res, url) {
  const name = hostName(req.headers.host) ?? "";
  if (!toldHosts.has(name) && toldHosts.size < 100) {
    toldHosts.add(name);
    console.warn(`Notes: a request came for "${name || "(no name)"}", a name this server doesn't answer to while sign-in is off. If that is how you reach Notes, add it to ALLOWED_HOSTS (ALLOWED_HOSTS=${name || "your.name"}) and restart the server.`);
  }
  if (url.pathname.startsWith("/api/")) return send(res, 403, { error: "unknown-host", host: name });
  const n = escHtml(name || "this name");
  res.writeHead(403, { "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Notes: one setting to add</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1.25rem;color:#1f2328}code,pre{font:14px ui-monospace,monospace;background:#f2f3f5;border-radius:6px}code{padding:.1em .3em}pre{padding:.75rem 1rem;overflow:auto}
@media (prefers-color-scheme:dark){body{background:#16171a;color:#e6e6e6}code,pre{background:#26282c}}</style></head><body>
<h1>Notes doesn't answer to “${n}” yet</h1>
<p>Sign-in is off on this server, so it only answers to the names it knows: its IP addresses, <code>localhost</code>, the computer's own name, and home-network names like <code>nas</code> or <code>nas.local</code>. That stops other websites from reaching your notes through your browser.</p>
<p>To open Notes at this address, add the name to <code>ALLOWED_HOSTS</code> and restart the server.</p>
<p><b>With Docker:</b> in <code>docker-compose.yml</code>, under <code>environment:</code></p>
<pre>ALLOWED_HOSTS: "${n}"</pre>
<p>then run <code>docker compose up -d</code>.</p>
<p><b>Otherwise:</b> start the server with <code>ALLOWED_HOSTS=${n}</code>. Several names go in one line, separated by commas.</p>
<p>Your notes are safe and unchanged. Until then, Notes opens at the server's IP address.</p>
</body></html>`);
}

// HTTPS of its own: TLS_CERT and TLS_KEY name a certificate and its key (PEM files), for a server that isn't behind a
// reverse proxy doing HTTPS. Passwords and sign-in keys then never cross the network as plain text.
const TLS = process.env.TLS_CERT && process.env.TLS_KEY ? { cert: fs.readFileSync(process.env.TLS_CERT), key: fs.readFileSync(process.env.TLS_KEY) } : null;
const server = (TLS ? (h) => https.createServer({ ...TLS, minVersion: "TLSv1.2" }, h) : (h) => http.createServer(h))((req, res) => {
  res.on("error", () => {}); // (written to just as the other side hung up)
  answer(req, res).catch((e) => failed(req, res, e));
});
// Something went wrong with one request: only that one fails. What it was goes to the server's log, with an id; the asker
// gets only the id (best-practice audit BP-10, security audit L-13: no internal detail in answers).
function failed(req, res, e) {
  if (res.headersSent) return res.destroy();
  if (e?.status === 413) return send(res, 413, { error: "too-big" });
  if (e?.status === 408) { res.setHeader("connection", "close"); return send(res, 408, { error: "too-slow" }); } // (and not waited for any longer)
  const id = crypto.randomBytes(4).toString("hex");
  console.error(`Notes: ${req.method} ${String(req.url).split("?")[0].slice(0, 200)} failed (${id}): ${e?.stack ?? e}`);
  send(res, 503, { error: "failed", id });
}
async function answer(req, res) {
  let url;
  try { url = new URL(req.url, "http://x"); } catch { return send(res, 400, { error: "bad-request" }); } // (not an address)
  // Requests from another origin with a key are checked first (preflight), remembered for 2 hours.
  if (req.method === "OPTIONS") { res.writeHead(204, { ...CORS, "access-control-max-age": "7200" }); return res.end(); }
  const key = `${req.method} ${url.pathname}`;
  // With sign-in off, a name the server doesn't know may be another website's (DNS rebinding): nothing is answered
  if (auth.off && !hostOk(req)) return unknownHost(req, res, url);
  // (R, 2026-12-29) Claude access was removed: its old address answers "not found", not the app's page
  if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) return send(res, 404, { error: "not-found" });
  if (auth.off && url.pathname.startsWith("/api/") && !fromApp(req)) return send(res, 403, { error: "not-from-app" });
  // The account file can't be read: the apps take this as "the server is away" and keep the notes they have (the log says what to do)
  if (auth.broken && url.pathname.startsWith("/api/")) return send(res, 503, { error: "account-file" });
  const route = routes[key] ?? notebook[key] ?? files[key] ?? release[key] ?? dictionaries[key] ?? auth.routes[key];
  if (route) {
    // Everything needs a signed-in person, except signing in itself.
    req.user = auth.who(req, url);
    if (!req.user && !auth.routes[key]) return send(res, 401, { error: "sign-in" });
    await route(req, res, url, send);
    return;
  }
  if (url.pathname.startsWith("/api/")) return send(res, 404, { error: "not-found" });
  // The app's files, with index.html for anything else
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { rel = "/"; }
  let file = path.join(WEB, path.normalize(rel).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB, "index.html");
  if (!fs.existsSync(file)) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    return res.end("The app isn't built yet. Run `npm run build` (or use `npm run dev` while working on it).");
  }
  const html = file.endsWith(".html");
  const st = fs.statSync(file), packable = PACKS.has(path.extname(file)) && st.size > 1024;
  const how = packable ? packed(req) : null, pack = how ? packedFile(file, how, st) : null;
  res.writeHead(200, { ...(pack ? { "content-encoding": how } : {}), ...(packable ? { vary: "accept-encoding" } : {}), "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "x-content-type-options": "nosniff",
    ...(html ? { "content-security-policy": `${CSP}; frame-ancestors ${file === path.join(WEB, "drawn.html") ? "'self'" : "'none'"}`, "referrer-policy": "same-origin" } : {}),
    ...(TLS ? { "strict-transport-security": "max-age=31536000" } : {}),
    // the page itself must never be cached, or a new version never arrives; built files have hashed names
    "cache-control": html || file.endsWith("sw.js") ? "no-cache" : url.pathname.includes("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=3600" });
  if (pack?.buf) return res.end(pack.buf);
  fs.createReadStream(pack?.file ?? file).on("error", () => res.destroy()).pipe(res);
}
// Asked to stop (docker stop, an update, Ctrl+C): nothing new is taken, the live connections end, and what is under way,
// like a note being saved, finishes first. Docker ends a container by force after 10 seconds, so this waits 8 at most.
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  server.close(() => process.exit(0));
  const letGo = () => { for (const res of listeners) res.end(); server.closeIdleConnections(); };
  letGo();
  setInterval(letGo, 100); // (a connection is idle only once its last answer is out)
  setTimeout(() => process.exit(0), 8_000);
}
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, stop);
// LISTEN_HOST: the desktop app keeps its own server to this computer (127.0.0.1). Unset: every address.
// (R) a 500 MB book may take a while to arrive on a slow connection: two hours, not Node's five minutes
server.requestTimeout = 2 * 3_600_000;
server.listen(PORT, process.env.LISTEN_HOST || undefined, () => {
  console.log(`Notes on ${TLS ? "https" : "http"} :${PORT}`);
  // Once it runs, a mistake nobody foresaw is written to the log and the server goes on: notes are saved whole or not at
  // all (write.js), so nothing is left half done. (Before this, a server that can't start still stops and says why.)
  process.on("uncaughtException", (e) => { try { console.error(`Notes: something went wrong, and the server goes on: ${e?.stack ?? e}`); } catch { /* it must never fail itself, or it would be called again for that, without end */ } });
  // (sign-in off: which names it answers to, so a name that's missing is easy to see in the log, security audit H-1)
  if (auth.off) console.log(`Notes: sign-in is off. It answers to IP addresses, localhost, home-network names (nas, nas.local, .lan, .home.arpa)${[...OWN].length ? ", " + [...OWN].join(", ") : ""}${[...ALLOWED].length ? ", " + [...ALLOWED].join(", ") : ""}. Reached by another name? Add it to ALLOWED_HOSTS.`);
});
// Sign-in on, plain http, and open to other computers: passwords would cross the network as plain text.
if (!TLS && !auth.off && !/^(127\.|::1$|localhost$)/.test(process.env.LISTEN_HOST ?? "") && !process.env.BEHIND_HTTPS_PROXY)
  console.warn("Notes: this server talks plain http. Put it behind a reverse proxy with HTTPS, or set TLS_CERT and TLS_KEY (see the README).");
