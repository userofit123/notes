// (review) the Linux packages (deb, rpm) offer Notes for every book file: what electron-builder writes for its file types,
// by its own code, has one *.ext glob each (a combined "*.xtc,xtch" matches nothing), and the app lists every type
const path = require("path"), fs = require("fs"), os = require("os");
const { LinuxTargetHelper } = require(path.join(__dirname, "../desktop/node_modules/app-builder-lib/out/targets/LinuxTargetHelper.js"));
const cfg = JSON.parse(fs.readFileSync(process.argv[2] ?? path.join(__dirname, "../desktop/package.json"), "utf8")).build;
const packager = { fileAssociations: cfg.fileAssociations, getTempFile: async (s) => path.join(os.tmpdir(), "mime-" + process.pid + s) };
(async () => {
  const file = await LinuxTargetHelper.prototype.computeMimeTypeFiles.call({ packager });
  const xml = fs.readFileSync(file, "utf8");
  const globs = [...xml.matchAll(/<glob pattern="([^"]*)"/g)].map((m) => m[1]);
  const want = ["pdf", "epub", "mobi", "prc", "azw", "azw3", "pdb", "fb2", "fbz", "cbz", "cbr", "cb7", "xtc", "xtch", "htmlz", "txtz"];
  const broken = globs.filter((g) => !/^\*\.[A-Za-z0-9_-]+$/.test(g)), missing = want.filter((e) => !globs.includes("*." + e));
  const mt = cfg.linux.mimeTypes, needMt = [...new Set([...cfg.fileAssociations.map((f) => f.mimeType), "application/x-aportisdoc", "application/vnd.palm"])].filter((m) => !mt.includes(m));
  console.log(JSON.stringify({ globs, broken, missing, desktopMissing: needMt }));
  process.exit(broken.length || missing.length || needMt.length ? 1 : 0);
})();
