// The server keeps running whatever it's sent, keeps its account file safe, answers only Notes' own pages and apps, and
// keeps the permissions of the files it saves. (It also runs inside the desktop app: desktop/local-server.js.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { startServer, uuid } from "./lib-server.js";
import { ensurePassword } from "../server/auth.js";

const ON = { AUTH: "on", NOTES_IN_CONTAINER: "0" };
const me = { name: "Dana", password: "a long secret" };
const mkdir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));
const modeOf = (f) => fs.statSync(f).mode & 0o7777;
const bearer = (r) => ({ authorization: "Bearer " + r.json.token });
// bytes sent as they are, and what comes back (until the server closes, or a moment passes)
const raw = (port, text, wait = 400) => new Promise((ok) => {
  let got = "";
  const s = net.connect(port, "127.0.0.1", () => s.write(text));
  s.on("data", (d) => (got += d)).on("error", () => {}).on("close", () => ok(got));
  setTimeout(() => s.destroy(), wait);
});

test("no request stops the server: odd addresses, methods, headers and bodies", async (t) => {
  for (const env of [ON, { AUTH: "off" }, { ...ON, AUTH_HEADER: "Remote-User", TRUSTED_PROXIES: "127.0.0.1" }]) {
    const s = await startServer(t, env);
    const paths = ["//", "///", "//[", "http://", "http://[", "http://x:99999/", "/%", "/%00", "/%ff%fe", "/..%2f..%2f", "/\\..\\", "*", "?", "/?%", "/" + "a".repeat(9000),
      "/api/", "/api//", "//api/notebook", "/api/events?ticket=%", "/api/wallpaper?f=__proto__", "/api/files/list?root=__proto__", "/api/files/read?root=constructor&path=%00", "/api/notebook/version?id=__proto__&at=NaN", "/api/notebook/picture?id=../../x"];
    const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE"];
    const sends = paths.flatMap((p) => methods.map((m) => `${m} ${p} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`));
    const post = (p, head, body) => `POST ${p} HTTP/1.1\r\nHost: 127.0.0.1\r\n${head}\r\n\r\n${body}`;
    sends.push("CONNECT x:1 HTTP/1.1\r\nHost: x\r\n\r\n", "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n", "GET / HTTP/1.0\r\n\r\n", "nonsense\r\n\r\n", "\0\0\0\0",
      "GET / HTTP/1.1\r\nHost: [\r\nOrigin: ][\r\nAuthorization: Bearer __proto__\r\nRange: bytes=9-1\r\nX-Forwarded-For: ,,%,\r\nX-Notes-Device: \x01\r\n\r\n",
      "GET /api/auth/status HTTP/1.1\r\nHost: [\r\nOrigin: http://[\r\nRemote-User: \xff\xfe\r\n\r\n",
      ...["null", "5", "[]", "{", '{"name":{"toString":1},"password":[]}', "[".repeat(15_000), '{"__proto__":{"a":1}}'].flatMap((b) => ["/api/auth/setup", "/api/auth/login", "/api/auth/logout", "/api/auth/password", "/api/notebook/read", "/api/notebook/trash/restore"]
        .map((p) => post(p, `Content-Type: application/json\r\nConnection: close\r\nContent-Length: ${b.length}`, b))),
      post("/api/auth/login", "Content-Length: 500", "{"), post("/api/auth/login", "Transfer-Encoding: chunked", "zz\r\n"), post("/api/notebook/picture?id=" + uuid(1), "Content-Length: 500", "x"));
    for (let i = 0; i < sends.length; i += 25) await Promise.all(sends.slice(i, i + 25).map((x) => raw(s.port, x)));
    assert.equal(s.proc.exitCode, null, "still running: " + s.log().slice(-600));
    assert.equal((await s.ask("GET", "/api/auth/status")).status, 200);
    for (const p of ["//", "http://["]) assert.match(await raw(s.port, `GET ${p} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`), /^HTTP\/1\.1 400 /, p);
    assert.doesNotMatch(s.log(), /the server goes on/, "each one was handled where it came in, not by the last resort");
    s.proc.kill();
  }
});

