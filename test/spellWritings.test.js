import test from "node:test";
import assert from "node:assert/strict";
import { WORD } from "../src/lib/writings.js";

const words = (s) => [...s.matchAll(WORD)].map((m) => m[0]);

test("writing that no dictionary covers is no word to the spelling checker", () => {
  for (const s of ["我喜欢写笔记。", "今日はノートを書きます", "ฉันชอบเขียนบันทึก", "நான் குறிப்புகள் எழுதுகிறேன்", "আমি নোট লিখি"]) assert.deepEqual(words(s), [], s);
});
test("mixed text keeps being checked for the writings that have a dictionary", () => {
  assert.deepEqual(words("I use アプリ daily, 我用app写 ตัวอย่าง words"), ["I", "use", "daily", "app", "words"]);
  assert.deepEqual(words("don't l’eau Привет \u05e9\u05dc\u05d5\u05dd مرحبا Καλημέρα cafe\u0301 हिन्दी 한글 п’ять"), ["don't", "l’eau", "Привет", "\u05e9\u05dc\u05d5\u05dd", "مرحبا", "Καλημέρα", "cafe\u0301", "हिन्दी", "한글", "п’ять"]);
});
