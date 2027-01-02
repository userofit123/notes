import test from "node:test";
import assert from "node:assert/strict";
import { tagsOf, tagTree, under } from "../src/lib/tags.js";

test("tags in a note: #word and #a/b; not headings, code, web addresses or numbers", () => {
  assert.deepEqual(tagsOf("Plan for #work and #Work/projects, see #home."), ["work", "Work/projects", "home"]);
  assert.deepEqual(tagsOf("# Heading\n`#code` and ```\n#block\n``` https://x.com/#frag #123 a#b"), []);
  assert.deepEqual(tagsOf("<p>Rich #idea</p><pre><code>#no</code></pre>"), ["idea"]);
  assert.deepEqual(tagsOf("first #ideas/ second"), ["ideas"]);
});
test("the tag tree counts each note once under every level; a parent tag holds its children's notes", () => {
  const notes = [{ id: "a", body: "#work/projects #work" }, { id: "b", body: "#work/admin" }, { id: "c", body: "#home" }];
  const t = tagTree(notes);
  assert.deepEqual(t.map((x) => [x.name, x.count]), [["home", 1], ["work", 2]]);
  assert.deepEqual(t[1].kids.map((x) => [x.path, x.count]), [["work/admin", 1], ["work/projects", 1]]);
  assert.equal(under(["Work/Projects"], "work"), true);
  assert.equal(under(["workshop"], "work"), false);
});

import { tagRanges } from "../src/lib/tags.js";
test("where the tags are in a line, for marking them", () => {
  assert.deepEqual(tagRanges("see #work/plan, and https://x.com/#no"), [{ from: 4, to: 14, tag: "work/plan" }]);
});

import { retag } from "../src/lib/tags.js";
test("renaming a tag changes it wherever it is a tag, quoted too, and nowhere else", () => {
  const md = '#idea "#idea" \'#Idea/next\' #ideas a#idea `#idea` https://x.test/#idea [go](#idea)\n```\n"#idea in code"\n```';
  assert.equal(retag(md, "idea", "thought"), '#thought "#thought" \'#thought/next\' #ideas a#idea `#idea` https://x.test/#idea [go](#idea)\n```\n"#idea in code"\n```');
  const html = '<p>#idea, “#idea” &quot;#idea</p><pre><code>"#idea"</code></pre><p><a href="https://x.test/ #idea">x</a></p>';
  assert.equal(retag(html, "idea", "thought"), '<p>#thought, “#thought” &quot;#thought</p><pre><code>"#idea"</code></pre><p><a href="https://x.test/ #idea">x</a></p>');
});
test("a link's target stays when the link has a title", () => {
  const md = '[x](#work "t") [y]( #work \'#work\' ) [z](<#work> "t") (#work) [1](#work and more)';
  assert.equal(retag(md, "work", "job"), '[x](#work "t") [y]( #work \'#job\' ) [z](<#work> "t") (#job) [1](#job and more)');
});
test("removing a tag takes only the #", () => {
  assert.equal(retag('"#a/b" and <code>#a/b</code> (#a)', "a", null), '"a/b" and <code>#a/b</code> (a)');
});
test("where a link leads is never a tag, whatever the link looks like", () => {
  const md = '[a [b]](#work "t") and [go][a]\n\n[a]: #work\n[c]: <#work> "t"\n[^1]: #work\n(#work "t")';
  assert.deepEqual(tagsOf('[a [b]](#work "t") [x](#work "t")\n[a]: #work\n  [c]: <#work> "t"'), []);
  assert.deepEqual(tagsOf(md), ["work"]);
  assert.equal(retag(md, "work", "job"), md.replace("[^1]: #work\n(#work", "[^1]: #job\n(#job"));
  assert.deepEqual(tagRanges('[a](#work "t") #home'), [{ from: 15, to: 20, tag: "home" }]);
  assert.deepEqual(tagRanges("[a]: #work"), []);
});

test("a line that only looks like a link definition keeps its tag; a real definition gives none", () => {
  assert.deepEqual(tagsOf("[Bob]: #idea call him\n[10:00]: #meeting notes"), ["idea", "meeting"]);
  assert.deepEqual(tagsOf('[x]: #part\n[y]: #part "Title"\r\n[z]: <#part> \'Title\'  \n[w]: #part (Title)'), []);
  assert.deepEqual(tagRanges("[Bob]: #idea call him"), [{ from: 7, to: 12, tag: "idea" }]);
  const t = performance.now();
  for (const line of ["[a]: x" + " ".repeat(100_000) + "y", "[a]: " + "(".repeat(100_000) + " (", "[a]: x " + "(".repeat(100_000), "[a]: " + "x".repeat(100_000) + " y"]) tagsOf(line);
  assert.ok(performance.now() - t < 2000, `${Math.round(performance.now() - t)} ms`);
});