test("a file that can't be written or read fails that one request, not the server", async (t) => {
  if (process.getuid?.() === 0) return t.skip("the superuser may write anywhere");
  const s = await startServer(t, { AUTH: "off" });
  const json = (i) => ({ body: { note: { id: uuid(i), title: "a", body: "words", type: "plain" }, base: 0 } });
  assert.equal((await s.ask("PUT", "/api/notebook/note", json(1))).status, 200);
  const b = path.join(s.data, "notebook", "me", "b"), w = path.join(s.data, "wallpapers"), pic = "a".repeat(20) + ".png";
  fs.mkdirSync(b, { recursive: true }); fs.chmodSync(b, 0o500);
  fs.mkdirSync(w); fs.writeFileSync(path.join(w, pic), "x"); fs.chmodSync(path.join(w, pic), 0);
  t.after(() => fs.chmodSync(b, 0o700));
  const book = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(3_000_000)]);
  const r = await s.ask("POST", `/api/notebook/book?id=${uuid(9)}&size=${book.length}`, { body: book }).catch(() => null);
  assert.ok(!r || r.status >= 500, "the book isn't said to be kept");
  await s.ask("GET", "/api/wallpaper?f=" + pic).catch(() => null);
  assert.equal(s.proc.exitCode, null, s.log());
  assert.equal((await s.ask("GET", "/api/notebook")).status, 200);
  assert.doesNotMatch(s.log(), /the server goes on/);
});

test("a damaged account file: nobody signs in or signs up, the log says what to do, and a copy is used when there is one", async (t) => {
  const first = await startServer(t, ON);
  const made = await first.ask("POST", "/api/auth/setup", { body: me });
  assert.equal(made.status, 200);
  const f = path.join(first.data, "users.json"), good = fs.readFileSync(f, "utf8");
  assert.equal(modeOf(f), 0o600); assert.equal(modeOf(f + ".bak"), 0o600);
  first.proc.kill();
  for (const bad of ["", "[{", "null", "{}", "[null]", "\0\0\0\0"]) {
    fs.writeFileSync(f, bad); fs.rmSync(f + ".bak", { force: true });
    const s = await startServer(t, ON, { data: first.data });
    for (const [m, p, o] of [["GET", "/api/auth/status"], ["GET", "/api/auth/status", { headers: bearer(made) }], ["POST", "/api/auth/setup", { body: { name: "Kim", password: "another secret" } }], ["POST", "/api/auth/login", { body: me }], ["GET", "/api/notebook", { headers: bearer(made) }]]) {
      const r = await s.ask(m, p, o);
      assert.equal(r.status, 503, `${JSON.stringify(bad)} ${m} ${p}`);
      assert.deepEqual(r.json, { error: "account-file" });
    }
    assert.equal(fs.readFileSync(f, "utf8"), bad, "left as it is");
    assert.match(s.log(), /NOBODY CAN SIGN IN[\s\S]*users\.json[\s\S]*notes are safe[\s\S]*To fix it/);
    assert.doesNotMatch(s.log(), /no account yet/);
    s.proc.kill();
  }
  // the copy kept beside it
  fs.writeFileSync(f, good.slice(0, 40)); fs.writeFileSync(f + ".bak", good);
  const s = await startServer(t, ON, { data: first.data });
  assert.equal((await s.ask("GET", "/api/auth/status", { headers: bearer(made) })).json.user.name, "Dana", "still signed in");
  assert.equal((await s.ask("POST", "/api/auth/login", { body: me })).status, 200);
  assert.equal(fs.readFileSync(f, "utf8"), good);
  s.proc.kill();
  // moved away, as the log says: a new account, and the notes are there
  fs.rmSync(f);
  const s2 = await startServer(t, ON, { data: first.data });
  assert.equal((await s2.ask("GET", "/api/auth/status")).json.setup, true);
  assert.equal((await s2.ask("POST", "/api/auth/setup", { body: me })).status, 200);
});

test("an account file the server isn't allowed to read, or a link to nowhere, isn't a new server", async (t) => {
  if (process.getuid?.() === 0) return t.skip("the superuser may read anything");
  for (const make of [(f) => fs.writeFileSync(f, "[]", { mode: 0 }), (f) => fs.symlinkSync("/nowhere/users.json", f), (f) => fs.mkdirSync(f)]) {
    const data = mkdir("notes-acc-");
    make(path.join(data, "users.json"));
    const s = await startServer(t, ON, { data });
    assert.equal((await s.ask("GET", "/api/auth/status")).status, 503);
    assert.equal((await s.ask("POST", "/api/auth/setup", { body: me })).status, 503);
    s.proc.kill();
  }
});

