import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

// The server ships on its own: the Docker image and the desktop app's local server carry only server/ (and
// package.json), not src/. 0.1.9 and 0.1.10 broke that (server/notebook.js took a file from src/), so both stopped
// at start. Here the server is copied the way they carry it and must start and answer.
const get = (port, p) => new Promise((ok, no) => http.get({ host: "127.0.0.1", port, path: p, headers: { origin: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}` } }, (r) => { r.resume(); r.on("end", () => ok(r.statusCode)); }).on("error", no));

test("the server needs nothing outside server/ (as Docker and the desktop app carry it)", async (t) => {
  const root = path.resolve(import.meta.dirname, "..");
  for (const f of fs.readdirSync(path.join(root, "server"), { recursive: true }).filter((x) => /\.m?js$/.test(x))) {
    const src = fs.readFileSync(path.join(root, "server", f), "utf8");
    for (const [, spec] of src.matchAll(/(?:from|import\()\s*["']([^"']+)["']/g))
      if (spec.startsWith(".")) assert.ok(path.resolve(path.dirname(path.join(root, "server", f)), spec).startsWith(path.join(root, "server") + path.sep), `server/${f} takes ${spec} from outside server/`);
  }
  const app = fs.mkdtempSync(path.join(os.tmpdir(), "notes-alone-")), data = path.join(app, "data");
  fs.cpSync(path.join(root, "server"), path.join(app, "server"), { recursive: true });
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ type: "module", private: true }));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const srv = spawn(process.execPath, ["server/index.js"], { cwd: app, env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), LISTEN_HOST: "127.0.0.1" }, stdio: ["ignore", "ignore", "pipe"] });
  let err = ""; srv.stderr.on("data", (c) => (err += c));
  t.after(() => { srv.kill(); fs.rmSync(app, { recursive: true, force: true }); });
  let status = 0;
  for (let i = 0; i < 50 && !status; i++) { try { status = await get(port, "/api/notebook"); } catch { if (srv.exitCode !== null) break; await new Promise((r) => setTimeout(r, 100)); } }
  assert.equal(status, 200, "the server didn't answer: " + err.slice(-400));
});
