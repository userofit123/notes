// The security audit's findings (notes/audit2/security.md), each tried against the real server the way an attacker or
// another website would. Each of these failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { startServer, uuid, ip } from "./lib-server.js";
const hosts = () => import("../server/hosts.js");

const note = (i, more = {}) => ({ note: { id: uuid(i), title: "planted", body: "x", ...more }, base: 0 });

test("(R) Claude access is gone: /mcp and its routes are not found, and an older key record is removed", async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-claude-"));
  fs.writeFileSync(path.join(data, "claude.json"), JSON.stringify({ keys: { ["a".repeat(64)]: { user: "me", folders: [] } } }));
  const s = await startServer(t, {}, { data });
  assert.equal(fs.existsSync(path.join(data, "claude.json")), false, "the old key record stays");
  assert.equal((await s.ask("POST", "/mcp", { headers: { authorization: "Bearer nk_" + "a".repeat(43) }, body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status, 404);
  for (const p of ["/api/claude", "/api/claude/key", "/api/claude/off"]) assert.equal((await s.ask(p === "/api/claude" ? "GET" : "POST", p, { body: p === "/api/claude" ? undefined : {} })).status, 404, p);
});

test("H-1: with sign-in off, a page on another name (DNS rebinding) can't read or change the notes", async (t) => {
  const s = await startServer(t, { AUTH: "off" });
  const evil = { host: `evil.example:${s.port}`, origin: `http://evil.example:${s.port}`, "sec-fetch-site": "same-origin" };
  assert.equal((await s.ask("GET", "/api/notebook", { headers: evil })).status, 403, "read");
  assert.equal((await s.ask("PUT", "/api/notebook/note", { headers: evil, body: note(1) })).status, 403, "write");
  assert.equal((await s.ask("GET", "/", { headers: evil })).status, 403, "the page itself");
  assert.match(s.log(), /ALLOWED_HOSTS/, "the log says what to do");
  // the server's own names still work
  for (const host of [`127.0.0.1:${s.port}`, `localhost:${s.port}`, `[::1]:${s.port}`])
    assert.equal((await s.ask("GET", "/api/notebook", { headers: { host } })).status, 200, host);
  assert.equal((await s.ask("PUT", "/api/notebook/note", { headers: { host: `127.0.0.1:${s.port}`, origin: `http://127.0.0.1:${s.port}` }, body: note(2) })).status, 200);
});

test("H-1: ALLOWED_HOSTS lets a name in (and *.name for its subdomains)", async (t) => {
  const s = await startServer(t, { AUTH: "off", ALLOWED_HOSTS: "notes.example.com, *.home.example" });
  for (const host of ["notes.example.com", "nas.home.example:8080"]) assert.equal((await s.ask("GET", "/api/notebook", { headers: { host } })).status, 200, host);
  assert.equal((await s.ask("GET", "/api/notebook", { headers: { host: "other.example.com" } })).status, 403);
  const { hostAllowed } = await hosts();
  assert.equal(hostAllowed("evil.example", { allowed: new Set(["*"]) }), true, "* turns it off");
  assert.equal(hostAllowed("my-box.local", { own: new Set(["my-box", "my-box.local"]) }), true, "this computer's own name");
});

test("H-1: names only a home network can give keep working with nothing set (an upgrade never shuts the owner out)", async (t) => {
  const s = await startServer(t, { AUTH: "off" });
  for (const host of ["nas", "nas.local", "notes.home.arpa", "box.internal", "server.lan:8080", "pi.localdomain"]) assert.equal((await s.ask("GET", "/api/notebook", { headers: { host } })).status, 200, host);
  for (const host of ["nas.example", "local.example.com", "evil.lan.example.com"]) assert.equal((await s.ask("GET", "/api/notebook", { headers: { host } })).status, 403, host);
});

test("H-1: any other name gets a page that says exactly what to add and where, and the app is told the same", async (t) => {
  const s = await startServer(t, { AUTH: "off" });
  const page = await s.ask("GET", "/", { headers: { host: "notes.example.org" } });
  assert.equal(page.status, 403);
  assert.match(page.headers["content-type"], /text\/html/);
  assert.match(page.body, /ALLOWED_HOSTS: "notes\.example\.org"/, "the line for docker-compose.yml");
  assert.match(page.body, /docker compose up -d/);
  assert.match(page.headers["content-security-policy"], /default-src 'none'/, "nothing on it runs");
  const api = await s.ask("GET", "/api/auth/status", { headers: { host: "notes.example.org" } });
  assert.deepEqual(api.json, { error: "unknown-host", host: "notes.example.org" });
  assert.match(s.log(), /sign-in is off\. It answers to IP addresses, localhost/, "the log says which names it answers to");
  assert.match(s.log(), /ALLOWED_HOSTS=notes\.example\.org/);
});

test("M-1: a new server can be claimed from the owner's network, but from the internet only with the setup code from the log", async (t) => {
  const s = await startServer(t, { AUTH: "on" });
  const code = s.log().match(/setup code: ([A-Z0-9-]+)/)?.[1];
  assert.ok(code, "the log has the code");
  const outside = { "x-forwarded-for": "203.0.113.7" }; // through a proxy: could be anyone
  assert.equal((await s.ask("GET", "/api/auth/status", { headers: outside })).json.code, true);
  assert.equal((await s.ask("GET", "/api/auth/status")).json.code, undefined, "from this computer: no code");
  const pw = { name: "attacker", password: "attackerpw1" };
  assert.equal((await s.ask("POST", "/api/auth/setup", { headers: outside, body: pw })).status, 403, "no code");
  assert.equal((await s.ask("POST", "/api/auth/setup", { headers: outside, body: { ...pw, code: "AAAA-BBBB-CCCC" } })).status, 403, "wrong code");
  // a name the server doesn't know (a rebinding page) needs the code too, even from this computer
  assert.equal((await s.ask("POST", "/api/auth/setup", { headers: { host: "evil.example" }, body: pw })).status, 403);
  const ok = await s.ask("POST", "/api/auth/setup", { headers: outside, body: { name: "Owner", password: "a long secret", code: code.toLowerCase() } });
  assert.equal(ok.status, 200, "the right code (any case)");
  const { localAddress } = await hosts();
  assert.ok(localAddress(ip(100, 64, 0, 7)) && localAddress(ip(192, 168, 0, 5)) && localAddress("::1") && !localAddress("203.0.113.7"));
});

test("M-1: from the owner's own network a new server needs no code, as before", async (t) => {
  const s = await startServer(t, { AUTH: "on" });
  assert.equal((await s.ask("POST", "/api/auth/setup", { body: { name: "Owner", password: "a long secret" } })).status, 200);
});

test("M-1 (review of hard1): in a container every visitor but the container itself is asked for the setup code, the container's gateway too", async () => {
  const { createAuth } = await import("../server/auth.js");
  const status = (auth, remoteAddress) => new Promise((ok) => auth.routes["GET /api/auth/status"]({ headers: {}, socket: { remoteAddress } }, {}, new URL("http://x/"), (_, code, data) => ok(data)));
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "notes-m1c-"));
  // what Docker's own port proxy, Docker Desktop, rootless Docker and Podman show as every visitor's address
  const gateways = [ip(172, 17, 0, 1), ip(10, 0, 2, 2), ip(192, 168, 65, 1)];
  const inBox = createAuth(dir(), { mode: "on", container: true, say: () => {} });
  for (const a of gateways) assert.equal((await status(inBox, a)).code, true, `${a}: the code is asked`);
  assert.equal((await status(inBox, "203.0.113.9")).code, true);
  assert.equal((await status(inBox, "127.0.0.1")).code, undefined, "the container itself: no code");
  // not in a container: the owner's own network needs none, as before
  const plain = createAuth(dir(), { mode: "on", container: false, say: () => {} });
  for (const a of gateways) assert.equal((await status(plain, a)).code, undefined, `${a} at home, not in a container`);
  // the image says it's a container (Dockerfile: NOTES_IN_CONTAINER=1), and Docker and Podman leave a file that says so
  const H = await hosts();
  const was = process.env.NOTES_IN_CONTAINER;
  try { process.env.NOTES_IN_CONTAINER = "1"; assert.equal(H.inContainer(), true); process.env.NOTES_IN_CONTAINER = "0"; assert.equal(H.inContainer(), false); }
  finally { if (was === undefined) delete process.env.NOTES_IN_CONTAINER; else process.env.NOTES_IN_CONTAINER = was; }
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "Dockerfile"), "utf8"), /NOTES_IN_CONTAINER=1/);
});

