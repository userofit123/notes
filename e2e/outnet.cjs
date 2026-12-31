// For e2e/no-outside.cjs: notes every outside connection the server makes (its host) in the file OUTNET_LOG.
//   NODE_OPTIONS="--require ./e2e/outnet.cjs" OUTNET_LOG=/tmp/out.log node server/index.js
const fs = require("fs"); const log = (h) => { try { fs.appendFileSync(process.env.OUTNET_LOG, h + "\n"); } catch {} };
for (const m of ["http", "https"]) { const mod = require(m); for (const fn of ["request", "get"]) { const o = mod[fn]; mod[fn] = function (a, ...r) { try { const u = typeof a === "string" || a instanceof URL ? new URL(a) : a; log(`${m}:${u.hostname ?? u.host}`); } catch {} return o.call(this, a, ...r); }; } }
const net = require("net"); const oc = net.connect; net.connect = net.createConnection = function (...a) { try { const o = typeof a[0] === "object" ? a[0] : { host: a[1] }; if (o.host && !/^(127\.|localhost|::1)/.test(o.host)) log(`net:${o.host}`); } catch {} return oc.apply(this, a); };
const of = globalThis.fetch; if (of) globalThis.fetch = (u, ...r) => { try { log(`fetch:${new URL(typeof u === "string" ? u : u.url).hostname}`); } catch {} return of(u, ...r); };
