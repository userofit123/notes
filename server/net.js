// Talking over the network safely, in one place for every part of the server:
// - body(): what someone sends us, read with a size limit (an endless request can't fill the memory);
// - safeFetch(): asking another address (the newest release on GitHub), a public one only. The address is
//   checked before asking and again at the moment of connecting (so a name that turns into another address at the
//   last moment is caught too), and redirects are followed by hand so each new address is checked as well.
import net from "node:net";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";

// ---- What people send us ----
// The request's body as text, at most `limit` bytes. Bigger: fails with status 413 (the server answers "too big").
// time: how long all of it may take to arrive, in ms (for small ones), else status 408.
export function body(req, limit = 200_000, time = 0) {
  return new Promise((resolve, reject) => {
    const timer = time ? setTimeout(() => { over = true; reject(Object.assign(new Error("too slow"), { status: 408 })); }, time) : undefined;
    const parts = [];
    let n = 0, over = false;
    req.on("data", (d) => {
      if (over) return;
      n += d.length;
      if (n > limit) { over = true; parts.length = 0; return reject(Object.assign(new Error("too big"), { status: 413 })); }
      parts.push(typeof d === "string" ? Buffer.from(d) : d);
    });
    req.on("end", () => { clearTimeout(timer); if (!over) resolve(Buffer.concat(parts).toString("utf8")); });
    req.on("error", (e) => { clearTimeout(timer); if (!over) reject(e); });
  });
}
// The same, as JSON: {} when it isn't JSON (each route checks what it needs).
export async function bodyJson(req, limit, time) {
  try { return JSON.parse((await body(req, limit, time)) || "{}") ?? {}; } catch (e) { if (e.status) throw e; return {}; }
}

// ---- Asking other places ----
// An IPv6 address as its eight numbers, however it was written ("::1", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1"); null if it isn't one.
function groups(ip) {
  ip = ip.replace(/%.*$/, ""); // the network card, as in fe80::1%eth0
  if (!net.isIPv6(ip)) return null;
  const [a, b] = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split("::").map((x) => (x ? x.split(":") : []));
  return (b ? [...a, ...Array(8 - a.length - b.length).fill("0"), ...b] : a).map((x) => parseInt(x, 16));
}
// The IPv4 address inside an IPv6 one, or null: mapped (::ffff:a.b.c.d, ::ffff:0:a.b.c.d), the old "compatible" form
// (::a.b.c.d, so :: and ::1 too), NAT64 (64:ff9b::a.b.c.d) and 6to4 (2002:ab:cd::).
function inner4(g) {
  const v4 = (x, y) => [x >> 8, x & 255, y >> 8, y & 255].join(".");
  const zero = (from, to) => g.slice(from, to).every((x) => !x);
  if (g[0] === 0x2002) return v4(g[1], g[2]);
  if ((zero(0, 5) && (!g[5] || g[5] === 0xffff)) || (zero(0, 4) && g[4] === 0xffff && !g[5]) || (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6))) return v4(g[6], g[7]);
  return null;
}
// Addresses on this computer or the home network (and other non-public ones).
function privateIp(ip) {
  ip = String(ip).replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
  }
  const g = groups(ip);
  if (!g) return false;
  const in4 = inner4(g);
  if (in4) return privateIp(in4);
  // fc00::/7 home networks, fe80::/10 and fec0::/10 this network, ff00::/8 multicast, 64:ff9b:1::/48 a network's own NAT64
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xff80) === 0xfe80 || (g[0] & 0xff00) === 0xff00 || (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1);
}

// Only public addresses are asked: never this computer, the home network, or the cloud "metadata" addresses (they
// hand out the machine's keys).
const LIMIT = 3_000_000; // bytes, after unpacking
const TIME = 12_000; // ms for the whole ask, redirects included
const HOPS = 3;
const notPublic = () => Object.assign(new Error("that address is on a private network"), { blocked: true });
const bare = (h) => h.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
const check = (u) => {
  if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error("That address isn't allowed."), { blocked: true });
  const host = bare(u.hostname);
  if (net.isIP(host) ? privateIp(host) : host === "localhost" || host.endsWith(".localhost")) throw notPublic();
};
// For http.request: resolve, then refuse if any answer is off limits; the connection goes to the address checked.
/** @type {(host: string, opts: any, cb: Function) => void} */
const safeLookup = (host, opts, cb) => {
  dns.lookup(host, { ...opts, all: true }, (err, /** @type {any} */ addrs) => {
    if (err) return cb(err);
    if (!addrs?.length) return cb(new Error("no address"));
    if (addrs.some((a) => privateIp(a.address))) return cb(notPublic());
    if (opts?.all) cb(null, addrs);
    else cb(null, addrs[0].address, addrs[0].family);
  });
};

// One request: { status, url, headers, body (a Buffer) }; a redirect comes back as it is (with headers.location).
function once(u, headers, max, deadline) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === "https:" ? https : http;
    let done = false;
    const fail = (e) => { if (!done) { done = true; clearTimeout(timer); req.destroy(); reject(e); } };
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => fail(new Error("didn't answer in time")), Math.max(1, deadline - Date.now()));
    const req = lib.request(u, { headers: { "user-agent": "Notes", "accept-encoding": "gzip, deflate, br", ...headers }, lookup: safeLookup }, (res) => {
      const status = res.statusCode;
      const out = { status, url: u.href, headers: res.headers };
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume(); req.destroy();
        return finish({ ...out, body: Buffer.alloc(0) });
      }
      if (Number(res.headers["content-length"]) > max) return fail(new Error("it's too big"));
      const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
      const unpack = enc === "gzip" || enc === "x-gzip" ? zlib.createGunzip() : enc === "deflate" ? zlib.createInflate() : enc === "br" ? zlib.createBrotliDecompress() : null;
      const stream = unpack ? res.pipe(unpack) : res;
      const parts = [];
      let size = 0;
      // Counted as it arrives (and after unpacking), so a huge or endless answer is cut off early.
      stream.on("data", (d) => {
        if (done) return;
        if (size + d.length > max) return fail(new Error("it's too big"));
        size += d.length; parts.push(d);
      });
      stream.on("error", fail);
      res.on("error", fail);
      stream.on("end", () => finish({ ...out, body: Buffer.concat(parts) }));
    });
    req.on("error", fail);
    req.end();
  });
}

// GET an address. Options: headers (always sent), keys (sent only to the address's own origin, not on to wherever it
// redirects), max bytes (refused when bigger), hops (redirects followed; 0: the redirect itself is the answer), time (ms).
/** @param {string|URL} url @param {any} [options] */
export async function safeFetch(url, { headers = {}, keys = {}, max = LIMIT, hops = HOPS, time = TIME } = {}) {
  const deadline = Date.now() + time;
  let u = new URL(url);
  const origin = u.origin;
  for (let hop = 0; ; hop++) {
    check(u);
    const r = await once(u, { ...headers, ...(u.origin === origin ? keys : {}) }, max, deadline);
    if (r.status >= 300 && r.status < 400 && r.headers.location && hops > 0) {
      if (hop >= hops) throw new Error("too many redirects");
      u = new URL(r.headers.location, u);
      continue;
    }
    return r;
  }
}
