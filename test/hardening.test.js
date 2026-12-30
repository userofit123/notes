// Checks for fixes from the security and best-practice audits that have no other test: the Android app's Capacitor
// (H-2), sync errors that aren't the server being away (BP-7) and the server's error answers (BP-10). Failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer } from "./lib-server.js";

const root = path.resolve(import.meta.dirname, "..");
const older = (v, than) => { const a = v.split(".").map(Number), b = than.split(".").map(Number); for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

test("H-2: the Android app's Capacitor is past the advisory that loads remote pages as the app (6.2.0 had it)", () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, "android/package-lock.json"), "utf8")).packages;
  for (const p of ["@capacitor/android", "@capacitor/core"]) {
    const v = lock[`node_modules/${p}`]?.version;
    assert.ok(v && !older(v, "6.2.4"), `${p} ${v}`);
  }
});

test("H-2: a link or picture can't point at the Android app's own pass-through address", async () => {
  const { safeLink, safePicture } = await import(new URL(`file://${path.join(root, "src/lib/notebook.js")}`).href);
  for (const bad of ["https://localhost/_capacitor_http_interceptor_?u=https://evil.example", "http://localhost/_capacitor_file_/data/x.html", "https://127.0.0.1:443//_capacitor_file_/x"]) {
    assert.equal(safeLink(bad), null, bad);
    assert.equal(safePicture(bad), null, bad);
  }
  assert.equal(safeLink("https://example.org/page"), "https://example.org/page", "other links still work");
});

test("BP-10: when something fails on the server, the answer has an id to look up in its log, never the inner detail", async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-fail-"));
  // (the notebook's list can't be read, and there's no copy of it to fall back on)
  fs.mkdirSync(path.join(data, "notebook", "me"), { recursive: true });
  fs.writeFileSync(path.join(data, "notebook", "me", "index.json"), "{ cut short");
  const srv = await startServer(t, { AUTH: "off" }, { data });
  const r = await srv.ask("GET", "/api/notebook");
  assert.equal(r.status, 503);
  assert.equal(r.json?.error, "failed");
  assert.match(r.json?.id ?? "", /^[0-9a-f]{8}$/);
  assert.doesNotMatch(r.body, /notebook|JSON|token|position|\/tmp|SyntaxError|detail|index/, "nothing about the server's insides");
  await new Promise((ok) => setTimeout(ok, 100));
  assert.match(srv.log(), new RegExp(`GET /api/notebook failed \\(${r.json.id}\\)`), "the log has it, with the same id");
});

test("BP-7: a sync that fails for another reason than the server being away is said, and logged, not shown as waiting", async () => {
  const L = await import("./lib-store.js");
  const S = await L.loadStore();
  await S.ensureNotebook(); await S.syncNotebook();
  const E = await import(new URL(`file://${path.join(root, "src/core/errorLog.js")}`).href).catch(() => null);
  assert.ok(E, "0.1.22 has no error log on the device");
  const route = L.server["GET /api/notebook"];
  L.server["GET /api/notebook"] = (req, res, url, send) => send(res, 200, { notes: "not a list", folders: [] }); // an answer the app doesn't expect
  try { await S.syncNotebook(); } finally { L.server["GET /api/notebook"] = route; }
  assert.ok(S.notebook.syncError, "Settings > About says Notes can't sync");
  assert.ok(E.errorLog.lines.some((l) => /Sync failed/.test(l.text)), JSON.stringify(E.errorLog.lines));
  await S.syncNotebook();
  assert.equal(S.notebook.syncError, null, "and stops saying so once it syncs again");
});

test("H-1: an app that reaches a sign-in-off server by a name it doesn't answer to says what to change, not just 'waiting'", async () => {
  const L = await import("./lib-store.js");
  const S = await L.loadStore();
  const { checkSession } = await import(new URL(`file://${path.join(root, "src/core/session.js")}`).href);
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => (String(u).includes("auth/status") ? new Response(JSON.stringify({ error: "unknown-host", host: "notes.example.org" }), { status: 403, headers: { "content-type": "application/json" } }) : real(u));
  try { await checkSession(); } finally { globalThis.fetch = real; }
  const t = S.toasts.find((x) => /doesn't answer to this address/.test(x.title));
  assert.ok(t, JSON.stringify(S.toasts.map((x) => x.title)));
  assert.match(t.message, /“notes\.example\.org” to ALLOWED_HOSTS/);
  // (the name added on the server: the app's next look finds it, and stops asking)
  globalThis.fetch = async (u) => (String(u).includes("auth/status") ? new Response(JSON.stringify({ mode: "off", user: { id: "me", name: "Me" } }), { status: 200 }) : real(u));
  try { assert.equal(await checkSession(), "in"); } finally { globalThis.fetch = real; }
  (await import(new URL(`file://${path.join(root, "src/stores/notes.js")}`).href)).dismissToast(t.id);
});
