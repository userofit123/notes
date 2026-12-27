import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createNotebook } from "../server/notebook.js";
import { createClaude, textOf } from "../server/claude.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-claude-"));
  const nb = createNotebook(dir), cl = createClaude(dir, { readBook: nb.readBook, version: "t" });
  const req = (body, extra = {}) => { const r = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]); return Object.assign(r, { user: { id: "me" }, headers: { "content-type": "application/json" }, ...extra }); };
  const app = async (routes, route, body) => { let out; await routes[route](req(body), {}, new URL("http://x/"), (r, status, data) => { out = { status, data }; }); return out; };
  const mcp = async (key, body, { headers = {}, inPath = false } = {}) => {
    const r = req(body, { method: "POST", headers: { "content-type": "application/json", ...(inPath ? {} : { authorization: `Bearer ${key}` }), ...headers } });
    let status, data = "";
    const res = { writeHead: (s) => { status = s; }, end: (d) => { data = d ?? ""; } };
    await cl.mcp(r, res, new URL(`http://x/mcp${inPath ? "/" + key : ""}`));
    return { status, data: data ? JSON.parse(data) : null };
  };
  return { nb, cl, app, mcp };
}
async function seed(t) {
  await t.app(t.nb, "PUT /api/notebook/folder", { id: id(10), name: "Work" });
  await t.app(t.nb, "PUT /api/notebook/folder", { id: id(11), name: "Private", set: { lock: "app" } });
  await t.app(t.nb, "PUT /api/notebook/note", { note: { id: id(1), title: "Roadmap", body: "<p>Ship the <b>search</b> first</p>", type: "rich", folder: id(10), at: 5 }, base: 0 });
  await t.app(t.nb, "PUT /api/notebook/note", { note: { id: id(2), title: "Diary", body: "secret words", type: "plain", folder: id(11), at: 6 }, base: 0 });
  await t.app(t.nb, "PUT /api/notebook/note", { note: { id: id(3), title: "", body: "CIPHER", enc: 1, type: "rich", folder: id(10), at: 7 }, base: 0 });
  await t.app(t.nb, "PUT /api/notebook/note", { note: { id: id(4), title: "Loose", body: "search me", type: "plain", folder: null, at: 8 }, base: 0 });
}
test("off until a key is made; with one, Claude reads only the chosen folders", async () => {
  const t = make(); await seed(t);
  assert.equal((await t.app(t.cl, "GET /api/claude")).data.on, false);
  assert.equal((await t.mcp("nk_" + "a".repeat(43), { jsonrpc: "2.0", id: 1, method: "tools/list" })).status, 401);
  const { key } = (await t.app(t.cl, "POST /api/claude/key", { folders: [id(10), id(11)] })).data;
  assert.match(key, /^nk_/);
  assert.deepEqual((await t.app(t.cl, "GET /api/claude")).data.folders, [id(10)], "a locked folder can't be shared");
  const init = await t.mcp(key, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.data.result.serverInfo.name, "notes");
  assert.equal((await t.mcp(key, { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const found = JSON.parse((await t.mcp(key, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "search_notes", arguments: { query: "search" } } })).data.result.content[0].text);
  assert.deepEqual(found.map((x) => x.name), ["Roadmap"], "not the note in no folder, not the encrypted one");
  const read = JSON.parse((await t.mcp(key, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_note", arguments: { id: id(1) } } })).data.result.content[0].text);
  assert.equal(read.text, "Ship the search first");
  assert.equal((await t.mcp(key, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "read_note", arguments: { id: id(2) } } })).data.result.isError, true);
  await t.app(t.cl, "PUT /api/claude/folders", { folders: [id(10), "none"] });
  const all = JSON.parse((await t.mcp(key, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "list_notes", arguments: {} } })).data.result.content[0].text);
  assert.deepEqual(all.map((x) => x.name), ["Loose", "Roadmap"]);
  assert.equal((await t.mcp(key, { jsonrpc: "2.0", id: 6, method: "tools/list" }, { headers: { origin: "https://evil.example" } })).status, 403, "never from a web page");
  await t.app(t.cl, "POST /api/claude/off");
  assert.equal((await t.mcp(key, { jsonrpc: "2.0", id: 7, method: "tools/list" })).status, 401, "the key stops working");
});
test("a rich note reads as plain text", () => {
  assert.equal(textOf("<h1>Plan</h1><ul><li><p>One &amp; two</p></li></ul>"), "Plan\n- One & two");
});

test("(review RC-1) a note whose folder, any folder above it, or the notebook is set to encrypt or lock is never read, encrypted yet or not", async () => {
  const t = make(); await seed(t);
  await t.app(t.nb, "PUT /api/notebook/folder", { id: id(12), name: "Projects", parent: id(10), set: { encrypt: true } });
  await t.app(t.nb, "PUT /api/notebook/folder", { id: id(13), name: "Deep", parent: id(12) });
  await t.app(t.nb, "PUT /api/notebook/note", { note: { id: id(5), title: "Sprint backlog", body: "plain words not locked yet", type: "plain", folder: id(12), at: 9 }, base: 0 });
  await t.app(t.nb, "PUT /api/notebook/note", { note: { id: id(6), title: "Deeper", body: "plain words too", type: "plain", folder: id(13), at: 10 }, base: 0 });
  const { key } = (await t.app(t.cl, "POST /api/claude/key", { folders: [] })).data;
  await t.app(t.cl, "PUT /api/claude/folders", { folders: [id(10), id(12), "none"] });
  const ask = async (name, args = {}) => (await t.mcp(key, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).data.result;
  const listed = JSON.parse((await ask("list_notes")).content[0].text).map((x) => x.name);
  assert.deepEqual(listed.sort(), ["Loose", "Roadmap"]);
  assert.equal((await ask("read_note", { id: id(5) })).isError, true);
  assert.equal((await ask("read_note", { id: id(6) })).isError, true, "a folder inside an encrypted one");
  assert.match((await ask("search_notes", { query: "plain words" })).content[0].text, /No note/);
  const counts = JSON.parse((await ask("list_folders")).content[0].text);
  assert.deepEqual(counts.map((f) => [f.name, f.notes]).sort(), [["Notes in no folder", 1], ["Work", 1]]);
  // the whole notebook set to encrypt: notes in no folder are never read either
  await t.app(t.nb, "PUT /api/notebook/settings", { settings: { encrypt: true } });
  assert.deepEqual(JSON.parse((await ask("list_notes")).content[0].text), []);
  const st = (await t.app(t.cl, "GET /api/claude")).data;
  assert.equal(st.why.none, "notebook-encrypted");
  assert.equal(st.why[id(13)], "in-encrypted");
  assert.equal(st.why[id(10)], "notebook-encrypted", "a folder under a notebook set to encrypt says why");
});
test("(review) the key goes only in the Authorization header, never in the address", async () => {
  const t = make(); await seed(t);
  const { key } = (await t.app(t.cl, "POST /api/claude/key", { folders: [id(10)] })).data;
  assert.equal((await t.mcp(key, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { inPath: true })).status, 404);
  assert.equal((await t.mcp(key, { jsonrpc: "2.0", id: 1, method: "tools/list" })).status, 200);
});
