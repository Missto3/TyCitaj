const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const path = require("node:path");

// Guards the file structure described in docs/ARCHITECTURE.md.
const publicDir = path.resolve(__dirname, "..", "public");
const index = readFileSync(path.join(publicDir, "index.html"), "utf8");

function filesIn(folder, extension) {
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
  return walk(path.join(publicDir, folder)).filter((file) => file.endsWith(extension))
    .map((file) => `/${path.relative(publicDir, file).replaceAll("\\", "/")}`);
}

test("index.html loads every stylesheet and script exactly once", () => {
  const linked = [...index.matchAll(/(?:href|src)="(\/(?:css|js)\/[^"?]+)\?v=__ASSET_VERSION__"/g)].map((match) => match[1]);
  assert.deepEqual([...linked].sort(), [...filesIn("css", ".css"), ...filesIn("js", ".js")].sort());
  assert.equal(new Set(linked).size, linked.length);
  assert.equal(linked.find((file) => file.startsWith("/css/")), "/css/tokens.css");
});

test("index.html holds markup only", () => {
  assert.doesNotMatch(index, /<style[\s>]/);
  assert.doesNotMatch(index, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(index, /"\/(?:css|js)\/[^"]*\?v=\d/);
});

test("no global name is declared in two script files", () => {
  // The scripts are classic scripts sharing one global scope: a second declaration of a function silently
  // replaces the first, and a second const or let stops the whole file from loading.
  const owners = new Map();
  const clashes = [];
  for (const file of filesIn("js", ".js").filter((name) => /^\/js\/(core|features|app)\//.test(name))) {
    const source = readFileSync(path.join(publicDir, file), "utf8");
    for (const match of source.matchAll(/^(?:async function|function|const|let|class) ([A-Za-z_$][\w$]*)/gm)) {
      if (owners.has(match[1])) clashes.push(`${match[1]}: ${owners.get(match[1])} and ${file}`);
      owners.set(match[1], file);
    }
  }
  assert.deepEqual(clashes, []);
});

test("no patch markers are left in the served files", () => {
  for (const file of ["/index.html", "/service-worker.js", ...filesIn("css", ".css"), ...filesIn("js", ".js")]) {
    assert.doesNotMatch(readFileSync(path.join(publicDir, file), "utf8"), /@@@/, file);
  }
});
