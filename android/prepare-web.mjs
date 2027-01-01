// Copies the Android build of the web app (the repo's dist-android/, from `npm run build:android`; or NOTES_DIST) into www/, which `cap sync` puts inside the APK.
import fs from "node:fs";
import path from "node:path";
import { addLicenses } from "../scripts/licenses.mjs";
const from = path.resolve(process.env.NOTES_DIST ?? path.join(import.meta.dirname, "../dist-android"));
if (!fs.existsSync(path.join(from, "index.html"))) throw new Error(`No built web app in ${from}: run \`npm run build:android\` at the repo's root first.`);
const www = path.join(import.meta.dirname, "www");
fs.rmSync(www, { recursive: true, force: true });
fs.cpSync(from, www, { recursive: true });
// the app's own parts: Capacitor, and the Android libraries Gradle adds
const own = Object.keys(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "package.json"), "utf8")).dependencies);
addLicenses(path.join(www, "licenses.txt"), own.map((d) => path.join(import.meta.dirname, "node_modules", d)), ["android-libraries"]);
console.log("www ready, from", from);
