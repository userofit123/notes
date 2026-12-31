// (R, 2026-12-31) The built Android app keeps all of its own data out of a copy to a new phone and out of a Google
// backup: its data extraction rules leave out every place an app keeps data, in both, and include nothing.
// Reads what `aapt2 dump xmltree` prints for the built app (Checks, android job). Fails on 0.1.26 (no rules at all).
//   node e2e/android-rules.cjs <manifest dump> <rules dump>
const fs = require("fs");
const [manifestFile, rulesFile] = process.argv.slice(2);
const manifest = fs.readFileSync(manifestFile, "utf8"), rules = fs.existsSync(rulesFile) ? fs.readFileSync(rulesFile, "utf8") : "";
const DOMAINS = ["root", "file", "database", "sharedpref", "external", "device_root", "device_file", "device_database", "device_sharedpref"];
const bad = [];
if (!/dataExtractionRules/.test(manifest)) bad.push("the app names no data extraction rules");
if (!/allowBackup[^\n]*=(false|0x0)/.test(manifest)) bad.push("allowBackup isn't off");
const parts = rules.split(/E: (?=cloud-backup|device-transfer)/).slice(1);
if (parts.length !== 2) bad.push(`expected cloud-backup and device-transfer, found ${parts.length} parts`);
for (const p of parts) {
  const name = p.split(/\s/)[0];
  const excluded = [...p.matchAll(/E: exclude[\s\S]*?(?=E: |$)/g)].map((m) => m[0]);
  for (const d of DOMAINS) if (!excluded.some((e) => new RegExp(`domain[^\\n]*"${d}"`).test(e) && /path[^\n]*"\."/.test(e))) bad.push(`${name}: ${d} isn't left out`);
}
if (/E: include/.test(rules)) bad.push("something is included");
console.log(bad.length ? "FAIL " + bad.join("; ") : "ok   nothing of the app goes to a new phone or a backup");
process.exit(bad.length ? 1 : 0);