// a signed-in server: { s, token }
async function signedIn(t, env = {}) {
  const s = await startServer(t, { AUTH: "on", ...env });
  const r = await s.ask("POST", "/api/auth/setup", { body: { name: "Owner", password: "a long secret" } });
  return { s, token: r.json.token };
}
// a live connection, read as it comes: { lines, ended }
function listen(s, p) {
  const out = { text: "", ended: false, status: 0 };
  return new Promise((ok) => {
    const r = http.get({ host: "127.0.0.1", port: s.port, path: p, headers: { host: `127.0.0.1:${s.port}` } }, (res) => {
      out.status = res.statusCode;
      res.on("data", (c) => (out.text += c)); res.on("end", () => (out.ended = true)); res.on("close", () => (out.ended = true));
      ok(out);
    });
    r.on("error", () => { out.ended = true; ok(out); });
    out.stop = () => r.destroy();
  });
}
const until = async (test, ms = 3000) => { for (let i = 0; i < ms / 50 && !test(); i++) await new Promise((r) => setTimeout(r, 50)); return test(); };

test("L-1: a live connection stops when its sign-in ends (signing out)", async (t) => {
  const { s, token } = await signedIn(t);
  const live = await listen(s, `/api/events?token=${encodeURIComponent(token)}`);
  t.after(() => live.stop());
  assert.ok(await until(() => /hello/.test(live.text)), "connected");
  await s.ask("POST", "/api/auth/logout", { headers: { authorization: "Bearer " + token }, body: {} });
  assert.ok(await until(() => live.ended), "the connection was closed when the sign-in ended");
});

