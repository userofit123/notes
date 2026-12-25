import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Every section the Settings side lists under a page is a heading that page draws. The side also drops, at run time, a section its page isn't showing just then (SettingsPage.vue).
const page = fs.readFileSync(new URL("../src/components/app/SettingsPage.vue", import.meta.url), "utf8");
const FILES = { notes: "app/NotesSection.vue", security: "app/SecuritySection.vue", look: "app/LookSection.vue", account: "app/AccountSection.vue", backup: "app/BackupSection.vue", about: "app/AboutSection.vue" };

test("each section in the Settings side is a heading on its page", () => {
  for (const m of page.matchAll(/\{ id: "(\w+)", label: "[^"]+",[^\n]*?parts: \[([^\]]*)\]/g)) {
    const [, id, list] = m;
    const parts = [...list.matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    const src = fs.readFileSync(new URL(`../src/components/${FILES[id]}`, import.meta.url), "utf8");
    const heads = [...src.matchAll(/<h3[^>]*>([^<{]+)<\/h3>/g)].map((x) => x[1].trim());
    for (const p of parts) assert.ok(heads.includes(p), `${id}: "${p}" has no heading on its page (${heads.join(", ")})`);
  }
});
