// (R) Ticked items go to the bottom of their checklist (Settings › Notes, this device's own), like Keep and Apple
// Notes: after any change, a checklist with a ticked item above an unticked one is put in order, the unticked first,
// each group in the order it had. Unticking an item brings it back up, under the other open ones.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

export const doneKey = new PluginKey("doneLast");
export const DoneLast = Extension.create({
  name: "doneLast",
  addOptions() { return { on: () => /** @type {boolean} */ (false) }; },
  addProseMirrorPlugins() {
    const on = this.options.on;
    return [new Plugin({
      key: doneKey,
      appendTransaction(trs, _, state) {
        if (!on() || !trs.some((t) => t.docChanged) || trs.some((t) => t.getMeta(doneKey))) return null;
        let tr = null;
        state.doc.descendants((node, pos) => {
          if (node.type.name !== "taskList") return true;
          const kids = []; node.forEach((c) => kids.push(c));
          const done = (c) => c.type.name === "taskItem" && !!c.attrs.checked;
          const firstDone = kids.findIndex(done);
          if (firstDone < 0 || !kids.slice(firstDone).some((c) => !done(c))) return true;
          const sorted = [...kids.filter((c) => !done(c)), ...kids.filter(done)];
          tr ??= state.tr;
          const from = tr.mapping.map(pos + 1), to = tr.mapping.map(pos + node.nodeSize - 1);
          tr.replaceWith(from, to, sorted);
          return false;
        });
        return tr?.setMeta(doneKey, true).setMeta("addToHistory", true) ?? null;
      },
    })];
  },
});
