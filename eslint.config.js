// Mistakes the linter can find (npm run lint, in Checks): the recommended rules for JavaScript and Vue, set to the
// app's style (long lines, several statements on one line). Not a formatter: the code's layout is left as it is.
import js from "@eslint/js";
import vue from "eslint-plugin-vue";
import globals from "globals";

export default [
  { ignores: ["dist/", "dev-dist/", "android/android/", "android/node_modules/", "desktop/node_modules/", "desktop/dist/", "desktop/build/", "android/www/", "dist-android/", "node_modules/", "test/fixtures/"] },
  js.configs.recommended,
  ...vue.configs["flat/essential"],
  {
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.browser, ...globals.node } },
    rules: {
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", varsIgnorePattern: "^_", ignoreRestSiblings: true }],
      "no-empty": ["error", { allowEmptyCatch: true }],
      "vue/multi-word-component-names": "off",
    },
  },
  { files: ["**/*.cjs"], languageOptions: { sourceType: "commonjs" } },
  // (the screens: what's flagged there (unused code, two names alike) is tidied with the screen work after 0.1.25, so
  // the two branches don't change the same lines; shown as warnings until then)
  { files: ["src/components/**/*.vue"], rules: { "no-unused-vars": "warn", "no-dupe-keys": "warn", "vue/no-dupe-keys": "warn", "vue/no-ref-as-operand": "warn", "vue/no-side-effects-in-computed-properties": "warn" } },
];
