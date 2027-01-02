// Templates: the notes in the Templates folder, and new notes made from them.
import { clockOf } from "../../lib/when.js";
import { notebook } from "./state.js";
import { newNote, editNote } from "./edit.js";
import { saveFolder } from "./folders.js";

// ---- (R) Templates: the notes in a top folder named Templates. A new note can start from one; a folder (or Settings)
// can choose the one its new notes start from (this device's own, like every setting). {{date}}, {{time}},
// {{weekday}} and {{title}} are filled in. ----
export const templatesFolder = () => notebook.folders.find((f) => !f.gone && !f.parent && f.name.trim().toLowerCase() === "templates") ?? null;
export const templateNotes = () => { const f = templatesFolder(); return f ? notebook.notes.filter((n) => !n.gone && n.folder === f.id && !n.sealed && !n.thin).sort((a, z) => (a.title || "").localeCompare(z.title || "")) : []; };
const pad = (v) => String(v).padStart(2, "0");
export const todayName = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function fillTemplate(text, { title = "" } = {}) {
  const d = new Date();
  const vals = { date: todayName(d), time: clockOf(d), weekday: d.toLocaleDateString(undefined, { weekday: "long" }), title };
  return String(text ?? "").replace(/\{\{\s*(date|time|weekday|title)\s*\}\}/gi, (m, k) => vals[k.toLowerCase()] ?? m);
}
// A new note from a template, in this folder: the template's kind, title (without the word "template") and text
export function noteFromTemplate(t, folder = null) {
  const id = newNote({ type: t.type, folder });
  // (review) a note from a template starts with no title (its box says "Title"), unless the template's title is a
  // pattern to fill in, like {{date}}: then it's filled in
  const raw = String(t.title ?? "");
  const title = /\{\{[^}]+\}\}/.test(raw) ? fillTemplate(raw.replace(/\s*\btemplate\b\s*/i, " ").trim()) : "";
  editNote(id, { title, body: fillTemplate(t.body, { title }) });
  return id;
}
// A note saved as a template: a copy in the Templates folder (made if there's none yet)
export function saveAsTemplate(n) {
  const f = templatesFolder()?.id ?? saveFolder("Templates");
  const id = newNote({ type: n.type, folder: f });
  editNote(id, { title: n.title || "Template", body: n.body });
  return id;
}
