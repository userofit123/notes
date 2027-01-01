// Settings > Backup in the real app, under its real security policy (functionality audit S-4, S-5, S-19): a backup
// holds the notes' pictures, a backup with pictures is put back, and Add notes from files names a note the same way
// as Files > Copy files. Fails (exit 1) on any failed check or page error.
//   NOTES_URL=http://localhost:8099/ node e2e/backup.cjs        (a fresh server with AUTH=off)
const { chromium } = require("playwright");
const fs = require("fs"), os = require("os"), path = require("path");
const URL = process.env.NOTES_URL ?? "http://localhost:8099/";
const results = {}, errs = [];
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 400); };
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a3bc0000000049454e44ae426082", "hex");

(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 } })).newPage();
  p.setDefaultTimeout(8000);
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_/.test(m.text()) && errs.push("console: " + m.text().slice(0, 300)));
  const api = (method, url, body, type = "application/json") => p.evaluate(async ([method, url, body, type, bin]) => {
    const r = await fetch(url, { method, headers: { "content-type": type }, body: bin ? new Uint8Array(body) : body });
    return r.json().catch(() => ({}));
  }, [method, url, Array.isArray(body) ? body : body && JSON.stringify(body), type, Array.isArray(body)]);
  await p.goto(URL + "?e2e"); await p.waitForSelector(".nb");
  // a note with a picture, from another device
  const pid = "12345678-1234-4123-8123-123456789abc", nid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  await api("POST", `api/notebook/picture?id=${pid}`, [...PNG], "image/png");
  await api("PUT", "api/notebook/note", { note: { id: nid, title: "Photo note", body: `![p](note-image:${pid})`, type: "plain" }, base: 0 });
  await p.reload(); await p.waitForSelector(".nb");
  await p.waitForFunction(() => [...document.querySelectorAll(".n-list .n-item")].some((e) => e.textContent.includes("Photo note")), null, { timeout: 8000 });
  // Settings > Backup > Download a backup
  await p.keyboard.press("Control+,"); await p.waitForSelector(".set");
  await p.locator(".set [role=tab], .set button", { hasText: /^\s*Backup\s*$/ }).first().click();
  const [dl] = await Promise.all([p.waitForEvent("download"), p.locator("button", { hasText: "Download a backup" }).click()]);
  const file = path.join(os.tmpdir(), "notes-backup-check.json");
  await dl.saveAs(file);
  const backup = JSON.parse(fs.readFileSync(file, "utf8"));
  check("S-4 the backup holds the picture", (backup.pictures?.[pid] ?? "").startsWith("data:image/png;base64,") && Buffer.from(backup.pictures[pid].split(",")[1], "base64").equals(PNG), Object.keys(backup.pictures ?? {}));
  check("S-4 the backup says it saved everything", /Saved \d+ notes?\.$/.test((await p.locator(".set [role=status]").first().textContent()).trim()), await p.locator(".set [role=status]").first().textContent());
  // put back into an empty account: a second server is not needed; the backup's notes as new ones, with a new picture
  const pid2 = "87654321-4321-4321-8321-cba987654321";
  const other = { app: "notes", backup: 2, folders: [{ id: "f-x", name: "From the backup", parent: null }],
    notes: [{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", title: "Restored with a picture", body: `![p](note-image:${pid2})`, type: "plain", folder: "f-x" }],
    pictures: { [pid2]: "data:image/png;base64," + PNG.toString("base64") } };
  const restoreFile = path.join(os.tmpdir(), "notes-backup-restore.json");
  fs.writeFileSync(restoreFile, JSON.stringify(other));
  await p.locator("input[type=file]:not([multiple])").setInputFiles(restoreFile);
  await p.waitForFunction(() => [...document.querySelectorAll(".set [role=status]")].some((e) => /put back|isn't a Notes backup|couldn't/.test(e.textContent)), null, { timeout: 8000 });
  const said = (await p.locator(".set [role=status]").allTextContents()).join(" | ");
  check("S-5 a backup with a picture is put back", /1 note put back\./.test(said) && !/isn't a Notes backup/.test(said), said);
  await p.waitForTimeout(1500);
  const there = await api("GET", "api/notebook");
  check("S-5 the picture reached the server", (await p.evaluate(async (id) => (await fetch(`api/notebook/picture?id=${id}`)).status, pid2)) === 200, there.notes?.length);
  // S-19: Add notes from files, as Files > Copy files does it
  const md = path.join(os.tmpdir(), "plain.md");
  fs.writeFileSync(md, "# Markdown title\n\nSome words.\n");
  await p.locator("input[type=file][multiple]").setInputFiles(md);
  await p.waitForFunction(() => [...document.querySelectorAll(".set [role=status]")].some((e) => /added/.test(e.textContent)), null, { timeout: 8000 });
  await p.waitForTimeout(1500);
  const read = await p.evaluate(async () => { const { notes } = await (await fetch("api/notebook")).json(); return (await (await fetch("api/notebook/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: notes.map((n) => n.id) }) })).json()).notes.map((n) => ({ title: n.title, body: n.body })); });
  const added = read.find((n) => n.body.includes("Some words."));
  check("S-19 a Markdown file added in Settings is named after its file, its heading kept, as Copy files does", added?.title === "plain" && /# Markdown title/.test(added?.body ?? ""), added);
  check("S-19 Settings takes every kind of file Notes opens", /\.docx/.test(await p.locator("input[type=file][multiple]").getAttribute("accept")), await p.locator("input[type=file][multiple]").getAttribute("accept"));
  check("no page errors", !errs.length, errs);
  await b.close();
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
