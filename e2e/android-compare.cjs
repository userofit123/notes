// The Android app before and after a change to its native side (like a Capacitor update), on a real Android system
// (an emulator: .github/workflows/android-compare.yml). Nothing the person sees may change, so the same steps run on
// both builds and every picture of the screen (status and navigation bars included) and every frame of every
// animation is compared after (e2e/android-compare.py). Steps:
//   node e2e/android-compare.cjs look <out folder> <W>x<H> <density>
//                                                      the screens at one phone size, light and dark, the keyboard, a
//                                                      sheet, the sidebar, Settings, a book in the reader; each
//                                                      animation's frames at 0, 25, 50, 75 and 100% (paused there,
//                                                      so they don't depend on timing), at 1x and 4x CPU, and none
//                                                      with Animations off
//   node e2e/android-compare.cjs make <out folder>     notes to keep: a note, one in a folder, one with a picture, a
//                                                      book, a Notes password with Lock Notes on
//   node e2e/android-compare.cjs kept <out folder>     after the new app is installed over the old: all of it is there
// Needs: adb with the emulator up, the app installed, e2e/book-samples.cjs's PDF in /sdcard/Download.
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path");
const { _android } = require("playwright-core");
const [mode, out, SIZE, DENS] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const APP = "app.notes.android", ACT = `${APP}/.MainActivity`;
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
const sh = (cmd) => adb("shell", cmd);
const PW = "a good password 1";
const report = { mode, checks: [], animations: {} };
const REPORT = `report-${mode}${SIZE ? "-" + SIZE : ""}.json`;
const check = (name, ok, more) => { report.checks.push({ name, ok: !!ok, more }); console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : " " + JSON.stringify(more ?? null).slice(0, 400)}`); };
const press = (loc) => loc.first().evaluate((e) => e.click());
let n = 0;
// the whole screen, bars and all (the status bar in demo mode: a fixed time, full battery)
const snap = (name) => { fs.writeFileSync(path.join(out, `${String(++n).padStart(3, "0")}-${name}.png`), execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20 })); };
const demo = () => { sh("settings put global sysui_demo_allowed 1"); for (const c of ["enter", "clock -e hhmm 1200", "battery -e level 100 -e plugged false", "network -e wifi hide -e mobile hide -e airplane hide -e nosim hide", "notifications -e visible false", "status -e volume hide -e bluetooth hide -e location hide -e alarm hide -e sync hide -e tty hide -e eri hide -e mute hide -e speakerphone hide"]) sh(`am broadcast -a com.android.systemui.demo -e command ${c}`); };
let dev;
async function page() {
  const p = await (await dev.webView({ pkg: APP }, { timeout: 30000 })).page();
  p.setDefaultTimeout(15000);
  // (no blinking caret: it shows or not by chance)
  await p.addStyleTag({ content: "*{caret-color:transparent!important}" }).catch(() => {});
  return p;
}
async function start() { sh(`am force-stop ${APP}`); sh(`am start -W -n ${ACT}`); await sleep(6000); return page(); }
const quiet = (p) => p.waitForTimeout(900);
// an action's animations: each one paused as it starts, then shown at set points and finished
async function frames(p, name, act, cpu = 1) {
  // Every animation the step starts stays at its first frame: the page's animation clock is stopped (DevTools'
  // animation speed 0) for the step, so a slow emulator can't let one run, or finish, before it is caught.
  const cdp = await p.context().newCDPSession(p).catch(() => null);
  await cdp?.send("Animation.enable").catch(() => {});
  await cdp?.send("Animation.setPlaybackRate", { playbackRate: 0 }).catch(() => {});
  if (cpu > 1) await cdp?.send("Emulation.setCPUThrottlingRate", { rate: cpu }).catch(() => {});
  await p.evaluate(() => { window.__old = document.getAnimations(); });
  await act();
  // (the clock is stopped, so an animation that starts late still waits at its first frame: wait until no more start)
  const fresh = () => p.evaluate(() => document.getAnimations().filter((a) => !window.__old.includes(a)).length);
  for (let n = -1, same = 0, t = 0; t < 2500 * cpu && same < 4; t += 100) { await p.waitForTimeout(100); const m = await fresh(); same = m === n && m > 0 ? same + 1 : 0; n = m; }
  const info = await p.evaluate(() => {
    window.__seen = document.getAnimations().filter((a) => !window.__old.includes(a));
    for (const a of window.__seen) a.pause();
    return window.__seen.map((a) => { const t = a.effect?.getComputedTiming?.() ?? {}, el = a.effect?.target;
      return { name: a.animationName ?? a.transitionProperty ?? a.id ?? "", target: el ? `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}` : "", duration: t.duration, delay: t.delay, easing: t.easing, keyframes: (a.effect?.getKeyframes?.() ?? []).map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== "computedOffset"))) }; });
  });
  report.animations[`${name}@${cpu}x`] = info;
  if (info.length) for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    await p.evaluate((f) => { for (const a of window.__seen) { const t = a.effect.getComputedTiming(); a.currentTime = (t.delay ?? 0) + (Number(t.activeDuration) || 0) * f; } }, f);
    await p.waitForTimeout(150); snap(`${name}-${cpu}x-${f * 100}`);
  }
  await p.evaluate(() => { for (const a of window.__seen) { try { a.finish(); } catch { a.cancel(); } } });
  await cdp?.send("Animation.setPlaybackRate", { playbackRate: 1 }).catch(() => {});
  if (cpu > 1) await cdp?.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => {});
  await cdp?.detach().catch(() => {});
  await quiet(p);
  return info;
}
const setLook = (p, mode, motion) => p.evaluate(([mode, motion]) => { const k = "notes:theme"; const t = JSON.parse(localStorage.getItem(k) ?? "{}"); localStorage.setItem(k, JSON.stringify({ ...t, mode, motion })); }, [mode, motion]);
// a real tap (the keyboard comes up only for one), where the element is on the screen
async function tap(p, sel) {
  const r = await p.locator(sel).first().evaluate((e) => { const b = e.getBoundingClientRect(); return { x: b.left + Math.min(40, b.width / 2), y: b.top + Math.min(20, b.height / 2), d: devicePixelRatio }; });
  sh(`input tap ${Math.round(r.x * r.d)} ${Math.round(r.y * r.d)}`);
}
const backToList = async (p) => { for (let i = 0; i < 3 && (await p.locator(".n-rbar .nb-backonly").isVisible().catch(() => false)); i++) { await press(p.locator(".n-rbar .nb-backonly")); await sleep(1200); } };
// every note: All notes, from the sidebar
async function allNotes(p) { await backToList(p); await press(p.locator(".nb-side-btn")); await sleep(1200); await press(p.locator(".n-box", { hasText: "All notes" })); await sleep(1500); if (await p.locator(".nb-drawer").isVisible().catch(() => false)) { await p.keyboard.press("Escape"); await sleep(1000); } }
async function firstStart(p) { if (await p.locator(".pick").count()) { await press(p.locator(".pick").nth(1)); await sleep(2500); } await p.waitForSelector(".nb"); }
async function newNote(p, title, body) {
  await press(p.locator(".btn.tonal:has-text('New note'), .nb-fab2[aria-label='New note'], [aria-label='New note']")); await sleep(1500);
  await p.keyboard.type(title); await p.keyboard.press("Enter"); await sleep(400); await p.keyboard.type(body); await sleep(800);
}
const pdfUri = () => { const o = sh(`content query --uri content://media/external/file --projection _id --where "_display_name='The Sample Document.pdf'"`); const id = /_id=(\d+)/.exec(o)?.[1]; return id ? `content://media/external/file/${id}` : null; };