test("the copy of the account file is never an older password", async (t) => {
  const s = await startServer(t, ON);
  const made = await s.ask("POST", "/api/auth/setup", { body: me }), f = path.join(s.data, "users.json");
  assert.equal((await s.ask("POST", "/api/auth/password", { headers: bearer(made), body: { old: me.password, password: "a newer secret" } })).status, 200);
  assert.equal(fs.readFileSync(f + ".bak", "utf8"), fs.readFileSync(f, "utf8"));
  s.proc.kill();
  // (changed by a version that keeps no copy, then opened by this one)
  fs.writeFileSync(f + ".bak", "[]");
  const again = await startServer(t, ON, { data: s.data });
  assert.equal((await again.ask("POST", "/api/auth/login", { body: { ...me, password: "a newer secret" } })).status, 200);
  assert.equal(fs.readFileSync(f + ".bak", "utf8"), fs.readFileSync(f, "utf8"));
});

test("the desktop app's own account mends itself: a damaged file is put aside and the app can make it again", async () => {
  const d = mkdir("notes-local-"), f = path.join(d, "users.json");
  assert.equal(await ensurePassword(d, "Me", "a long secret"), null, "a first start");
  fs.writeFileSync(f, "[{ cut");
  assert.equal(await ensurePassword(d, "Me", "a long secret"), null);
  assert.equal(fs.existsSync(f), false);
  assert.equal(fs.readFileSync(f + ".bad", "utf8"), "[{ cut");
});

test("behind a login service, only Notes' own pages and apps are let in by its name", async (t) => {
  const s = await startServer(t, { ...ON, AUTH_HEADER: "Remote-User", TRUSTED_PROXIES: "127.0.0.1" });
  const ask = (m, p, headers, body) => s.ask(m, p, { headers: { "remote-user": "dana", ...headers }, body });
  const own = `http://127.0.0.1:${s.port}`;
  assert.equal((await ask("GET", "/api/auth/status", { origin: "https://other.example", "sec-fetch-site": "cross-site" })).json.user, null, "nor does it make the account");
  for (const headers of [{}, { origin: own }, { origin: "https://notes.example.org", "sec-fetch-site": "same-origin" }, { origin: "https://localhost", "sec-fetch-site": "cross-site" }]) {
    const note = { id: uuid(1), title: "a", body: "words", type: "plain" };
    assert.equal((await ask("GET", "/api/auth/status", headers)).json.user?.name, "dana", JSON.stringify(headers));
    assert.equal((await ask("GET", "/api/notebook", headers)).status, 200);
    assert.notEqual((await ask("PUT", "/api/notebook/note", headers, { note, base: 0 })).status, 403);
    assert.equal((await ask("POST", "/api/notebook/read", headers, { ids: [uuid(1)] })).json.notes.length, 1);
  }
  for (const origin of ["https://other.example", "null", "https://localhost.other.example", "http://127.0.0.1:1"]) {
    for (const p of ["/api/notebook", "/api/notebook/trash", "/api/notebook/versions?id=" + uuid(1), "/api/files", "/api/events", "/api/devices"]) {
      const r = await ask("GET", p, { origin, "sec-fetch-site": "cross-site" });
      assert.ok([401, 404].includes(r.status), `${origin} ${p} ${r.status}`);
      assert.doesNotMatch(r.body, /words|dana/);
    }
    assert.equal((await ask("PUT", "/api/notebook/note", { origin }, { note: { id: uuid(2), title: "", body: "", type: "plain" }, base: 0 })).status, 401);
  }
});

test("the first account: another website can't make it without the setup code; the page, the apps and scripts can", async (t) => {
  const s = await startServer(t, { ...ON, NOTES_SETUP_CODE: "ABCD-EFGH" });
  const cross = { origin: "https://other.example", "sec-fetch-site": "cross-site" };
  for (const headers of [{ ...cross, "content-type": "text/plain" }, cross, { origin: "null" }])
    for (let i = 0; i < 4; i++) assert.equal((await s.ask("POST", "/api/auth/setup", { headers, body: me })).status, 403);
  // (Notes opened from another server, pointed at this one: it's told a code is needed, and the code works)
  assert.equal((await s.ask("GET", "/api/auth/status", { headers: cross })).json.code, true);
  assert.equal((await s.ask("GET", "/api/auth/status")).json.code, undefined);
  for (const headers of [{}, { origin: `http://127.0.0.1:${s.port}` }, { origin: "https://localhost" }, cross]) {
    const fresh = await startServer(t, { ...ON, NOTES_SETUP_CODE: "ABCD-EFGH" });
    if (headers.origin?.includes("127.0.0.1")) headers.origin = `http://127.0.0.1:${fresh.port}`;
    assert.equal((await fresh.ask("POST", "/api/auth/setup", { headers, body: { ...me, ...(headers === cross ? { code: "abcd efgh" } : {}) } })).status, 200, JSON.stringify(headers));
    fresh.proc.kill();
  }
});

