// Lint for the app modules: catches a name that is used but not imported (it would only fail when that line runs)
// and imports that are no longer used. Run by `npm test`.
const globals = require("globals");

module.exports = [
  {
    // The server: a name used in one file of server/ and not required there fails only when that line runs.
    files: ["server.js", "bookmory.js", "server/**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "commonjs", globals: { ...globals.node } },
    rules: {
      "no-undef": "error",
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
      "no-const-assign": "error"
    }
  },
  {
    files: ["public/js/core/**/*.js", "public/js/features/**/*.js", "public/js/app/**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.browser } },
    rules: {
      "no-undef": "error",
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
      "no-import-assign": "error",
      "no-const-assign": "error"
    }
  },
  {
    // A module only declares things when it loads, so the order the modules load in does not matter.
    // Listeners, start-up calls and computed first values go into the file's setup function (called from app/main.js).
    files: ["public/js/core/**/*.js", "public/js/features/**/*.js", "public/js/app/**/*.js"],
    ignores: ["public/js/app/main.js"],
    rules: {
      "no-restricted-syntax": ["error",
        {
          selector: "Program > :statement:not(ImportDeclaration, ExportNamedDeclaration, FunctionDeclaration, VariableDeclaration, ClassDeclaration)",
          message: "Code that runs when the file loads belongs in the file's setup function."
        },
        {
          selector: ":matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator > CallExpression.init:not([callee.name='$'])",
          message: "A first value that is computed is set in the file's setup function; declare the variable with let."
        }
      ]
    }
  }
];
