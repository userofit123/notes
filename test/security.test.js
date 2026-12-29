// The security audit's findings (notes/audit2/security.md), each tried against the real server the way an attacker or
// another website would. Each of these failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, uuid } from "./lib-server.js";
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
  assert.ok(localAddress("100.101.102.103") && localAddress("192.168.1.5") && localAddress("::1") && !localAddress("203.0.113.7"));
});

test("M-1: from the owner's own network a new server needs no code, as before", async (t) => {
  const s = await startServer(t, { AUTH: "on" });
  assert.equal((await s.ask("POST", "/api/auth/setup", { body: { name: "Owner", password: "a long secret" } })).status, 200);
});
