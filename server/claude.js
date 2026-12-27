// (R, Round B) Claude access: Claude can read the notes in folders you choose, through an MCP endpoint on this server
// (POST /mcp), with a key of its own. Off until you make a key (Settings → Claude access); read only; never a locked
// folder's notes or an encrypted note (the server can't read those anyway); the key can be removed at any time.
//   DATA_DIR/claude.json  { keys: { <sha256 of the key>: { user, folders: [ids, "none" for notes in no folder], at, used } } }
// The key goes with each request as "Authorization: Bearer <key>", never in the address (a proxy's logs could keep
// it). Use HTTPS, so the key never crosses the network as plain text. Only its hash is kept here.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { bodyJson } from "./net.js";

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^nk_[A-Za-z0-9_-]{43}$/;
const hash = (k) => crypto.createHash("sha256").update(k).digest("hex");
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
// a rich note's HTML as plain text (the server ships without the app's own code)
export function textOf(body) {
  const s = String(body ?? "");
  if (!/^\s*</.test(s)) return s;
  return s.replace(/<(br|\/p|\/h[1-6]|\/li|\/blockquote|\/pre|\/tr)\b[^>]*>/gi, "\n").replace(/<li\b[^>]*>/gi, "- ").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim();
}

export function createClaude(dataDir, { readBook, version = "0", ownPage = () => true, now = Date.now } = {}) {
  const file = path.join(dataDir, "claude.json");
  let store = { keys: {} };
  try { store = { keys: {}, ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { /* none yet */ }
  const save = () => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file + ".tmp", JSON.stringify(store), { mode: 0o600 }); fs.renameSync(file + ".tmp", file); };
  const mine = (user) => Object.entries(store.keys).find(([, k]) => k.user === user);
  const rate = new Map();

  // a folder's chain (itself and the folders it's in)
  const chain = (db, id) => { const out = []; let f = id; for (let i = 0; f && db.folders[f] && i < 20; i++) { out.push(f); f = db.folders[f].parent ?? null; } return out; };
  // (review RC-1) locked or encrypted by its settings, whether or not a device has locked its words yet: a folder, any
  // folder it's in, or the whole notebook (for a note in no folder too)
  const LOCKS = ["app", "own"];
  const bookLocked = (db) => LOCKS.includes(db.settings?.lock);
  const locked = (db, id) => bookLocked(db) || (id ? chain(db, id).some((f) => LOCKS.includes(db.folders[f]?.set?.lock)) : false);
  const encrypted = (db, id) => { if (id) for (const f of chain(db, id)) if (db.folders[f]?.set?.encrypt === true) return true; return !!db.settings?.encrypt; };
  const closed = (db, id) => locked(db, id) || encrypted(db, id);
  const pathOf = (db, id) => (id ? chain(db, id).reverse().map((f) => db.folders[f]?.name ?? "").join(" / ") : "No folder");
  // the folders a person may share: not locked, not encrypted, not a linked folder
  // why a folder can't be shared (Settings shows it beside the folder), or null
  function whyNot(db, id) {
    if (bookLocked(db)) return "notebook-locked";
    if (id === "none") return db.settings?.encrypt ? "notebook-encrypted" : null;
    if (!Object.hasOwn(db.folders, id)) return "gone";
    if (db.folders[id].link) return "linked";
    const up = chain(db, id);
    if (LOCKS.includes(db.folders[id].set?.lock)) return "locked";
    if (up.slice(1).some((f) => LOCKS.includes(db.folders[f]?.set?.lock))) return "in-locked";
    if (db.folders[id].set?.encrypt === true) return "encrypted";
    if (up.slice(1).some((f) => db.folders[f]?.set?.encrypt === true)) return "in-encrypted";
    if (db.settings?.encrypt) return "notebook-encrypted";
    return null;
  }
  const shareable = (db, id) => (id === "none" ? !closed(db, null) : Object.hasOwn(db.folders, id) && !closed(db, id) && !db.folders[id].link);
  // the notes a key may read: in a chosen folder or one inside it, not locked or encrypted, not linked to a file
  function readable(k) {
    const { db, text } = readBook(k.user);
    const chosen = new Set(k.folders.filter((f) => shareable(db, f)));
    const inChosen = (folder) => (folder ? chain(db, folder).some((f) => chosen.has(f)) : chosen.has("none"));
    const notes = Object.entries(db.notes).filter(([, n]) => !n.enc && !n.link && !LOCKS.includes(n.set?.lock) && inChosen(n.folder) && !closed(db, n.folder ?? null))
      .map(([id, n]) => ({ id, title: n.title || "", folder: n.folder ?? null, at: n.at, type: n.type }));
    return { db, text, notes, chosen };
  }
  const say = (o) => ({ content: [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o, null, 2) }] });
  const TOOLS = [
    { name: "list_folders", description: "The folders of Notes that you may read, with how many notes each holds.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
    { name: "list_notes", description: "The most recently edited notes you may read, optionally in one folder (with the folders inside it).", inputSchema: { type: "object", properties: { folder: { type: "string", description: "A folder's id from list_folders" }, limit: { type: "integer", minimum: 1, maximum: 50 } } }, annotations: { readOnlyHint: true } },
    { name: "search_notes", description: "Find notes you may read by words in their name or text. Returns each note's id, name, folder and a short piece of text.", inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 20 } }, required: ["query"] }, annotations: { readOnlyHint: true } },
    { name: "read_note", description: "A note's whole text, by its id.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] }, annotations: { readOnlyHint: true } },
  ];
  function call(k, name, args = {}) {
    const r = readable(k);
    const row = (n) => ({ id: n.id, name: n.title || textOf(r.text(n.id)).split("\n").find((l) => l.trim())?.slice(0, 80) || "Untitled", folder: pathOf(r.db, n.folder), edited: new Date(n.at).toISOString() });
    if (name === "list_folders") {
      const out = [...r.chosen].map((f) => ({ id: f, name: f === "none" ? "Notes in no folder" : pathOf(r.db, f), notes: r.notes.filter((n) => (f === "none" ? !n.folder : n.folder && chain(r.db, n.folder).includes(f))).length }));
      return say(out.length ? out : "No folders are shared with Claude yet. They're chosen in Notes: Settings, Claude access.");
    }
    if (name === "list_notes") {
      const lim = Math.min(50, Math.max(1, Number(args.limit) || 20)), f = args.folder ? String(args.folder) : null;
      const list = r.notes.filter((n) => !f || (f === "none" ? !n.folder : n.folder && chain(r.db, n.folder).includes(f))).sort((a, z) => z.at - a.at).slice(0, lim);
      return say(list.map(row));
    }
    if (name === "search_notes") {
      const q = String(args.query ?? "").trim().toLowerCase().slice(0, 200), lim = Math.min(20, Math.max(1, Number(args.limit) || 10));
      if (!q) return { ...say("Give some words to look for."), isError: true };
      const words = q.split(/\s+/);
      const hits = [];
      for (const n of r.notes) {
        const t = textOf(r.text(n.id)), hay = `${n.title}\n${t}`.toLowerCase();
        if (!words.every((w) => hay.includes(w))) continue;
        const at = Math.max(0, hay.indexOf(words[0]) - 60);
        hits.push({ ...row(n), text: (at ? "…" : "") + `${n.title}\n${t}`.slice(at, at + 220).replace(/\s+/g, " ").trim() + "…" });
      }
      hits.sort((a, z) => z.edited.localeCompare(a.edited));
      return say(hits.length ? hits.slice(0, lim) : "No note you may read has those words.");
    }
    if (name === "read_note") {
      const id = String(args.id ?? ""), n = ID.test(id) ? r.notes.find((x) => x.id === id) : null;
      if (!n) return { ...say("There's no note with that id that you may read."), isError: true };
      const t = textOf(r.text(n.id));
      return say({ ...row(n), kind: n.type === "plain" ? "Markdown" : "Rich text", text: t.length > 100_000 ? t.slice(0, 100_000) + "\n[…the rest is cut]" : t });
    }
    return { ...say(`No tool called ${name}.`), isError: true };
  }
  function rpc(k, m) {
    if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return m && m.id !== undefined ? { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32600, message: "Invalid request" } } : null;
    const done = (result) => (m.id === undefined ? null : { jsonrpc: "2.0", id: m.id, result });
    switch (m.method) {
      case "initialize": return done({ protocolVersion: PROTOCOLS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : PROTOCOLS[0], capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "notes", title: "Notes", version }, instructions: "Read-only access to the folders of Notes that its owner chose. Search first, then read the notes you need." });
      case "ping": return done({});
      case "tools/list": return done({ tools: TOOLS });
      case "tools/call": return done(call(k, m.params?.name, m.params?.arguments ?? {}));
      default: return m.id === undefined ? null : { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } };
    }
  }
  // The MCP endpoint, before the app's own sign-in (index.js): its own key, never a person's sign-in
  async function mcp(req, res, url) {
    const out = (code, data, headers = {}) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...headers }); res.end(data === undefined ? "" : JSON.stringify(data)); };
    // a web page in a browser never gets in (it would carry an Origin); Claude's own apps send none
    if (req.headers.origin) return out(403, { error: "no-browser" });
    if (req.method !== "POST") return out(405, { error: "post-only" }, { allow: "POST" });
    // (review) the key only in the Authorization header: an address can end up in a proxy's logs
    if (url.pathname !== "/mcp") return out(404, { error: "not-found" });
    const key = /^bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? "";
    const h = KEY.test(key) ? hash(key) : null, k = h ? store.keys[h] : null;
    if (!k) return out(401, { jsonrpc: "2.0", id: null, error: { code: -32001, message: "This key isn't known. Make a new one in Notes: Settings, Claude access." } }, { "www-authenticate": "Bearer" });
    const r = rate.get(h) ?? { at: now(), n: 0 };
    if (now() - r.at > 60_000) { r.at = now(); r.n = 0; }
    if (++r.n > 120) { rate.set(h, r); return out(429, { error: "slow-down" }); }
    rate.set(h, r);
    let body;
    try { body = await bodyJson(req, 200_000); } catch { return out(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
    if (now() - (k.used ?? 0) > 3_600_000) { k.used = now(); save(); }
    const answers = (Array.isArray(body) ? body : [body]).map((m) => rpc(k, m)).filter(Boolean);
    if (!answers.length) { res.writeHead(202); return res.end(); }
    return out(200, Array.isArray(body) ? answers : answers[0]);
  }
  const routes = {
    // what this person has set: on (a key exists), which folders, when the key was made and last used
    "GET /api/claude": (req, res, url, send) => {
      const m = mine(req.user.id), { db } = readBook(req.user.id);
      send(res, 200, { on: !!m, folders: m?.[1].folders ?? [], at: m?.[1].at ?? null, used: m?.[1].used ?? null,
        blocked: ["none", ...Object.keys(db.folders)].filter((f) => !shareable(db, f)),
        why: Object.fromEntries(["none", ...Object.keys(db.folders)].map((f) => [f, whyNot(db, f)]).filter(([, w]) => w)) });
    },
    "PUT /api/claude/folders": async (req, res, url, send) => {
      if (!ownPage(req)) return send(res, 403, { error: "not-from-app" });
      const m = mine(req.user.id); if (!m) return send(res, 409, { error: "no-key" });
      const { folders } = await bodyJson(req, 100_000);
      const { db } = readBook(req.user.id);
      m[1].folders = [...new Set((Array.isArray(folders) ? folders : []).filter((f) => typeof f === "string" && (f === "none" || ID.test(f)) && shareable(db, f)))].slice(0, 500);
      save(); send(res, 200, { folders: m[1].folders });
    },
    // a new key (the old one stops working); shown once, kept only as its hash
    "POST /api/claude/key": async (req, res, url, send) => {
      if (!ownPage(req)) return send(res, 403, { error: "not-from-app" });
      const { folders } = await bodyJson(req, 100_000).catch(() => ({}));
      const was = mine(req.user.id);
      if (was) delete store.keys[was[0]];
      const key = "nk_" + crypto.randomBytes(32).toString("base64url");
      const { db } = readBook(req.user.id);
      store.keys[hash(key)] = { user: req.user.id, folders: (was?.[1].folders ?? (Array.isArray(folders) ? folders : [])).filter((f) => typeof f === "string" && shareable(db, f)), at: now(), used: null };
      save(); send(res, 200, { key });
    },
    "POST /api/claude/off": async (req, res, url, send) => {
      if (!ownPage(req)) return send(res, 403, { error: "not-from-app" });
      const was = mine(req.user.id);
      if (was) { delete store.keys[was[0]]; save(); }
      send(res, 200, { on: false });
    },
  };
  Object.defineProperty(routes, "mcp", { value: mcp });
  Object.defineProperty(routes, "removeUser", { value: (id) => { for (const [h, k] of Object.entries(store.keys)) if (k.user === id) delete store.keys[h]; save(); } });
  return routes;
}
