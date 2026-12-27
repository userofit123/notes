// (R, Round B) Links between notes while you write: type [[ in a rich note and a list of notes opens by the cursor;
// typing narrows it (by name), Up/Down/Enter or a tap picks one, and the note's name goes in as a link to it
// (#note=<id>, the same kind a vault import makes, so a rename never breaks it). "New note …" makes the note first.
// Esc, or ]] typed, closes the list. The list is drawn by NoteEditor.vue (render: its handlers).
import { Extension } from "@tiptap/core";
import Suggestion from "@tiptap/suggestion";
import { PluginKey } from "@tiptap/pm/state";

export const linkKey = new PluginKey("noteLink");
export const NoteLinks = Extension.create({
  name: "noteLinks",
  addOptions() { return { items: () => [], render: () => ({}) }; },
  addProseMirrorPlugins() {
    return [Suggestion({
      editor: this.editor,
      pluginKey: linkKey,
      char: "[[",
      allowSpaces: true,
      startOfLine: false,
      allowedPrefixes: null,
      // not inside code, and not once the link is closed with ]]
      allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code && !/\]\]/.test(state.doc.textBetween(range.from, range.to)),
      items: ({ query }) => this.options.items(query),
      command: ({ editor, range, props }) => {
        const id = props.make ? props.make() : props.id;
        if (!id) return;
        editor.chain().focus().deleteRange(range).insertContent([
          { type: "text", text: props.name, marks: [{ type: "link", attrs: { href: `#note=${id}`, target: null, rel: null } }] },
          { type: "text", text: " " },
        ]).run();
      },
      render: this.options.render,
    })];
  },
});

// The notes to offer for what's typed after [[: names that start with it first, then names that hold it, most
// recently edited first; never the note itself. Shut (locked) notes show by name only if their name is readable.
export function linkChoices(notes, query, self, nameOf, max = 8) {
  const q = String(query ?? "").trim().toLowerCase();
  const ok = notes.filter((n) => !n.gone && n.id !== self);
  const hit = (n) => { const t = nameOf(n).toLowerCase(); return !q ? 1 : t.startsWith(q) ? 2 : t.includes(q) ? 1 : 0; };
  return ok.map((n) => [hit(n), n]).filter(([h]) => h).sort((a, b) => b[0] - a[0] || (b[1].at ?? 0) - (a[1].at ?? 0)).slice(0, max).map(([, n]) => n);
}

// Which notes link to this one (Details: "Linked from"): any readable note whose words hold #note=<id>, in a rich
// note's link or a Markdown note's [words](#note=<id>).
export function linksTo(notes, id, isShut) {
  const mark = `#note=${id}`;
  return notes.filter((n) => !n.gone && n.id !== id && !isShut(n) && typeof n.body === "string" && n.body.includes(mark));
}

// In a Markdown note: the [[words before the caret, when the caret is inside an unfinished [[ … on its line.
export function mdLinkQuery(text, caret) {
  const line = text.slice(text.lastIndexOf("\n", caret - 1) + 1, caret);
  const m = /\[\[([^\[\]\n]{0,60})$/.exec(line);
  return m ? { query: m[1], from: caret - m[0].length, to: caret } : null;
}
