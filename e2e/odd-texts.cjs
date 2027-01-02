// Long texts made of the same few signs over and over, read as Markdown and written back: none may keep the page busy for
// more than a moment. Prints the slowest. Fails (exit 1) when one takes longer than LIMIT.
//   node e2e/odd-texts.cjs [random texts, 200] [seed, 1]     (starts its own Vite server for this folder)
//   NOTES_ROOT=<folder> another copy · LIMIT=<ms, 3000> · BROWSER=firefox
/* global N -- lib/noteFormat.js, put in the page below */
const pw = require("playwright"), path = require("path");
const ROOT = process.env.NOTES_ROOT ?? path.resolve(__dirname, ".."), COUNT = Number(process.argv[2] ?? 200), LIMIT = Number(process.env.LIMIT ?? 3000), GIVE_UP = 30_000;
const KNOWN = ["|a\n|-\n", "|a|\n|-|\n|", "😀*", "-\n", "--  \n", "*a_ ", "[*a](", "<*a", "![*a]", "*[a](b", "[a](b) ", "[a][a] ", "![a](", "~_a", "*_a", "*_~`[", "[[`😀", "`a` ", "- [ ] a\n", "<div>\n", "<b>\n\n--", "<p>", "a.__", "=", "a@b.c ", "[x] ", "  \n"];
const SIGNS = ["*", "**", "_", "__", "~", "~~", "`", "``", "```\n", "[", "]", "(", ")", "![", "](", "<", "</", ">", "<a", "<b>", "</b>", "<!--", "-->", "\n", "\n\n", "  \n", "- ", "-\n", "+ ", "1. ", "1)", "> ", "# ", "|", "|-", "|-|", "-", "--", "---\n", "===\n", "=", "- [ ] ", "[x]", "\\", "&", "&amp;", "&#", "http://", "www.", "@", "a@b.c", ":", "$", "a", "b ", "é", "😀", " ", "    ", "\t", "[a]: b\n", "0", "."];
let seed = Number(process.argv[3] ?? 1) * 7919;
const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
(async () => {
  const { createServer } = await import("vite");
  const vite = await createServer({ root: ROOT, configFile: path.join(ROOT, "vite.config.js"), logLevel: "error", server: { port: 5297, strictPort: false, hmr: false } });
  await vite.listen();
  const base = `http://localhost:${vite.config.server.port}`, b = await pw[process.env.BROWSER ?? "chromium"].launch();
  const open = async () => {
    const p = await b.newPage();
    await p.route(`${base}/__odd`, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><body>" }));
    await p.goto(`${base}/__odd`); await p.evaluate(async () => { globalThis.N = await import("/src/lib/noteFormat.js"); });
    return p;
  };
  let p = await open();
  // (to rich text, back to Markdown, and the same signs as plain words of a rich note to Markdown)
  const times = async (x, size) => {
    const run = p.evaluate(([x, size]) => {
      const s = x.repeat(Math.ceil(size / x.length)).slice(0, size), took = (f) => { const t = performance.now(); f(); return Math.round(performance.now() - t); };
      let html; const words = `<p>${s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`;
      return [took(() => { html = N.markdownToHtml(s); }), took(() => N.htmlToMarkdown(html)), took(() => N.htmlToMarkdown(words))];
    }, [x, size]).catch(() => null);
    let timer; const got = await Promise.race([run, new Promise((ok) => { timer = setTimeout(ok, GIVE_UP); })]);
    clearTimeout(timer);
    if (!got) { await p.close().catch(() => {}); p = await open(); }
    return got ?? [GIVE_UP];
  };
  const rows = [], texts = [...KNOWN, ...Array.from({ length: COUNT }, () => Array.from({ length: 1 + rnd(4) }, () => SIGNS[rnd(SIGNS.length)]).join(""))];
  for (const x of texts) { const small = await times(x, 30_000); rows.push([x, small, KNOWN.includes(x) || Math.max(...small) > 80 ? await times(x, 100_000) : null]); }
  const worst = ([, small, long]) => Math.max(...(long ?? small)), slow = rows.filter((r) => worst(r) > LIMIT);
  console.log("the slowest: to rich text, back, as words (ms), at 30 KB | 100 KB");
  for (const [x, small, long] of rows.sort((a, c) => worst(c) - worst(a)).slice(0, 12)) console.log(JSON.stringify(x).padEnd(24), small.join(", "), "|", long?.join(", ") ?? "-");
  console.log(`${rows.length} texts, ${slow.length} over ${LIMIT} ms`);
  await b.close(); await vite.close(); process.exit(slow.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
