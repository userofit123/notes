// (review of hard1) A note changed on two devices while one was offline and was closed and opened again before it got
// the server back, in a real browser: one conflict copy, as 0.1.22 makes, and then nothing more (hard1 at 918d360 made
// dozens, about eight more every round). Also with a second tab of Notes open on that device the whole time. Each case
// on a server of its own. Device C runs slowed down (a busy phone): with two tabs, both sent the edit in 0.1.25. Fails (exit 1) on a failed check or page error. The reviewer's script, as a check.
//   node e2e/conflict-restart.cjs          (the app built in dist/; NOTES_ROOT=<folder> for another copy)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = process.env.NOTES_ROOT ?? path.resolve(__dirname, "..");
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 400); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = "6f2c1a3e-1b2c-4d5e-8f90-123456789abc";

async function server() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "notes-conflict-"));
  const port = 21000 + Math.floor(Math.random() * 9000), URL = `http://localhost:${port}/`;
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { env: { ...process.env, AUTH: "off", DATA_DIR: data, PORT: String(port), WEB_DIR: path.join(ROOT, "dist") }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(URL)).ok) break; } catch {} await sleep(100); }
  await fetch(URL + "api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id, title: "Shared note", body: "<p>start</p>", type: "rich", folder: null }, base: 0 }) });
  return { URL, stop: () => srv.kill() };
}
async function onServer(URL) {
  const all = await (await fetch(URL + "api/notebook")).json();
  const read = await (await fetch(URL + "api/notebook/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: all.notes.map((n) => n.id) }) })).json();
  return read.notes;
}

async function run(name, twoTabs) {
  const { URL, stop } = await server();
  const b = await chromium.launch();
  try {
    // (device C is a slow phone: its pages run 4 times slower, as when the computer is busy, which is when two open
    // tabs both sent the edit: two conflict copies in 0.1.25)
    const open = async (ctx) => { const p = await ctx.newPage(); if (ctx === C) await (await ctx.newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: 4 }); p.on("pageerror", (e) => errs.push(`${name}: ${e.message}`)); await p.goto(URL); await p.waitForSelector(".nb.desk"); await sleep(1500); return p; };
    const edit = async (p, text) => { await p.locator(".n-items .n-item", { hasText: "Shared note" }).first().click(); await sleep(800); await p.locator(".n-read:not(.nb-side) .nb-doc .ProseMirror p:visible").last().click(); await p.keyboard.press("End"); await p.keyboard.type(text); await sleep(2500); };
    const C = await b.newContext({ viewport: { width: 1280, height: 800 } });
    let pc = await open(C);
    const other = twoTabs ? await open(C) : null; // (a second tab of Notes on device C, open the whole time)
    await C.route("**/api/**", (r) => r.abort()); // C can't reach the server from now on
    const B = await b.newContext({ viewport: { width: 1280, height: 800 } }); const pb = await open(B);
    await edit(pb, " edited on B"); await sleep(1500); // B's edit reaches the server first
    await sleep(1500); await edit(pc, " edited on C"); // C edits later, unsent
    await pc.close(); pc = await open(C); // C opened again, still cut off
    await sleep(1500); await C.unroute("**/api/**"); // back online
    for (const p of [pc, other].filter(Boolean)) await p.evaluate(() => dispatchEvent(new Event("online")));
    await sleep(15000);
    const first = (await onServer(URL)).filter((n) => /conflict copy|another device/.test(n.title));
    await sleep(10000);
    // and again, as it's opened another time
    await pc.close(); pc = await open(C); await sleep(6000);
    const notes = await onServer(URL), copies = notes.filter((n) => /conflict copy|another device/.test(n.title));
    check(`${name}: one conflict copy`, first.length === 1 && copies.length === 1, { first: first.length, later: copies.length });
    const shared = notes.find((n) => n.id === id);
    check(`${name}: both edits kept (B's in the note, C's in its copy)`, /edited on B/.test(shared?.body ?? "") && copies.some((n) => /edited on C/.test(n.body)), { note: shared?.body, copy: copies[0]?.body });
  } finally { await b.close(); stop(); }
}

(async () => {
  await run("opened again offline", false);
  await run("opened again offline, with a second tab open", true);
  check("no page errors", !errs.length, errs);
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