test("L-2: the live connection opens with a one-minute ticket, good once; the sign-in key stays out of the address", async (t) => {
  const { s, token } = await signedIn(t);
  const r = await s.ask("POST", "/api/events/ticket", { headers: { authorization: "Bearer " + token }, body: {} });
  assert.equal(r.status, 200);
  assert.match(r.json.ticket ?? "", /^[\w-]{20,}$/);
  const live = await listen(s, `/api/events?ticket=${r.json.ticket}`);
  t.after(() => live.stop());
  assert.equal(live.status, 200);
  const again = await listen(s, `/api/events?ticket=${r.json.ticket}`);
  assert.equal(again.status, 401, "a ticket works once");
  assert.equal((await s.ask("POST", "/api/events/ticket", { body: {} })).status, 401, "only for someone signed in");
  // the app's own code opens the connection with the ticket, and fetches wallpapers with the key in a header
  const live_js = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "core", "live.js"), "utf8");
  const theme_js = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "core", "theme.js"), "utf8");
  assert.match(live_js, /events\/ticket/);
  assert.doesNotMatch(theme_js, /apiWithKey/);
});

test("L-3: a sign-in ends a year after it was made, however often it's used", async () => {
  const { createAuth } = await import("../server/auth.js");
  const crypto = await import("node:crypto");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-life-"));
  const tok = "an-old-token", sha = crypto.createHash("sha256").update(tok).digest("hex"), DAY = 86_400_000;
  fs.writeFileSync(path.join(dir, "users.json"), JSON.stringify([{ id: "me", name: "Owner", salt: "00", hash: "00", admin: true }]));
  fs.writeFileSync(path.join(dir, "sessions.json"), JSON.stringify({ [sha]: { user: "me", at: Date.now() - DAY, made: Date.now() - 400 * DAY } }));
  const auth = createAuth(dir, { mode: "on", say() {}, warn() {} });
  assert.equal(auth.who({ headers: { authorization: "Bearer " + tok } }, new URL("http://x/")), null);
});

test("L-4: server folders give out only the kinds of file Notes shows", async (t) => {
  const docs = fs.mkdtempSync(path.join(os.tmpdir(), "notes-docs-"));
  fs.writeFileSync(path.join(docs, "id_key.bin"), "secret key");
  fs.writeFileSync(path.join(docs, "plan.md"), "# plan");
  fs.symlinkSync(path.join(docs, "id_key.bin"), path.join(docs, "key.md"));
  const s = await startServer(t, { AUTH: "off", NOTES_FILES: `Docs=${docs}:rw` });
  assert.equal((await s.ask("GET", "/api/files/read?root=Docs&path=plan.md")).status, 200);
  assert.equal((await s.ask("GET", "/api/files/read?root=Docs&path=id_key.bin")).status, 404, "a key");
  assert.equal((await s.ask("GET", "/api/files/read?root=Docs&path=key.md")).status, 404, "a link with a Notes name to a key");
  assert.equal((await s.ask("PUT", "/api/files/write?root=Docs&path=id_key.bin", { headers: { "content-type": "application/octet-stream" }, body: Buffer.from("x") })).status, 404);
  assert.equal(fs.readFileSync(path.join(docs, "id_key.bin"), "utf8"), "secret key");
});

test("L-13: JSON answers say nosniff, and the notebook's folders are the server's own (700)", async (t) => {
  const s = await startServer(t, { AUTH: "off" });
  const r = await s.ask("GET", "/api/notebook");
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  await s.ask("PUT", "/api/notebook/note", { headers: { origin: `http://127.0.0.1:${s.port}` }, body: note(3) });
  for (const d of [path.join(s.data, "notebook"), path.join(s.data, "notebook", "me"), path.join(s.data, "notebook", "me", "n")])
    assert.equal(fs.statSync(d).mode & 0o077, 0, `${d} can be read by others`);
});

test("BP-5: a list cut short by a power cut is read from the copy kept before the last save; nothing is written over", async () => {
  const { createNotebook } = await import("../server/notebook.js");
  const { Readable } = await import("node:stream");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-bak-"));
  let nb = createNotebook(dir);
  const put = (i, title) => new Promise((ok) => nb["PUT /api/notebook/note"](Object.assign(Readable.from([JSON.stringify(note(i, { title }))]), { user: { id: "me" }, headers: {} }), {}, new URL("http://x/"), (r, code) => ok(code)));
  assert.equal(await put(1, "first"), 200);
  assert.equal(await put(2, "second"), 200);
  const idx = path.join(dir, "notebook", "me", "index.json");
  fs.writeFileSync(idx, ""); // what a power cut can leave
  nb = createNotebook(dir);
  const list = await new Promise((ok) => nb["GET /api/notebook"]({ user: { id: "me" }, headers: {} }, {}, new URL("http://x/"), (r, code, data) => ok(data)));
  assert.deepEqual(list.notes.map((n) => n.id), [uuid(1)], "the notes known before the last save");
  assert.ok(fs.existsSync(idx + ".bad"), "the unreadable one is kept to look at");
});
