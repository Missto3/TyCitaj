// Lint for the app modules: catches a name that is used but not imported (it would only fail when that line runs)
// and imports that are no longer used. Run by `npm test`.
const globals = require("globals");

module.exports = [
  {
    files: ["public/js/core/**/*.js", "public/js/features/**/*.js", "public/js/app/**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.browser } },
    rules: {
      "no-undef": "error",
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
      "no-import-assign": "error",
      "no-const-assign": "error"
    }
  }
];
