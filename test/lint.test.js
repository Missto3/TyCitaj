const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { ESLint } = require("eslint");

// A name that is used but not imported fails only when that line runs. Lint finds it without running the app.
test("app modules pass lint (no missing or unused imports)", async () => {
  const root = path.resolve(__dirname, "..");
  const results = await new ESLint({ cwd: root }).lintFiles(["public/js"]);
  const problems = results.flatMap((result) => result.messages.map((message) =>
    `${path.relative(root, result.filePath)}:${message.line} ${message.message}`));
  assert.deepEqual(problems, []);
});

test("server files pass lint (nothing used without a require, no unused require)", async () => {
  const root = path.resolve(__dirname, "..");
  const results = await new ESLint({ cwd: root }).lintFiles(["server.js", "bookmory.js", "server"]);
  const problems = results.flatMap((result) => result.messages.map((message) =>
    `${path.relative(root, result.filePath)}:${message.line} ${message.message}`));
  assert.deepEqual(problems, []);
});
