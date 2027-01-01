// (R's decision, 2026-12-30) In the Android app plain http reaches only the home network; anywhere else needs https.
// User-added certificates stay trusted. The page (src/core/serverList.js) and the app's window
// (android/…/LocalNet.java, MainActivity) keep the same rule; both are checked here against one list.
// Failed on 0.1.25+ (d469138): no such rule, plain http went anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { homeHost, plainRefused, plainRefusedText } from "../src/core/serverList.js";

const root = path.resolve(import.meta.dirname, "..");
const java = path.join(root, "android/android/app/src/main/java/app/notes/android");
const ip = (...parts) => parts.join("."); // (so no address is written out here)

const HOME = ["nas", "NAS", "nas.local", "nas.local.", "box.lan", "pi.home.arpa", "srv.internal", "srv.localdomain", "localhost", "app.localhost",
  ip(127, 0, 0, 1), ip(10, 0, 0, 7), ip(10, 255, 255, 255), ip(172, 16, 0, 1), ip(172, 31, 255, 254), ip(192, 168, 1, 20), ip(100, 64, 0, 1), ip(100, 127, 255, 255), ip(169, 254, 3, 4),
  "[::1]", "::1", "[fd12:3456::1]", "fc00::1", "[fe80::1]", "febf::1", `[::ffff:${ip(192, 168, 1, 5)}]`, "[::ffff:c0a8:105]", "[::ffff:a00:1]"];
const AWAY = ["notes.example", "example.com", "nas.local.example.com", "", ip(8, 8, 8, 8), ip(172, 15, 255, 255), ip(172, 32, 0, 1), ip(192, 169, 0, 1), ip(100, 63, 255, 255), ip(100, 128, 0, 1),
  ip(11, 0, 0, 1), ip(198, 51, 100, 7), "[2001:db8::1]", "fec0::1", "[::ffff:808:808]", "3232235777", "0x7f000001", "lan.example"];

test("the home network: its addresses and names, and nothing else", () => {
  for (const h of HOME) assert.equal(homeHost(h), true, h);
  for (const h of AWAY) assert.equal(homeHost(h), false, h);
});

// (a computer without a JDK skips this one; GitHub's machines have one, so there it always runs)
const noJava = !process.env.CI && !!spawnSync("javac", ["-version"]).error && "needs a JDK (javac), which isn't installed here; GitHub runs it";
test("the app's window keeps the very same rule (LocalNet.java)", { skip: noJava }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "localnet-"));
  try {
    execFileSync("javac", ["-d", out, path.join(java, "LocalNet.java")], { stdio: ["ignore", "ignore", "pipe"] });
    const hosts = [...HOME, ...AWAY];
    const said = execFileSync("java", ["-cp", out, "app.notes.android.LocalNet"], { input: hosts.join("\n") + "\n", encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }).trim().split("\n");
    assert.deepEqual(said, hosts.map((h) => String(homeHost(h))));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test("plain http outside the home network is refused in the Android app only", () => {
  assert.equal(plainRefused("http://notes.example", true), true);
  assert.equal(plainRefused("http://notes.example:8080/dash", true), true);
  assert.equal(plainRefused("https://notes.example", true), false);
  assert.equal(plainRefused("http://nas.local:8080", true), false);
  assert.equal(plainRefused(`http://${ip(192, 168, 0, 9)}:3000`, true), false);
  assert.equal(plainRefused("http://notes.example", false), false); // (a browser or the desktop app: as before)
  assert.match(plainRefusedText("http://notes.example"), /http:\/\/notes\.example uses plain http.*https/);
});

test("the app refuses it when a server is added, when one is used, and in its window", () => {
  const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
  assert.match(read("src/core/accounts.js"), /if \(plainRefused\(url, !!window\.notesApp\?\.android\)\) throw/);
  assert.match(read("src/core/server.js"), /if \(refusedPlain\(\)\) throw plainError\(\);/);
  assert.match(read("src/core/session.js"), /if \(refusedPlain\(\)\) \{/);
  const main = read("android/android/app/src/main/java/app/notes/android/MainActivity.java");
  assert.match(main, /super\.onCreate\(savedInstanceState\);\s*homeNetworkOnly\(\);/);
  assert.match(main, /setWebViewClient\(new BridgeWebViewClient/);
  assert.match(main, /setServiceWorkerClient/);
  assert.match(main, /LocalNet\.refused\(u\.getScheme\(\), u\.getHost\(\)\)/);
  // certificates the person added to the phone (a home server's own) stay trusted
  assert.match(read("android/android/app/src/main/res/xml/network_security_config.xml"), /<certificates src="user" \/>/);
});
