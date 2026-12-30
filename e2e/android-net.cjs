// (R's decision, 2026-12-30) On an Android emulator with the app installed: plain http reaches the home network and
// nothing else. The emulator's own computer (at the emulator's fixed address for it, a home-network one) answers over
// plain http; a site on the internet asked over plain http gets the app's refusal and is never reached; https goes on
// as before.
// Fails on 0.1.25+ (d469138): plain http went to the internet. Run by .github/workflows/checks.yml (android-open) and,
// against the old build, by android-compare.yml.
const { execFileSync } = require("child_process");
const http = require("http");
const { _android } = require("playwright-core");
const APP = "app.notes.android", ACT = `${APP}/.MainActivity`;
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOST = [10, 0, 2, 2].join("."); // (the emulator's address for the computer it runs on)
const REFUSED = "Notes on Android uses plain http only on the home network.";
let failed = 0;
const check = (name, ok, more) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : " " + JSON.stringify(more ?? null).slice(0, 300)}`); };

(async () => {
  let asked = 0;
  const server = http.createServer((req, res) => { asked++; res.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" }); res.end("home ok"); });
  await new Promise((r) => server.listen(8765, "0.0.0.0", r));
  adb("logcat", "-c");
  adb("shell", `am force-stop ${APP}`); adb("shell", `am start -W -n ${ACT}`); await sleep(6000);
  const [dev] = await _android.devices();
  if (!dev) throw new Error("no Android device");
  const p = await (await dev.webView({ pkg: APP }, { timeout: 30000 })).page();
  const ask = (url, mode) => p.evaluate(async ([url, mode]) => {
    try { const r = await fetch(url, { mode, cache: "no-store" }); return { status: r.status, type: r.type, text: r.type === "opaque" ? "" : await r.text() }; } catch (e) { return { error: String(e) }; }
  }, [url, mode]);

  const home = await ask(`http://${HOST}:8765/`, "cors");
  check("plain http on the home network answers", home.status === 200 && home.text === "home ok" && asked === 1, { home, asked });
  const away = await ask("http://example.com/", "cors");
  check("plain http to the internet gets the app's refusal", away.status === 403 && away.text === REFUSED, away);
  const awayQuiet = await ask("http://example.com/", "no-cors");
  check("…whatever way the page asks", awayQuiet.type === "opaque" || awayQuiet.status === 403, awayQuiet);
  await sleep(500);
  const log = adb("logcat", "-d", "-s", "Notes:W");
  check("…and it never left the phone", (log.match(/plain http refused: example\.com/g) ?? []).length >= 2, log.slice(-400));
  const secure = await ask("https://example.com/", "no-cors");
  check("https to the internet goes on as before", secure.type === "opaque" && !secure.error, secure);
  const pic = await p.evaluate(() => new Promise((r) => { const i = new Image(); i.onload = () => r("loaded"); i.onerror = () => r("refused"); i.src = "http://example.com/notes-check.png?" + Date.now(); }));
  check("a picture over plain http from the internet doesn't load", pic === "refused", pic);
  await dev.close().catch(() => {});
  server.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