test("a request that never ends doesn't hold up making the first account", async (t) => {
  const s = await startServer(t, ON);
  const hang = net.connect(s.port, "127.0.0.1", () => hang.write("POST /api/auth/setup HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"));
  hang.on("error", () => {});
  t.after(() => hang.destroy());
  await new Promise((r) => setTimeout(r, 300));
  const both = await Promise.all([s.ask("POST", "/api/auth/setup", { body: me }), s.ask("POST", "/api/auth/setup", { body: { ...me, name: "Kim" } })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "and only one is made");
});

test("a linked file keeps its permissions, owner and place when it's saved", { skip: process.platform === "win32" }, async (t) => {
  const d = mkdir("notes-files-"), s = await startServer(t, { AUTH: "off", NOTES_FILES: `Docs=${d}:rw` });
  const save = (f, words) => s.ask("PUT", `/api/files/write?root=Docs&path=${encodeURIComponent(f)}`, { body: words });
  for (const mode of [0o600, 0o640, 0o664, 0o444, 0o400, 0o755]) {
    const f = path.join(d, `m${mode}.md`);
    fs.writeFileSync(f, "a longer text from before"); fs.chmodSync(f, mode);
    assert.equal((await save(path.basename(f), "new words")).status, 200);
    assert.equal(modeOf(f).toString(8), mode.toString(8));
    assert.equal(fs.readFileSync(f, "utf8"), "new words");
  }
  const group = process.getgroups().find((g) => g !== process.getgid());
  if (group !== undefined) {
    const f = path.join(d, "group.md"); fs.writeFileSync(f, "x"); fs.chmodSync(f, 0o640); fs.chownSync(f, process.getuid(), group); fs.chmodSync(f, 0o640);
    assert.equal((await save("group.md", "y")).status, 200);
    assert.equal(fs.statSync(f).gid, group); assert.equal(modeOf(f), 0o640);
  }
  fs.mkdirSync(path.join(d, "sub")); fs.writeFileSync(path.join(d, "sub", "real.md"), "x", { mode: 0o600 }); fs.symlinkSync("sub/real.md", path.join(d, "link.md"));
  assert.equal((await save("link.md", "through the link")).status, 200);
  assert.ok(fs.lstatSync(path.join(d, "link.md")).isSymbolicLink());
  assert.equal(fs.readFileSync(path.join(d, "sub", "real.md"), "utf8"), "through the link");
  assert.equal(modeOf(path.join(d, "sub", "real.md")), 0o600);
  assert.deepEqual(fs.readdirSync(d).concat(fs.readdirSync(path.join(d, "sub"))).filter((x) => x.includes("tmp")), [], "nothing left beside it");
});

test("where a new file can't look like the old one (Windows), the file itself is written over", async () => {
  const { replaceFile } = await import("../server/write.js");
  const d = mkdir("notes-win-"), f = path.join(d, "a.md");
  for (const [mode, words] of [[0o640, "short"], [0o444, "a good deal longer than it was before"], [0o600, ""]]) {
    if (!fs.existsSync(f)) fs.writeFileSync(f, "the words before");
    fs.chmodSync(f, mode);
    const { ino } = fs.statSync(f);
    replaceFile(f, Buffer.from(words), { platform: "win32" });
    assert.equal(fs.readFileSync(f, "utf8"), words);
    assert.equal(fs.statSync(f).ino, ino, "the same file");
    if (process.platform !== "win32") assert.equal(modeOf(f), mode);
  }
  assert.deepEqual(fs.readdirSync(d), ["a.md"]);
});

test("an app whose server can't read its account file says so, and keeps its notes", async (t) => {
  const L = await import("./lib-store.js"), S = await L.loadStore();
  const { checkSession, signIn } = await import("../src/core/session.js");
  const { dismissToast } = await import("../src/stores/notes.js");
  const real = globalThis.fetch;
  const answer = (body, status) => { globalThis.fetch = async (u) => (String(u).includes("/auth/") ? new Response(JSON.stringify(body), { status }) : real(u)); };
  // (put right again, passed or not: an app that finds no server keeps asking, and the test would never end)
  t.after(async () => {
    answer({ mode: "off", user: { id: "me", name: "Me" } }, 200);
    try { assert.equal(await checkSession(), "in"); } finally { globalThis.fetch = real; }
    for (const x of S.toasts) dismissToast(x.id);
  });
  answer({ error: "account-file" }, 503);
  assert.equal(await checkSession(), "away", "not signed out");
  await assert.rejects(signIn("Dana", "a long secret"), /can't read its account file/);
  assert.ok(S.toasts.some((x) => /can't read its account file/.test(x.title)));
});
