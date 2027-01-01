// Who may use Notes. People sign in with a name and password; the first person to open a new server
// creates the first account (and may add others). Behind a login service (Authelia, Authentik...) the name
// can come from its header instead (AUTH_HEADER=Remote-User), but only on requests that come through the
// proxies listed in TRUSTED_PROXIES: anyone else could simply send that header. AUTH=off turns sign-in off.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { bodyJson } from "./net.js";
import { writeSafe } from "./write.js";
import { localAddress, throughProxy, inContainer, thisComputer } from "./hosts.js";

const DAY = 86_400_000;
const KEEP = 90 * DAY; // a device stays signed in this long after it was last used
const LIFETIME = 365 * DAY; // and never longer than this after it signed in (security audit L-3), however often it's used
const scrypt = promisify(crypto.scrypt);
// scrypt runs in the thread pool: many sign-in attempts don't hold up everyone else.
const hashOf = async (pw, salt) => (await scrypt(String(pw), salt, 64)).toString("hex");
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// An IPv4 address seen by an IPv6 socket ("::ffff:" and the IPv4 address) is the same as the IPv4 address alone.
const plainIp = (a) => String(a ?? "").replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");

// TRUSTED_PROXIES: addresses and network ranges (address/bits), IPv4 or IPv6, separated by commas → a test for an
// address, or null when the list is empty.
export function proxyList(spec) {
  const list = new net.BlockList();
  let any = false;
  for (const part of String(spec ?? "").split(/[\s,]+/).filter(Boolean)) {
    /** @type {[string, any]} */
    let [ip, bits] = /** @type {any} */ (part.split("/"));
    if (plainIp(ip) !== ip) { ip = plainIp(ip); if (bits !== undefined) bits = Number(bits) - 96; } // ::ffff:a.b.c.d/120
    const type = net.isIPv6(ip) ? "ipv6" : net.isIPv4(ip) ? "ipv4" : null;
    if (!type || (bits !== undefined && !(Number(bits) >= 0))) continue;
    if (bits === undefined) list.addAddress(ip, type); else list.addSubnet(ip, Number(bits), type);
    any = true;
  }
  if (!any) return null;
  return (addr) => {
    const a = plainIp(addr);
    return net.isIPv4(a) ? list.check(a, "ipv4") : net.isIPv6(a) ? list.check(a, "ipv6") : false;
  };
}

// The accounts, in users.json: { users, problem }. Only a file that isn't there means a new server. One that is there but
// can't be read is a problem, never "no accounts yet": whoever came next could make the first account and read the notes.
// Each save leaves a second copy, users.json.bak: a file cut short by a power cut is put back from that. When the new copy
// can't be written the one from before goes, so it doesn't keep an older password. When users.json itself can't be
// written, the copy stays: it may be the only good one.
const saveUsers = (f, users, warn = (m) => console.warn(m)) => {
  const text = JSON.stringify(users, null, 1);
  writeSafe(f, text);
  try { writeSafe(f + ".bak", text); } catch (e) { fs.rmSync(f + ".bak", { recursive: true, force: true }); warn(`Notes: the account is saved, but the spare copy of it (users.json.bak) couldn't be (${e.code ?? e.message}).`); }
};
function readUsers(f, warn = (m) => console.warn(m)) {
  const list = (p) => { const l = JSON.parse(fs.readFileSync(p, "utf8")); if (!Array.isArray(l) || l.some((u) => typeof u?.id !== "string")) throw new Error("not a list of accounts"); return l; };
  let why = "it's damaged or cut short";
  try {
    const users = list(f);
    // (Notes never saves an empty list: beside a copy, which each save leaves, it's damage and not a new server)
    if (users.length || !fs.existsSync(f + ".bak")) return { users, problem: null };
    why = "it holds no account, though there was one";
  } catch (e) {
    // (a link that leads nowhere is there, and can't be read)
    if (e.code === "ENOENT" && !fs.lstatSync(f, { throwIfNoEntry: false })) return { users: [], problem: null };
    if (e.code) return { users: [], problem: e.code === "EACCES" || e.code === "EPERM" ? "this server isn't allowed to read it" : `reading it fails (${e.code})` };
  }
  let users = [];
  try { users = list(f + ".bak"); } catch { /* no copy */ }
  if (!users.length) return { users, problem: why };
  warn(`Notes: the account file ${f} can't be used: ${why}. The copy kept beside it (users.json.bak) is used, and the file as it was is kept as users.json.bad.`);
  try { fs.copyFileSync(f, f + ".bad"); fs.chmodSync(f + ".bad", 0o600); saveUsers(f, users, warn); } catch (e) { warn(`Notes: the account file couldn't be put back yet (${e.code ?? e.message}).`); }
  return { users, problem: null };
}

