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
  addOptions() { return { items: (_q) => [], render: () => ({}) }; },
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

// (audit P-H2) the plain lookups live in noteLinkFind.js, so the notes list can use them without the editor
export { linkChoices, linksTo, mdLinkQuery } from "./noteLinkFind.js";