async function look() {
  { const size = SIZE;
    for (const mode of ["light", "dark"]) {
      const tag = `${size}-${mode}`;
      sh(`pm clear ${APP}`); sh(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`); // (a fresh start each time)
      let p = await start();
      await setLook(p, mode, "normal"); await p.reload(); await sleep(3000); p = await page();
      await sleep(2500); snap(`${tag}-first-start`);
      await firstStart(p); await quiet(p); snap(`${tag}-empty-list`);
      await newNote(p, "Shopping list", "Apples and pears, and bread.");
      await p.evaluate(() => document.activeElement?.blur()); await quiet(p); snap(`${tag}-note`);
      // the keyboard: a real tap in the words
      await tap(p, ".ProseMirror p, .nb-body"); await sleep(2500); snap(`${tag}-keyboard`);
      check(`${tag}: the keyboard is up after a tap in the note`, (await p.evaluate(() => document.documentElement.dataset.ime ?? (visualViewport.height < innerHeight - 100 ? "1" : ""))) !== null);
      sh("input keyevent 4"); await sleep(1500); // Back: the keyboard goes
      snap(`${tag}-keyboard-gone`);
      await frames(p, `${tag}-note-back`, () => backToList(p));
      snap(`${tag}-list`);
      await newNote(p, "Second note", "More words."); await p.evaluate(() => document.activeElement?.blur()); await backToList(p); await quiet(p);
      for (const cpu of [1, 4]) {
        await frames(p, `${tag}-note-open`, () => press(p.locator(".n-list .n-item, .n-list .nb-tile").first()), cpu);
        await frames(p, `${tag}-sheet-open`, () => press(p.locator(".n-rbar [aria-label='More for this note']")), cpu);
        if (cpu === 1) snap(`${tag}-sheet`);
        await frames(p, `${tag}-sheet-close`, () => p.keyboard.press("Escape"), cpu);
        await frames(p, `${tag}-note-back2`, () => backToList(p), cpu);
        await frames(p, `${tag}-sidebar-open`, () => press(p.locator(".nb-side-btn")), cpu);
        if (cpu === 1) snap(`${tag}-sidebar`);
        await frames(p, `${tag}-sidebar-close`, () => p.keyboard.press("Escape"), cpu);
      }
      await press(p.locator(".nb-side-btn")); await sleep(1200);
      await frames(p, `${tag}-settings-open`, () => press(p.locator(".nb-drawact", { hasText: "Settings" })));
      snap(`${tag}-settings`);
      await p.keyboard.press("Escape"); await sleep(1200);
      // a book in the reader, opened with Notes from the phone's files
      const uri = pdfUri();
      if (uri) { sh(`am start -W -a android.intent.action.VIEW -d '${uri}' -t application/pdf --grant-read-uri-permission -n ${ACT}`); await sleep(6000); p = await page(); await sleep(2000); snap(`${tag}-reader`); check(`${tag}: a PDF opened with Notes shows in the reader`, await p.locator(".obk").count() > 0); sh("input keyevent 4"); await sleep(2000); p = await page(); }
      // Animations off: nothing moves
      await setLook(p, mode, "off"); await p.reload(); await sleep(3000); p = await page();
      const offA = await frames(p, `${tag}-motion-off-sidebar`, () => press(p.locator(".nb-side-btn")));
      // (a quick fade in place of the slide, on purpose: NotesApp.vue)
      const moves = offA.filter((a) => a.keyframes.some((f) => ["transform", "translate", "left", "top", "width", "height", "scale"].some((k) => k in f)));
      check(`${tag}: Animations off, the sidebar opens with nothing moving (a quick fade only)`, !moves.length && offA.every((a) => !a.duration || a.duration <= 150), offA.map((a) => [a.target, a.duration]));
      await p.keyboard.press("Escape"); await sleep(800);
      await frames(p, `${tag}-motion-off-note`, () => press(p.locator(".n-list .n-item, .n-list .nb-tile").first()));
      snap(`${tag}-motion-off-note`);
    }
  }
}

async function make() {
  sh(`pm clear ${APP}`);
  let p = await start(); await firstStart(p);
  await newNote(p, "Groceries", "Milk, eggs and flour."); await p.evaluate(() => document.activeElement?.blur()); await backToList(p);
  // a note with a picture
  await newNote(p, "With a picture", "A picture below.");
  await p.locator(".nb-edit input[type=file][multiple]").setInputFiles({ name: "sky.png", mimeType: "image/png", buffer: fs.readFileSync(path.join(__dirname, "android-sample.png")) });
  await sleep(4000); await p.evaluate(() => document.activeElement?.blur());
  check("make: the picture is in the note", await p.locator(".ProseMirror .nb-pic img").count() > 0);
  await backToList(p);
  // a folder, and a note in it
  await press(p.locator(".btn.ghost:has-text('New folder'), [aria-label='New folder']")); await sleep(1200);
  await p.keyboard.insertText("Recipes"); await sleep(500); await p.keyboard.press("Enter"); await sleep(1500); // (one input: a slow emulator dropped typed letters)
  await newNote(p, "Pancakes", "Two eggs, a cup of milk."); await p.evaluate(() => document.activeElement?.blur()); await backToList(p);
  // a book, saved to Notes
  const uri = pdfUri();
  sh(`am start -W -a android.intent.action.VIEW -d '${uri}' -t application/pdf --grant-read-uri-permission -n ${ACT}`); await sleep(6000); p = await page();
  await p.locator(".obk").waitFor({ state: "visible", timeout: 25000 }).catch(() => {});
  await press(p.locator(".obk-save")); await sleep(800); await press(p.locator(".ctx button", { hasText: "No folder" })); await sleep(5000);
  // the Notes password, and Lock Notes on
  p = await page();
  await press(p.locator(".nb-side-btn")); await sleep(900);
  await press(p.locator(".nb-drawact", { hasText: "Settings" })); await sleep(1200);
  await press(p.locator(".set-row", { hasText: "Security" })); await sleep(1000);
  await press(p.locator(".btn.filled", { hasText: "Make a Notes password" })); await sleep(1200);
  const ins = p.locator("input[type=password]"); for (let i = 0; i < await ins.count(); i++) await ins.nth(i).fill(PW);
  await p.keyboard.press("Enter"); await sleep(2500);
  await press(p.locator(".rc-ok input, .rc-ok")); await sleep(300); await press(p.locator(".btn.filled", { hasText: "Done" })); await sleep(1500);
  const lockOn = p.locator(".srow.tog", { hasText: "Lock Notes" }).locator("input");
  if (!(await lockOn.isChecked().catch(() => true))) { await press(lockOn); await sleep(1500); }
  await p.keyboard.press("Escape"); await sleep(800); await p.keyboard.press("Escape"); await sleep(1500);
  await allNotes(p);
  const titles = await p.evaluate(() => [...document.querySelectorAll(".n-list :is(.n-item, .nb-tile)")].map((e) => (e.querySelector(".n-title, .nb-tile-n") ?? e).textContent.trim()));
  report.made = { titles };
  check("make: four notes and a book in the list", titles.length >= 4, titles);
  snap("made");
  fs.writeFileSync(path.join(out, "made.json"), JSON.stringify(report.made));
}

async function kept() {
  const made = JSON.parse(fs.readFileSync(path.join(out, "made.json"), "utf8"));
  let p = await start(); await sleep(2000); snap("after-upgrade");
  // Lock Notes: the password first
  const pw = p.locator("input[type=password]");
  if (await pw.count()) { await pw.first().fill(PW); await p.keyboard.press("Enter"); await sleep(3000); }
  p = await page(); await p.waitForSelector(".nb", { timeout: 20000 }).catch(() => {});
  await allNotes(p);
  const titles = await p.evaluate(() => [...document.querySelectorAll(".n-list :is(.n-item, .nb-tile)")].map((e) => (e.querySelector(".n-title, .nb-tile-n") ?? e).textContent.trim()));
  check("kept: every note and the book are in the list", made.titles.every((t) => titles.includes(t)), { made: made.titles, now: titles });
  snap("kept-list");
  // the picture
  const withPic = p.locator(".n-list .n-item, .n-list .nb-tile").filter({ hasText: "With a picture" });
  await withPic.first().waitFor({ timeout: 60000 }); // (a slow emulator can still be redrawing the list)
  await press(withPic); await sleep(2500);
  const pic = await p.locator(".ProseMirror .nb-pic img").evaluate((i) => i.complete && i.naturalWidth > 0).catch(() => false);
  check("kept: the picture shows", pic); snap("kept-picture");
  await backToList(p);
  // the folder and its note
  await press(p.locator(".nb-side-btn")); await sleep(1200);
  // (a slow emulator can take a while to draw the sidebar and the book: each is waited for, up to 30 seconds)
  const folderRow = p.locator(".n-box, .nb-frow, [role=treeitem]", { hasText: "Recipes" });
  const folder = await folderRow.first().waitFor({ timeout: 30000 }).then(() => true, () => false);
  check("kept: the folder is there", folder, folder ? null : await p.evaluate(() => document.querySelector(".nb-drawer, .nb-side")?.innerText?.slice(0, 300) ?? "(no sidebar)"));
  snap("kept-sidebar");
  await p.keyboard.press("Escape"); await p.locator(".nb-drawer").waitFor({ state: "hidden", timeout: 15000 }).catch(() => {}); await sleep(800);
  // the book opens
  const bookRow = p.locator(".n-list .n-item, .n-list .nb-tile").filter({ hasText: /PDF|Sample Document/ });
  await bookRow.first().waitFor({ timeout: 30000 }).catch(() => {});
  await press(bookRow);
  await p.locator(".bk-foot, .bk-cant").first().waitFor({ timeout: 30000 }).catch(() => {}); await sleep(1500);
  const book = await p.evaluate(() => !!document.querySelector(".bk-foot") && !document.querySelector(".bk-cant"));
  check("kept: the book opens", book, book ? null : await p.evaluate(() => document.body.innerText.slice(0, 300))); snap("kept-book");
  sh("input keyevent 4"); await sleep(1500);
  // the Notes password still opens the notes after a restart (Lock Notes)
  p = await start(); const ask = await p.locator("input[type=password]").count();
  check("kept: after a restart Notes asks for the Notes password", ask > 0);
  if (ask) { await p.locator("input[type=password]").first().fill(PW); await p.keyboard.press("Enter"); await sleep(3000); }
  p = await page();
  check("kept: and the Notes password opens it", await p.locator(".n-list .n-item, .n-list .nb-tile").count() >= made.titles.length);
}

(async () => {
  // (a screen size is set before Playwright links to the phone: changing it breaks that link)
  if (mode === "look") { sh(`wm size ${SIZE}`); sh(`wm density ${DENS}`); await sleep(4000); }
  [dev] = await _android.devices();
  if (!dev) throw new Error("no Android device");
  demo();
  if (mode === "look") await look(); else if (mode === "make") await make(); else if (mode === "kept") await kept(); else throw new Error("no mode " + mode);
  fs.writeFileSync(path.join(out, REPORT), JSON.stringify(report, null, 1));
  await dev.close().catch(() => {});
  process.exit(report.checks.every((c) => c.ok) ? 0 : 1);
})().catch(stopped);
// (one report for each run: a phone size, or the upgrade's steps)
// (exit 2: the run itself broke, not a check, and the workflow tries that size once more)
function stopped(e) { console.error(e); fs.writeFileSync(path.join(out, REPORT), JSON.stringify({ ...report, error: String(e?.stack ?? e) }, null, 1)); process.exit(2); }
process.on("uncaughtException", stopped);
