// Starts the real server (server/index.js) in a child process on a free port, for tests that go through HTTP as a
// browser or another computer would: any method, path, headers and body.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

const root = path.resolve(import.meta.dirname, "..");

export async function startServer(t, env = {}, { data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-srv-")), web } = {}) {
  // A port taken at random may be in use, by another server or by either end of any connection: then another one is
  // tried. Nothing is asked before this server says it listens, so another server on the port is never taken for it.
  let port, srv, out, closed;
  for (let tries = 1; ; tries++) {
    port = 20000 + Math.floor(Math.random() * 30000);
    out = ""; closed = false;
    srv = spawn(process.execPath, [path.join(root, "server", "index.js")], {
      env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), LISTEN_HOST: "127.0.0.1", ...(web ? { WEB_DIR: web } : {}), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    srv.stdout.on("data", (c) => (out += c)); srv.stderr.on("data", (c) => (out += c));
    srv.on("close", () => (closed = true)); // (everything it said has arrived)
    const child = srv; t.after(() => child.kill());
    for (let i = 0; i < 600 && !closed && !/^Notes on /m.test(out); i++) await new Promise((r) => setTimeout(r, 100));
    if (/^Notes on /m.test(out)) break;
    if (!out.includes("EADDRINUSE") || tries === 5) throw new Error((closed ? "server stopped: " : "server didn't start: ") + out);
  }
  const ask = (method, p, { headers = {}, body, raw = false } = {}) => new Promise((ok, no) => {
    const data = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const h = { host: `127.0.0.1:${port}`, ...(data ? { "content-type": "application/json", "content-length": data.length } : {}), ...headers };
    const r = http.request({ host: "127.0.0.1", port, path: p, method, headers: h }, (res) => {
      const b = []; res.on("data", (c) => b.push(c));
      res.on("end", () => { const buf = Buffer.concat(b); let json = null; try { json = JSON.parse(buf.toString()); } catch {} ok({ status: res.statusCode, headers: res.headers, body: raw ? buf : buf.toString(), json }); });
    });
    r.on("error", no); if (data) r.write(data); r.end();
  });
  return { port, data, ask, log: () => out, proc: srv };
}

// (R: no network address is written out in the repo but loopback and the documentation ranges; a home-network
// address a check needs is put together from its parts)
export const ip = (...parts) => parts.join(".");
export const uuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
