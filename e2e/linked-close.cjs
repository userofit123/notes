// Words typed in a linked file are never lost when Notes closes right after (stores/notebook.js keepTypedHere,
// core/linked.js): the tab is closed, the browser is stopped dead (as a phone stops an app in the background, or a
// computer that is switched off), and the server is away. Each time Notes is opened again, and the file has the words.
//   NOTES_URL=http://localhost:8099/ LINK_DIR=<the folder> LINK_ROOT=Docs node e2e/linked-close.cjs
//   (a fresh server with AUTH=off and NOTES_FILES="Docs=<the folder>:rw"). BROWSER=firefox for Firefox.
const pw = require("playwright");
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
const URL = process.env.NOTES_URL ?? "http://localhost:8099/", DIR = process.env.LINK_DIR, ROOT = process.env.LINK_ROOT ?? "Docs";
const kind = process.env.BROWSER ?? "chromium", profile = fs.mkdtempSync(path.join(os.tmpdir(), "notes-close-")), results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 300); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (f) => fs.readFileSync(path.join(DIR, f), "utf8");

(async () => {
  let c, p;
  const start = async () => {
    c = await pw[kind].launchPersistentContext(profile, { viewport: { width: 1280, height: 800 } }); p = c.pages()[0] ?? (await c.newPage());
    p.setDefaultTimeout(20_000); p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(URL + "?e2e"); await p.waitForSelector(".nb");
  };
  // (the whole browser, at once: nothing in the page gets to run)
  const kill = async () => {
    const ids = execFileSync("ps", ["-eo", "pid,args"], { encoding: "utf8" }).split("\n").filter((l) => l.includes(profile)).map((l) => Number(l.trim().split(" ")[0])).filter((x) => x && x !== process.pid);
    for (const id of ids) try { process.kill(id, "SIGKILL"); } catch { /* gone with its parent */ }
    await c.close().catch(() => {}); await wait(500);
  };
  const open = async (title) => { await p.locator(".n-list .n-item", { hasText: title }).first().click(); await p.waitForFunction(() => /A list/.test(document.querySelector(".cm-content, textarea.nb-plain")?.textContent ?? document.querySelector("textarea.nb-plain")?.value ?? "")); };
  const type = async (words) => { await p.locator(".cm-content, textarea.nb-plain").first().click(); await p.keyboard.press("Control+End"); await p.keyboard.type(words); };
  const has = async (f, words) => { for (let k = 0; k < 40 && !text(f).includes(words); k++) await wait(250); return text(f); };
  await start();
  for (const f of ["tab", "kill", "away"]) {
    fs.writeFileSync(path.join(DIR, f + ".md"), "A list\n");
    const note = { id: crypto.randomUUID(), title: f + " note", body: "", type: "plain", folder: null, link: { where: "server", root: ROOT, path: f + ".md", device: "", name: f + ".md", mtime: 0 } };
    const r = await p.evaluate(async (note) => (await fetch("api/notebook/note", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note, base: 0 }) })).status, note);
    if (r !== 200) throw new Error("the linked note wasn't made: " + r);
  }
  await p.reload(); await p.waitForSelector(".nb");
  await open("tab note"); await type("typed, then closed"); await c.newPage(); await p.close({ runBeforeUnload: true }).catch(() => {}); await wait(1500);
  p = await c.newPage(); p.on("pageerror", (e) => errs.push(e.message)); await p.goto(URL + "?e2e"); await p.waitForSelector(".nb");
  let got = await has("tab.md", "typed, then closed");
  check("the tab closes right after typing: the file has the words, now or once Notes is open again", got === "A list\ntyped, then closed" || /A list\s+typed, then closed/.test(got), got);
  await open("kill note"); await type("typed, then stopped"); await wait(500); await kill();
  check("(stopped before the file was written)", !text("kill.md").includes("typed"), text("kill.md"));
  await start(); got = await has("kill.md", "typed, then stopped");
  check("stopped dead half a second after typing: the words are in the file at the next start", got.includes("typed, then stopped"), got);
  await open("away note"); await p.route("**/api/files/**", (r) => r.abort()); await type("typed, server away"); await wait(2500); await kill();
  await start(); got = await has("away.md", "typed, server away");
  check("the server was away, then Notes closed: the words are in the file at the next start", got.includes("typed, server away"), got);
  const titles = await p.locator(".n-list .n-item").allTextContents();
  check("no note beside a file that took its words", !titles.some((t) => /not saved to the file/.test(t)), titles);
  check("no page errors", !errs.length, errs);
  await c.close();
  fs.rmSync(profile, { recursive: true, force: true });
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
