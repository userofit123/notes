// (review of hard1, security audit M-1) Notes in a real container with its port published, as Docker runs it: every
// visitor from outside reaches it from the container's gateway, a private address, so the address can't show who is on
// the owner's own network. Making the first account must still ask for the setup code from the log. Fails (exit 1) on
// a failed check. Needs Docker. In the image also: its health check, and that it stops when asked (needs openssl).
//   node e2e/container.cjs                         (the Node image Notes is built on, with this folder: build dist/ first)
//   NOTES_TEST_IMAGE=notes-test node e2e/container.cjs   (an image built from the Dockerfile: docker build -t notes-test .)
const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const LIMITS = ["--cpus", "1.5", "--memory", "2g", "--security-opt", "label=disable"]; // (the last: a folder of this computer can be read in it where SELinux is on)
const results = {};
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 300); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...a) => execFileSync("docker", a, { encoding: "utf8" }).trim();
const logs = (id) => { const r = spawnSync("docker", ["logs", id], { encoding: "utf8" }); return r.stdout + r.stderr; };
const BASE = /^FROM (\S+)/m.exec(fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8"))[1];

// The Dockerfile's own health check, and a stop, with plain http and with a certificate of its own
const HEALTH = /HEALTHCHECK[\s\S]*?CMD node -e "([^\n]*)"\n/.exec(fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8"))[1];
async function healthAndStop(name, args) {
  const certs = fs.mkdtempSync(path.join(os.tmpdir(), "notes-certs-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=notes.example", "-keyout", path.join(certs, "key.pem"), "-out", path.join(certs, "cert.pem")], { stdio: "ignore" });
  fs.chmodSync(certs, 0o755); fs.chmodSync(path.join(certs, "key.pem"), 0o644); // (the container's own user reads them)
  try {
    for (const [how, tls] of [["plain http", []], ["its own certificate", ["-v", `${certs}:/certs:ro`, "-e", "TLS_CERT=/certs/cert.pem", "-e", "TLS_KEY=/certs/key.pem"]]]) {
      const id = docker("run", "-d", ...LIMITS, ...tls, ...args);
      try {
        for (let i = 0; i < 100 && !/Notes on http/.test(logs(id)); i++) await sleep(200);
        const h = spawnSync("docker", ["exec", id, "node", "-e", HEALTH], { encoding: "utf8" });
        check(`${name}, ${how}: healthy`, h.status === 0, h.stderr || h.status);
        const t = Date.now(); docker("stop", id);
        const code = docker("inspect", id, "--format", "{{.State.ExitCode}}");
        check(`${name}, ${how}: stops by itself, at once`, code === "0" && Date.now() - t < 6000, { code, ms: Date.now() - t });
      } finally { try { docker("rm", "-f", id); } catch {} }
    }
  } finally { fs.rmSync(certs, { recursive: true, force: true }); }
}

async function run(name, args) {
  const port = 21000 + Math.floor(Math.random() * 9000);
  const id = docker("run", "-d", ...LIMITS, "-p", `127.0.0.1:${port}:8080`, ...args);
  try {
    const url = `http://127.0.0.1:${port}/`;
    let status = null;
    for (let i = 0; i < 100 && !status; i++) { try { status = await (await fetch(url + "api/auth/status")).json(); } catch { await sleep(200); } }
    check(`${name}: a new server asks for the setup code`, status?.setup === true && status?.code === true, status);
    const ask = (body) => fetch(url + "api/auth/setup", { method: "POST", headers: { "content-type": "application/json", origin: url.slice(0, -1) }, body: JSON.stringify(body) });
    const no = await ask({ name: "Owner", password: "a long secret" });
    check(`${name}: without the code, no account is made`, no.status === 403 && (await no.json()).error === "setup-code", no.status);
    const code = /setup code[^:]*: ([A-Z0-9-]{14})/.exec(logs(id))?.[1];
    check(`${name}: the log has the code, and says why it's asked`, !!code && /In a container/.test(logs(id)), logs(id).slice(-300));
    const yes = await ask({ name: "Owner", password: "a long secret", code });
    check(`${name}: with it, the account is made`, yes.status === 200, yes.status);
  } finally { try { docker("rm", "-f", id); } catch {} }
}

(async () => {
  if (process.env.NOTES_TEST_IMAGE) { await run("the Notes image", [process.env.NOTES_TEST_IMAGE]); await healthAndStop("the Notes image", [process.env.NOTES_TEST_IMAGE]); }
  else {
    if (!fs.existsSync(path.join(ROOT, "dist", "index.html"))) throw new Error("build the app first (npm run build)");
    const env = ["-e", "PORT=8080", "-e", "DATA_DIR=/data", "-e", "NODE_ENV=production", "-e", "AUTH=on"];
    // as the image runs it (its ENV says it's a container), and without that (Docker's own /.dockerenv tells)
    await run("as the image", ["-v", `${ROOT}:/app:ro`, "-w", "/app", ...env, "-e", "NOTES_IN_CONTAINER=1", BASE, "node", "server/index.js"]);
    await run("told only by Docker", ["-v", `${ROOT}:/app:ro`, "-w", "/app", ...env, BASE, "node", "server/index.js"]);
  }
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