// For the desktop app's local account (desktop/local-server.js), only while its server isn't running: makes sure
// the person named (or else the first admin with a password) has this password, setting it when it doesn't match.
// Returns that person's name, or null when there is nobody yet (the server's setup makes them). An account file that's
// damaged, with no good copy, is put aside as users.json.bad: the app then makes the account again, and the notes, kept
// beside it, are there as before (only this computer's user gets here, so there's nobody to keep out).
export async function ensurePassword(dir, name, password) {
  const f = path.join(dir, "users.json");
  const { users, problem } = readUsers(f);
  if (problem) { fs.renameSync(f, f + ".bad"); console.warn(`Notes: the local account file couldn't be used (${problem}). It's kept as users.json.bad, and the account is made again.`); }
  const u = users.find((x) => x.hash && sameName(x.name, name)) ?? users.find((x) => x.hash && x.id === "me") ?? users.find((x) => x.hash && x.admin);
  if (!u) return null;
  const a = Buffer.from(await hashOf(password, u.salt), "hex"), b = Buffer.from(u.hash, "hex");
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return u.name;
  u.salt = crypto.randomBytes(16).toString("hex");
  u.hash = await hashOf(password, u.salt);
  saveUsers(f, users);
  return u.name;
}

/** @param {string} dir @param {any} [options] (settings, each with a default) */
export function createAuth(dir, {
  mode = process.env.AUTH ?? "on", header = process.env.AUTH_HEADER, trustedProxies = process.env.TRUSTED_PROXIES,
  log = () => {}, warn = (m) => console.warn(m), say = (m) => console.log(m), ended = () => {},
  setupCode = process.env.NOTES_SETUP_CODE, hostOk = () => true, fromApp = () => true, container = inContainer(),
  bodyTime = 30_000, // (sign-in and setup send a few words: an unfinished request isn't waited for longer)
} = {}) {
  const file = (n) => path.join(dir, n);
  const read = (n, def, parse = JSON.parse) => { try { return parse(fs.readFileSync(file(n), "utf8")); } catch { return def; } };
  // Only the server's own user can read these (passwords' hashes, sessions, keys).
  const write = (n, v) => writeSafe(file(n), JSON.stringify(v, null, 1));
  const off = mode === "off";
  const { users, problem } = off ? { users: [], problem: null } : readUsers(file("users.json"), warn);
  const keepUsers = () => saveUsers(file("users.json"), users, warn);
  if (problem) warn(`Notes: NOBODY CAN SIGN IN. The account file ${file("users.json")} can't be used: ${problem}. The notes are safe and unchanged. ` +
    "To fix it, stop the server, then do one of these and start it again: make the file readable for the user the server runs as (if that is the problem); " +
    "put users.json back from a backup; or move users.json out of the folder (leave the notebook folder as it is) and make the account again, with any password: the notes are then there as before.");
  // (the copy is made, or brought up to date, when another version saved the account last)
  else if (users.length) { try { if (fs.readFileSync(file("users.json"), "utf8") !== read("users.json.bak", "", String)) keepUsers(); } catch { /* a folder that can't be written */ } }
  // Notes is for one person: the account made first (id "me"; from an older data folder, the first admin).
  // Nobody else can sign in, and there is no way to add anyone.
  const owner = () => users.find((x) => x.id === "me") ?? users.find((x) => x.admin) ?? null;
  if (users.length > 1) warn(`Notes is for one person. Only the first account can sign in; the other ${users.length - 1} in users.json are not used.`);
  // Sessions are kept by their token's fingerprint (sha256), never the token itself: a copy of sessions.json
  // can't be used to sign in. Tokens kept by older versions are changed over on start.
  const sha = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
  let sessions = read("sessions.json", null);
  if (!sessions || typeof sessions !== "object" || Array.isArray(sessions)) sessions = {}; // (damaged: everyone signs in again)
  if (Object.keys(sessions).some((k) => !/^[a-f0-9]{64}$/.test(k))) {
    sessions = Object.fromEntries(Object.entries(sessions).map(([k, v]) => [/^[a-f0-9]{64}$/.test(k) ? k : sha(k), v]));
    write("sessions.json", sessions);
  }

  const trusted = proxyList(trustedProxies);
  const fromProxy = (req) => !!trusted && trusted(req.socket?.remoteAddress);
  if (header && !off && !trusted) {
    warn(`Notes: AUTH_HEADER is set but TRUSTED_PROXIES is not, so the ${header} header is ignored and people sign in with a password. ` +
      "Set TRUSTED_PROXIES to your login proxy's address, or its network range (address/bits), to use it.");
    header = null;
  }

  const DUMMY = { salt: "0".repeat(32), hash: "0".repeat(128) };
  const okPassword = async (u, pw) => {
    const a = Buffer.from(await hashOf(pw, (u ?? DUMMY).salt), "hex"), b = Buffer.from((u ?? DUMMY).hash, "hex");
    return !!u && a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const pub = (u) => u && { id: u.id, name: u.name, admin: !!u.admin };
  const ME = { id: "me", name: "Me", admin: true, via: "off" };
  const same = sameName;

  // Too many wrong passwords: from one address (8 a minute), or for one name from anywhere (20 in 15 minutes).
  const tries = new Map();
  const blocked = (k) => { const t = tries.get(k); return !!t && t.n >= t.max && Date.now() - t.at < t.win; };
  const failed = (k, max, win) => { const t = tries.get(k); tries.set(k, t && Date.now() - t.at < win ? { ...t, n: t.n + 1 } : { n: 1, at: Date.now(), max, win }); };

  // Old sessions and old counts are forgotten, so neither grows forever.
  function prune() {
    let gone = 0;
    for (const [t, s] of Object.entries(sessions)) if (Date.now() - s.at > KEEP || Date.now() - (s.made ?? s.at) > LIFETIME) { delete sessions[t]; gone++; }
    // (on a timer: a full disk must not stop the server)
    if (gone) try { write("sessions.json", sessions); } catch (e) { warn(`Notes: sessions.json couldn't be saved (${e.code ?? e.message}).`); }
    for (const [k, t] of tries) if (Date.now() - t.at >= t.win) tries.delete(k);
  }
  prune();
  setInterval(prune, 3_600_000).unref?.();

  // The device a sign-in came from, as its browser describes itself (kept with the session).
  const deviceOf = (req) => String(req.headers?.["user-agent"] ?? "").slice(0, 160) || null;
  // The device's own id (the page keeps one, src/core/server.js deviceId, and sends it with every request): which
  // device each sign-in is, so Settings > Devices can list them and sign one out.
  const devOf = (req) => { const d = String(req.headers?.["x-notes-device"] ?? ""); return /^[A-Za-z0-9-]{8,64}$/.test(d) ? d : null; };
  function newSession(u, req) {
    const token = crypto.randomBytes(32).toString("base64url");
    sessions[sha(token)] = { user: u.id, at: Date.now(), made: Date.now(), device: String(req.headers["user-agent"] ?? "").slice(0, 160), dev: devOf(req) };
    write("sessions.json", sessions);
    return token;
  }
  // The token goes in the Authorization header. Only the live connection and wallpaper pictures can't send
  // headers (EventSource, <img>), so only they may carry it in the address, where it can end up in logs.
  const IN_ADDRESS = ["/api/events", "/api/wallpaper"];
  // (Apps from before 0.1.25 still send it there; this version's own page sends neither: it opens the live connection
  // with a ticket (below) and fetches wallpapers with the header.)
  const tokenOf = (req, url) => req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
    ?? ((req.method ?? "GET") === "GET" && IN_ADDRESS.includes(url.pathname) ? url.searchParams.get("token") : null);
  // A ticket for the live connection (security audit L-2): asked for with the key in the header, good once, for a
  // minute, so what a log keeps of the address is worth nothing.
  const tickets = new Map();
  function newTicket(session) {
    for (const [k, v] of tickets) if (v.until < Date.now()) tickets.delete(k);
    if (tickets.size > 1000) tickets.delete(tickets.keys().next().value);
    const t = crypto.randomBytes(24).toString("base64url");
    tickets.set(t, { session, until: Date.now() + 60_000 });
    return t;
  }
  function byTicket(req, url) {
    if ((req.method ?? "GET") !== "GET" || url.pathname !== "/api/events") return null;
    const t = url.searchParams.get("ticket"), v = t && tickets.get(t);
    if (!v) return null;
    tickets.delete(t);
    return v.until >= Date.now() ? v.session : null;
  }

  // The person named by the login service's header: only accounts it made (never a password account).
  const clashed = new Set(); // said once, not on every request
  function proxyUser(name) {
    name = String(name).trim().slice(0, 40);
    if (!name) return null;
    let u = owner();
    if (u && !same(u.name, name)) { if (!clashed.has("other:" + name)) clashed.add("other:" + name) && warn("Notes: the login service names someone other than the owner of these notes; only the owner can use it."); return null; }
    if (u && !u.proxy) { if (!clashed.has(u.id)) clashed.add(u.id) && warn(`Notes: the login service says "${name}", but that is a password account here, so it isn't used.`); return null; }
    if (!u) {
      u = { id: "me", name, admin: true, proxy: true };
      users.push(u); keepUsers();
      code = null;
      log({ user: u.name, what: "Signed in for the first time through the login service" });
    }
    return u;
  }

  // The login service signs people in itself, so Notes only sees their requests: each person from each address
  // is logged as signed in once every 12 hours (at most 500 remembered).
  const seen = new Map();
  function seenThroughProxy(u, req) {
    const ip = ipOf(req), key = u.id + " " + ip;
    if (Date.now() - (seen.get(key) ?? 0) < 12 * 3600_000) return;
    seen.delete(key); seen.set(key, Date.now());
    if (seen.size > 500) seen.delete(seen.keys().next().value);
    log({ kind: "signin", user: u.name, what: "Signed in through the login service", ip, device: deviceOf(req) });
  }

  // The person making this request, or null. `via` says how they were recognised: "header" (the login
  // service), "password" (this device signed in) or "off" (sign-in is off).
  function who(req, url) {
    if (off) return ME;
    if (problem) return null;
    // (the login service may know the person by their network or device alone, and then adds their name to what any
    // website open in their browser asks for too: the name counts only for Notes' own pages and apps)
    if (header && fromProxy(req) && fromApp(req)) {
      const name = req.headers[header.toLowerCase()];
      const u = name && proxyUser(name);
      if (u) { seenThroughProxy(u, req); return { ...pub(u), via: "header" }; }
    }
    const t = tokenOf(req, url), h = t ? sha(t) : byTicket(req, url);
    const s = h && sessions[h];
    if (!s || Date.now() - s.at > KEEP || Date.now() - (s.made ?? s.at) > LIFETIME) return null;
    const u = owner();
    if (!u || u.id !== s.user) return null;
    // (a sign-in from before devices had ids learns its device's id the first time that device asks for something)
    const d = devOf(req);
    if (Date.now() - s.at > DAY || (d && s.dev !== d)) { s.at = Date.now(); if (d) s.dev = d; write("sessions.json", sessions); }
    return { ...pub(u), via: "password", session: h };
  }

  const body = (req) => bodyJson(req, 20_000, bodyTime);
  // The visitor's address. X-Forwarded-For is only believed when a trusted proxy sent it (anyone can write one);
  // read from the right, the first address that isn't one of our proxies is the visitor.
  function ipOf(req) {
    const sock = plainIp(req.socket?.remoteAddress);
    if (!fromProxy(req) || !req.headers["x-forwarded-for"]) return sock;
    const chain = String(req.headers["x-forwarded-for"]).split(",").map((s) => plainIp(s.trim())).filter(Boolean);
    for (let i = chain.length - 1; i >= 0; i--) if (!trusted(chain[i])) return chain[i];
    return chain[0] ?? sock;
  }
  const goodName = (n) => typeof n === "string" && n.trim().length >= 1 && n.trim().length <= 40;
  const goodPw = (p) => typeof p === "string" && p.length >= 8;
  let settingUp = false;

  // On a brand-new server the first person to open Notes makes the account and becomes its owner. From the owner's own
  // network (this computer, home or work, a private VPN) that needs nothing more. From anywhere else (the internet, or
  // through a proxy, where the visitor could be anyone) it needs the setup code the server prints in its log, so a
  // stranger who finds a new server first can't make it theirs (security audit M-1). NOTES_SETUP_CODE sets the code.
  try { fs.rmSync(file("setup-code.txt"), { force: true }); } catch {} // left by older versions
  const norm = (c) => Buffer.from(String(c ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // none that look alike (0 and O, 1 and I)
  const newCode = () => Array.from({ length: 12 }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join("").replace(/(.{4})(?=.)/g, "$1-");
  const isNew = !off && !problem && !users.length;
  let code = isNew ? String(setupCode ?? "").trim() || newCode() : null;
  if (isNew) say(container
    ? `Notes: no account yet. In a container Notes can't tell who is on your own network, so making the first account asks for this setup code, from any computer: ${code}`
    : `Notes: no account yet. Open Notes from your own network to make yours. From anywhere else it asks for this setup code: ${code}`);
  const codeOk = (c) => { const a = norm(c), b = norm(code); return !!code && a.length === b.length && crypto.timingSafeEqual(a, b); };
  // (in a container: only the container itself, see hosts.js inContainer)
  const own = container ? thisComputer : localAddress;
  // (nor does another website open in a browser at home count as the owner: it's asked for the code, which it can't know)
  const fromOwnNetwork = (req) => hostOk(req) && fromApp(req) && (fromProxy(req) ? own(ipOf(req)) : own(req.socket?.remoteAddress) && !throughProxy(req));
  const needsCode = (req) => !fromOwnNetwork(req);

  // Attempts in progress, per address and per name: a flood sent all at once is turned away, not raced past the count.
  const busy = new Map();
  const take = (keys) => { if (keys.some((k) => (busy.get(k) ?? 0) >= 2)) return false; for (const k of keys) busy.set(k, (busy.get(k) ?? 0) + 1); return true; };
  const give = (keys) => { for (const k of keys) { const n = (busy.get(k) ?? 1) - 1; if (n > 0) busy.set(k, n); else busy.delete(k); } };
  // An attempt is counted before the password is checked; a right one gives back only its own count.
  const unfail = (k) => { const t = tries.get(k); if (t && t.n > 1) t.n--; else tries.delete(k); };
  // What a wrong sign-in logs as the name: an account's own name, or what was typed, shortened. Nothing when it
  // looks like a password typed into the wrong box (spaces, or long).
  const shownName = (typed) => {
    const t = String(typed ?? "").trim();
    const u = users.find((x) => same(x.name, t));
    if (u) return u.name;
    return /\s/.test(t) || t.length > 40 ? "(not shown)" : t.slice(0, 20);
  };

  const routes = {
    // What the sign-in screen needs to know. Open to everyone.
    "GET /api/auth/status": (req, res, url, send) => {
      const user = who(req, url);
      const setup = !off && !users.length;
      send(res, 200, { mode: off ? "off" : "on", setup, ...(setup && needsCode(req) ? { code: true } : {}), user: user && { ...pub(user), via: user.via }, via: user?.via ?? null });
    },
    // The very first account (only while there is none). Two people trying at once: only the first one wins.
    "POST /api/auth/setup": async (req, res, url, send) => {
      if (off || users.length) return send(res, 409, { error: "already-set-up" });
      const ip = ipOf(req);
      if (blocked("ip:" + ip)) return send(res, 429, { error: "wait" });
      const b = await body(req); // (all of it first: a request that never ends holds nobody else up)
      if (users.length || settingUp) return send(res, 409, { error: "already-set-up" });
      // (looked at again: others may have used up the tries while this one was arriving; nothing is waited for from here to the count)
      if (blocked("ip:" + ip)) return send(res, 429, { error: "wait" });
      settingUp = true;
      try {
        if (needsCode(req) && !codeOk(b.code)) {
          // (only a wrong code counts as a try, not a missing one)
          if (b.code) { failed("ip:" + ip, 8, 60_000); log({ user: shownName(b.name), what: "Wrong setup code", ip, device: deviceOf(req), level: "warn" }); }
          return send(res, 403, { error: "setup-code" });
        }
        if (!goodName(b.name) || !goodPw(b.password)) return send(res, 400, { error: "weak" });
        const salt = crypto.randomBytes(16).toString("hex");
        const u = { id: "me", name: b.name.trim(), salt, hash: await hashOf(b.password, salt), admin: true };
        if (users.length) return send(res, 409, { error: "already-set-up" }); // a login-service account came first
        users.push(u);
        try { keepUsers(); } catch (e) { users.pop(); throw e; } // (not saved, not made: it can be tried again)
        code = null;
        log({ user: u.name, what: "Created the first account" });
        send(res, 200, { token: newSession(u, req), user: pub(u) });
      } finally { settingUp = false; }
    },
    "POST /api/auth/login": async (req, res, url, send) => {
      const ip = ipOf(req);
      if (blocked("ip:" + ip)) return send(res, 429, { error: "wait" });
      const b = await body(req);
      const name = String(b.name ?? "").trim().toLowerCase().slice(0, 40);
      const keys = ["ip:" + ip, "name:" + name];
      if (keys.some(blocked) || !take(keys)) return send(res, 429, { error: "wait" });
      try {
        failed(keys[0], 8, 60_000);
        failed(keys[1], 20, 15 * 60_000);
        const o = owner(), u = o?.hash && same(o.name, name) ? o : null;
        if (!(await okPassword(u, b.password ?? ""))) { // unknown names take as long as known ones
          log({ user: shownName(b.name), what: "Wrong name or password", ip, device: deviceOf(req), level: "warn" });
          return send(res, 401, { error: "wrong" });
        }
        // the address's earlier wrong tries still count: one good account doesn't reset them for everyone there
        unfail(keys[0]); tries.delete(keys[1]);
        log({ user: u.name, what: "Signed in", ip, device: deviceOf(req) });
        send(res, 200, { token: newSession(u, req), user: pub(u) });
      } finally { give(keys); }
    },
    "POST /api/auth/logout": async (req, res, url, send) => {
      const b = await body(req);
      const me = who(req, url);
      if (b.everywhere && me) { for (const [t, s] of Object.entries(sessions)) if (s.user === me.id) delete sessions[t]; }
      else { const t = tokenOf(req, url); if (t) delete sessions[sha(t)]; }
      write("sessions.json", sessions);
      ended();
      if (me) log({ user: me.name, what: b.everywhere ? "Signed out on every device" : "Signed out" });
      send(res, 200, { ok: true });
    },
    // A new password signs out every other device (someone who knew the old one may be signed in there).
    "POST /api/auth/password": async (req, res, url, send) => {
      const b = await body(req); // (first: whether they're still signed in, and may try, is looked at once it has all arrived)
      const me = users.find((x) => x.id === who(req, url)?.id);
      if (!me?.hash) return send(res, 401, { error: "wrong" });
      const key = "name:" + me.name.toLowerCase();
      if (blocked(key) || !take([key])) return send(res, 429, { error: "wait" });
      try {
        failed(key, 20, 15 * 60_000);
        if (!(await okPassword(me, b.old ?? ""))) return send(res, 401, { error: "wrong" });
        unfail(key);
        if (!goodPw(b.password)) return send(res, 400, { error: "weak" });
        const salt = crypto.randomBytes(16).toString("hex");
        me.hash = await hashOf(b.password, salt); me.salt = salt;
        keepUsers();
        const mine = sha(tokenOf(req, url));
        for (const [t, s] of Object.entries(sessions)) if (s.user === me.id && t !== mine) delete sessions[t];
        write("sessions.json", sessions);
        ended();
        log({ user: me.name, what: "Changed their password" });
        send(res, 200, { ok: true });
      } finally { give([key]); }
    },
  };
  routes["POST /api/events/ticket"] = (req, res, url, send) => {
    const me = /** @type {any} */ (who(req, url));
    if (!me) return send(res, 401, { error: "sign-in" });
    send(res, 200, { ticket: me.session ? newTicket(me.session) : null });
  };
  return {
    routes, who, off, ipOf, devOf,
    // The account file is there but can't be used: nobody gets in, and nobody makes a new account (index.js answers so).
    broken: !!problem,
    // Is this sign-in still good? (the live connections of a sign-out are closed: index.js)
    alive: (h) => { const x = sessions[h]; return !!x && Date.now() - x.at <= KEEP && Date.now() - (x.made ?? x.at) <= LIFETIME; },
    // A person's sign-ins, for Settings > Devices: { key (the token's fingerprint, never the token), made, at, ua, dev }.
    sessionsOf: (uid) => Object.entries(sessions).filter(([, s]) => s.user === uid).map(([key, s]) => ({ key, made: s.made, at: s.at, ua: s.device, dev: s.dev ?? null })),
    // Sign out the sign-ins a test picks (a device's, or one by its key): they stop working at once.
    endSessions(uid, pick) {
      let n = 0;
      for (const [key, s] of Object.entries(sessions)) if (s.user === uid && pick({ key, dev: s.dev ?? null })) { delete sessions[key]; n++; }
      if (n) { write("sessions.json", sessions); ended(); log({ what: `Signed out ${n === 1 ? "a device" : n + " sign-ins"} from Settings` }); }
      return n;
    },
    list: () => (off ? [pub(ME)] : owner() ? [pub(owner())] : []),
  };
}
