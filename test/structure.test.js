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
  // The only inline script is the import map placeholder the server fills in.
  assert.doesNotMatch(index.replace('<script type="importmap">"__IMPORT_MAP__"</script>', ""), /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(index, /"\/(?:css|js)\/[^"]*\?v=\d/);
});

// The app modules in load order: the preloaded files, then the entry file.
const modules = [...index.matchAll(/<link rel="modulepreload" href="(\/js\/[^"?]+)\?v=__ASSET_VERSION__">/g)].map((match) => match[1]);
const entry = index.match(/<script type="module" src="(\/js\/[^"?]+)\?v=__ASSET_VERSION__"><\/script>/)[1];
const moduleFiles = [...modules, entry];
const moduleSource = new Map(moduleFiles.map((file) => [file, readFileSync(path.join(publicDir, file), "utf8")]));
const importsOf = (source) => [...source.matchAll(/^import (?:\{([^}]*)\} from )?"([^"]+)";/gm)].map((match) => ({
  names: match[1] === undefined ? null : match[1].split(",").map((name) => name.trim()).filter(Boolean),
  path: match[2]
}));

test("every file under core, features and app is an app module", () => {
  const files = filesIn("js", ".js").filter((name) => /^\/js\/(core|features|app)\//.test(name));
  assert.deepEqual([...moduleFiles].sort(), files.sort());
  assert.equal(entry, "/js/app/main.js");
});

test("every import names something the other module exports", () => {
  const exported = new Map([...moduleSource].map(([file, source]) =>
    [file, new Set([...source.matchAll(/^export (?:async function|function|const|let|class) ([A-Za-z_$][\w$]*)/gm)].map((match) => match[1]))]));
  const problems = [];
  for (const [file, source] of moduleSource) {
    for (const item of importsOf(source)) {
      assert.doesNotMatch(item.path, /\?/, `${file}: imports carry no version, the import map adds it`);
      const target = path.posix.join(path.posix.dirname(file), item.path);
      if (!exported.has(target)) problems.push(`${file}: ${item.path} is not an app module`);
      else for (const name of item.names || []) if (!exported.get(target).has(name)) problems.push(`${file}: ${name} is not exported by ${target}`);
    }
    assert.doesNotMatch(source, /^import .* as /m, `${file}: plain named imports only`);
  }
  assert.deepEqual(problems, []);
});

test("imports make no circle and core stays below features and app", () => {
  const imports = new Map([...moduleSource].map(([file, source]) =>
    [file, importsOf(source).map((item) => path.posix.join(path.posix.dirname(file), item.path))]));
  const upward = [...imports].flatMap(([file, targets]) => file.startsWith("/js/core/") ?
    targets.filter((target) => !target.startsWith("/js/core/")).map((target) => `${file} -> ${target}`) : []);
  assert.deepEqual(upward, [], "a core module asks for an action from core/actions.js instead");

  const done = new Set();
  const visit = (file, trail) => {
    const start = trail.indexOf(file);
    assert.equal(start, -1, `circle of imports: ${[...trail.slice(start), file].join(" -> ")}`);
    if (done.has(file)) return;
    for (const target of imports.get(file) || []) visit(target, [...trail, file]);
    done.add(file);
  };
  for (const file of imports.keys()) visit(file, []);
});

test("main.js provides every action of core/actions.js", () => {
  const offered = [...moduleSource.get("/js/core/actions.js").matchAll(/^export const (\w+) = /gm)].map((match) => match[1]);
  const provided = moduleSource.get(entry).match(/provideActions\(\{([^}]*)\}\)/)[1].split(",").map((name) => name.trim()).filter(Boolean);
  assert.deepEqual([...provided].sort(), [...offered].sort());
});

test("main.js calls the setup function of every module", () => {
  // A module does nothing when it loads; its listeners and first values are set by its setup function.
  const main = moduleSource.get(entry);
  const order = [...main.matchAll(/^  (setup[A-Z]\w*),?$/gm)].map((match) => match[1]);
  const defined = modules.flatMap((file) => [...moduleSource.get(file).matchAll(/^export function (setup[A-Z]\w*)\(\)/gm)].map((match) => match[1]));
  assert.deepEqual(order, defined, "one call per setup function, in the order of the module list in index.html");
});

test("no patch markers are left in the served files", () => {
  for (const file of ["/index.html", "/service-worker.js", ...filesIn("css", ".css"), ...filesIn("js", ".js")]) {
    assert.doesNotMatch(readFileSync(path.join(publicDir, file), "utf8"), /@@@/, file);
  }
});
