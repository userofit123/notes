// Where a spelling dictionary that isn't inside the app is fetched from: the dictionaries' own project on GitHub, at one
// fixed commit. Used by the server (server/dictionaries.js) and by the apps' own account, which has no server.
const FROM = "https://raw.githubusercontent.com/wooorm/dictionaries/8cfea406b505e4d7df52d5a19bce525df98c54ab/dictionaries/";
// (their folders write a region and a script in capitals: de-AT, sr-Latn)
export const dictionaryUrl = (code, ext) => `${FROM}${code.replace(/-latn$/, "-Latn").replace(/-([a-z]{2})$/, (_, r) => "-" + r.toUpperCase())}/index.${ext}`;
