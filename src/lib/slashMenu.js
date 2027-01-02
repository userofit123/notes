// (R) The "/" menu in a rich note: type / at the start of a line or after a space, and a list of blocks to add opens
// by the cursor (heading, list, checklist, quote, code, table, picture, a line across, today's date); typing narrows
// it, Up/Down/Enter pick, Esc or a space closes it. The list itself is drawn by NoteEditor.vue (render: its handlers).
import { Extension } from "@tiptap/core";
import Suggestion from "@tiptap/suggestion";
import { PluginKey } from "@tiptap/pm/state";

export const slashKey = new PluginKey("slash");
export const SlashMenu = Extension.create({
  name: "slashMenu",
  addOptions() { return { items: (_q) => [], render: () => ({}) }; },
  addProseMirrorPlugins() {
    return [Suggestion({
      editor: this.editor,
      pluginKey: slashKey,
      char: "/",
      allowSpaces: false,
      startOfLine: false,
      allowedPrefixes: [" ", "\u00a0"],
      // not inside code, where / is code
      allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
      items: ({ query }) => this.options.items(query),
      command: ({ editor, range, props }) => props.run(editor.chain().focus().deleteRange(range), editor),
      render: this.options.render,
    })];
  },
});
