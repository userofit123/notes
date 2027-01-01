// The server keeps running whatever it's sent, keeps its account file safe, answers only Notes' own pages and apps, and
// keeps the permissions of the files it saves. (It also runs inside the desktop app: desktop/local-server.js.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { startServer, uuid } from "./lib-server.js";
import { execFileSync, spawn } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { createAuth, ensurePassword } from "../server/auth.js";
import { replaceFile } from "../server/write.js";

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

test("a test server whose port is taken starts on another one, and never answers for someone else's", async (t) => {
  const other = http.createServer((req, res) => res.end("someone else"));
  let port;
  do { other.close(); await new Promise((ok) => other.listen(0, "127.0.0.1", ok)); port = other.address().port; } while (port < 20000 || port >= 50000);
  t.after(() => other.close());
  t.mock.method(Math, "random", () => (port - 20000 + 0.5) / 30000, { times: 1 });
  const s = await startServer(t);
  assert.notEqual(s.port, port);
  assert.equal((await s.ask("GET", "/api/auth/status")).json.mode, "off");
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

test("a log that can't be written doesn't hold up the server", { skip: process.platform !== "linux" }, async (t) => {
  for (const how of ["a full disk", "nobody reading"]) {
    const port = await new Promise((ok) => { const x = net.createServer().listen(0, "127.0.0.1", () => { const { port: free } = /** @type {any} */ (x.address()); x.close(() => ok(free)); }); });
    const out = how === "a full disk" ? fs.openSync("/dev/full", "w") : "pipe";
    const p = spawn(process.execPath, [path.resolve(import.meta.dirname, "../server/index.js")], { env: { ...process.env, ...ON, DATA_DIR: mkdir("notes-log-"), PORT: String(port), LISTEN_HOST: "127.0.0.1" }, stdio: ["ignore", out, out] });
    t.after(() => p.kill("SIGKILL"));
// (not fetch: the app's tests above put their own in its place)
    const ask = async (what, body) => Number((await raw(port, `${body ? "POST" : "GET"} /api/auth/${what} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nContent-Length: ${body?.length ?? 0}\r\n\r\n${body ?? ""}`, 4000)).split(" ")[1]);
    for (let i = 0; i < 100 && (await ask("status")) !== 200; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(p.exitCode, null, "it started");
    p.stdout?.destroy(); p.stderr?.destroy();
    const used = () => { const f = fs.readFileSync(`/proc/${p.pid}/stat`, "utf8").split(") ")[1].split(" "); return Number(f[11]) + Number(f[12]); }; // hundredths of a second
    for (let i = 0; i < 3; i++) assert.equal(await ask("login", '{"name":"x","password":"y"}'), 401, how);
    const before = used();
    await new Promise((r) => setTimeout(r, 1000));
    assert.ok(used() - before < 50, `${how}: at rest`);
    assert.equal(await ask("login", '{"name":"x","password":"y"}'), 401, how);
    assert.equal(p.exitCode, null);
  }
});

test("when the copy of the account file can't be saved, no older one stays, and the log says so", async () => {
  const d = mkdir("notes-copy-"), f = path.join(d, "users.json");
  assert.equal(await ensurePassword(d, "Dana", "x"), null);
  fs.writeFileSync(f, JSON.stringify([{ id: "me", name: "Dana", salt: "00", hash: "00", admin: true }]));
  await ensurePassword(d, "Dana", "the first password");
  assert.ok(fs.existsSync(f + ".bak"));
  fs.mkdirSync(f + ".bak.tmp"); // (in the way of writing the copy)
  const said = [], warn = console.warn;
  console.warn = (m) => said.push(m);
  try { await ensurePassword(d, "Dana", "the second password"); } finally { console.warn = warn; }
  assert.equal(fs.existsSync(f + ".bak"), false);
  assert.match(said.join(), /spare copy/);
});

test("a damaged account file that can't be put back keeps its copy for the next start", async (t) => {
  const s = await startServer(t, ON);
  await s.ask("POST", "/api/auth/setup", { body: me });
  s.proc.kill();
  const f = path.join(s.data, "users.json"), newer = { ...me, password: "the newer password" };
  await ensurePassword(s.data, me.name, newer.password);
  fs.writeFileSync(f, "[{ cut");
  fs.mkdirSync(f + ".tmp"); // (in the way of writing the file, as a full disk is)
  (await startServer(t, ON, { data: s.data })).proc.kill();
  fs.rmdirSync(f + ".tmp");
  const again = await startServer(t, ON, { data: s.data });
  assert.equal((await again.ask("POST", "/api/auth/login", { body: newer })).status, 200);
  assert.equal((await again.ask("POST", "/api/auth/login", { body: me })).status, 401);
});

test("an account file that holds no account beside a copy that does is damaged, not new", async (t) => {
  const s = await startServer(t, ON);
  await s.ask("POST", "/api/auth/setup", { body: me });
  s.proc.kill();
  const f = path.join(s.data, "users.json");
  fs.writeFileSync(f, "[]");
  const again = await startServer(t, ON, { data: s.data });
  assert.equal((await again.ask("GET", "/api/auth/status")).json.setup, false);
  assert.equal((await again.ask("POST", "/api/auth/login", { body: me })).status, 200);
  again.proc.kill();
  fs.writeFileSync(f, "[]"); fs.writeFileSync(f + ".bak", "[{");
  const broken = await startServer(t, ON, { data: s.data });
  assert.equal((await broken.ask("POST", "/api/auth/setup", { body: me })).status, 503);
});

test("a linked file is never readable by more people after it's saved: its access list stays", { skip: process.platform !== "linux" }, (t) => {
  const f = path.join(mkdir("notes-acl-"), "a.md"), list = () => execFileSync("getfacl", ["-cp", f], { encoding: "utf8" });
  for (const [mode, rules] of [[0o600, "u:65534:rw,g::---"], [0o644, "u:65534:rw"]]) {
    fs.writeFileSync(f, "old"); fs.chmodSync(f, mode);
    try { execFileSync("setfacl", ["-b", f]); execFileSync("setfacl", ["-m", rules, f]); } catch { return t.skip("no access lists here"); }
    const before = list();
    replaceFile(f, Buffer.from("new words"));
    assert.equal(list(), before); assert.equal(fs.readFileSync(f, "utf8"), "new words");
  }
});

test("a file everyone may read is swapped for the new one, never half written", { skip: process.platform === "win32" }, () => {
  const f = path.join(mkdir("notes-swap-"), "a.md");
  fs.writeFileSync(f, "old"); fs.chmodSync(f, 0o644);
  const was = fs.statSync(f).ino;
  replaceFile(f, Buffer.from("new words"));
  assert.notEqual(fs.statSync(f).ino, was);
  assert.equal(modeOf(f), 0o644); assert.equal(fs.readFileSync(f, "utf8"), "new words");
});

test("when neither the new words nor the old ones can be written, the new ones are kept and the error says where", () => {
  const d = mkdir("notes-torn-"), f = path.join(d, "a.md"), real = fs.writeSync;
  for (const back of [true, false]) {
    fs.writeFileSync(f, "the old words"); fs.chmodSync(f, 0o664); // (one that is written over itself)
    let n = 0;
    fs.writeSync = (...a) => {
      if (typeof a[4] !== "number") return Reflect.apply(real, fs, a);
      n++;
      if (n === 1) return real(a[0], a[1], a[2], 3, a[4]);
      if (n === 2 || !back) throw Object.assign(new Error("full"), { code: "ENOSPC" });
      return Reflect.apply(real, fs, a);
    };
    syncBuiltinESMExports();
    let error;
    try { replaceFile(f, Buffer.from("THE NEW WORDS")); } catch (e) { error = e; } finally { fs.writeSync = real; syncBuiltinESMExports(); }
    const kept = fs.readdirSync(d).filter((x) => x !== "a.md");
    assert.ok(error);
    if (back) { assert.equal(fs.readFileSync(f, "utf8"), "the old words"); assert.deepEqual(kept, []); continue; }
    assert.equal(kept.length, 1);
    assert.ok(error.message.includes(path.join(d, kept[0])), error.message);
    assert.equal(fs.readFileSync(path.join(d, kept[0]), "utf8"), "THE NEW WORDS");
  }
});

test("the desktop app waits for nothing between looking at a linked file and writing it", () => {
  const main = fs.readFileSync(path.resolve(import.meta.dirname, "../desktop/main.js"), "utf8");
  const body = main.slice(main.indexOf('ipcMain.handle("files-write"')).split("\n});")[0], look = body.indexOf("allowed(p)");
  assert.ok(look > 0 && body.indexOf("write(f,") > look);
  assert.doesNotMatch(body.slice(look), /await|\.then\(/);
});

test("requests held back and finished together get no more tries than others", async (t) => {
  const s = await startServer(t, { ...ON, NOTES_SETUP_CODE: "ABCD-EFGH" });
  const flood = async (p, make) => {
    const all = Array.from({ length: 60 }, (_, i) => new Promise((ok) => {
      const b = JSON.stringify(make(i)); let got = "";
      const c = net.connect(s.port, "127.0.0.1", () => c.write(`POST ${p} HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Forwarded-For: 192.0.2.7\r\nConnection: close\r\nContent-Length: ${b.length}\r\n\r\n${b.slice(0, -1)}`));
      c.on("data", (d) => (got += d)).on("error", () => {}).on("close", () => ok(got.split(" ")[1]));
      setTimeout(() => c.write(b.slice(-1)), 500);
    }));
    return (await Promise.all(all)).filter((x) => x !== "429" && x !== "409").length;
  };
  assert.ok((await flood("/api/auth/setup", (i) => ({ ...me, code: "WRONG" + i }))) <= 8);
  const made = await startServer(t, ON);
  await made.ask("POST", "/api/auth/setup", { body: me });
  s.port = made.port;
  // (one after another, not two at a time: each waits until the one before is answered)
  const auth = createAuth(mkdir("notes-tries-"), { mode: "on", say: () => {} });
  const held = Array.from({ length: 30 }, () => {
    let finish; const gate = new Promise((ok) => (finish = ok));
    const req = { headers: {}, socket: { remoteAddress: "127.0.0.1" }, on(what, fn) { if (what === "data") gate.then(() => fn('{"name":"x","password":"y"}')); if (what === "end") gate.then(() => fn()); return req; } };
    const answer = new Promise((ok) => auth.routes["POST /api/auth/login"](req, {}, new URL("http://x/"), (_, code) => ok(code)));
    return async () => { finish(); return answer; };
  });
  const codes = [];
  for (const go of held) codes.push(await go());
  assert.equal(codes.filter((c) => c === 401).length, 8);
  assert.ok((await flood("/api/auth/login", () => ({ name: "Dana", password: "a wrong one" }))) <= 8);
});

test("a sign-in that never finishes arriving is let go after 30 seconds", async (t) => {
  const s = await startServer(t, ON), from = Date.now();
  const got = await Promise.all(["setup", "login"].map((p) => raw(s.port, `POST /api/auth/${p} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 100\r\n\r\n{`, 40_000)));
  for (const g of got) assert.match(g, /^HTTP\/1\.1 408 /);
  assert.ok(Date.now() - from < 38_000, "and the connection is closed");
});

test("asked to stop, the server finishes the save under way, lets the live pages go and leaves by itself", { skip: process.platform === "win32" }, async (t) => {
  for (const signal of ["SIGTERM", "SIGINT"]) {
    const s = await startServer(t);
    const live = http.get({ host: "127.0.0.1", port: s.port, path: "/api/events", agent: false });
    const ended = new Promise((r) => live.on("response", (res) => { res.resume(); res.on("end", () => r(true)); res.on("error", () => r(false)); }));
    live.on("error", () => {});
    await new Promise((r) => live.on("response", r));
    const body = JSON.stringify({ note: { id: uuid(1), title: "Kept", type: "rich", body: "<p>to the end</p>", at: Date.now(), created: Date.now() }, base: 0 });
    const save = http.request({ host: "127.0.0.1", port: s.port, path: "/api/notebook/note", method: "PUT", agent: new http.Agent({ keepAlive: true }), headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } });
    const answer = new Promise((ok, no) => { save.on("response", (r) => { r.resume(); ok(r.statusCode); }); save.on("error", no); });
    save.write(body.slice(0, 20));
    await new Promise((r) => setTimeout(r, 300));
    const gone = new Promise((r) => s.proc.once("exit", (code, sig) => r({ code, sig })));
    const at = Date.now();
    s.proc.kill(signal);
    assert.equal(await ended, true, "the live page is let go");
    await assert.rejects(s.ask("GET", "/api/auth/status"), "nothing new is taken");
    save.end(body.slice(20));
    assert.equal(await answer, 200, signal);
    assert.deepEqual(await gone, { code: 0, sig: null }, signal);
    assert.ok(Date.now() - at < 4000, "without waiting for a connection nobody uses");
    const again = await startServer(t, {}, { data: s.data });
    assert.match((await again.ask("POST", "/api/notebook/read", { body: { ids: [uuid(1)] } })).body, /to the end/);
  }
});
