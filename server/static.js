// The app shell (asset version, import map, offline file list), legal pages, Android links.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { canUseBrandSources, rootDir } = require("./config");
const { getSession } = require("./auth");
const { appPolicy, setContentPolicy } = require("./security");

function sendCapacitorScript(req, res) {
  res.sendFile(path.join(rootDir, "node_modules", "@capacitor", "core", "dist", "capacitor.js"));
}

// Logo Martinusu je cudzia značka: vydá sa len prihláseným účtom so značkovými zdrojmi.
function guardBrandMark(req, res, next) {
  const session = getSession(req);
  if (session && canUseBrandSources(session.email)) return next();
  res.status(404).end();
}

// Zásady ochrany súkromia a podmienky: prevádzkovateľ a kontakt sa doplnia z premenných prostredia.
const legalPages = { "/privacy": "privacy.html", "/terms": "terms.html" };
async function sendLegalPage(req, res, next) {
  try {
    const template = await fs.readFile(path.join(rootDir, "legal", legalPages[req.path]), "utf8");
    const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
    const operator = escape(process.env.TYCITAJ_OPERATOR || "prevádzkovateľ aplikácie TyCitaj");
    const contact = String(process.env.TYCITAJ_CONTACT_EMAIL || "").trim();
    const contactHtml = contact ? `<a href="mailto:${escape(contact)}">${escape(contact)}</a>` : "kontakt uvedený na stránke aplikácie";
    res.type("html").send(template.replaceAll("{{OPERATOR}}", operator).replaceAll("{{CONTACT}}", contactHtml));
  } catch (error) {
    next(error);
  }
}

// Android App Links: odkazy https://<server>/s/... sa otvoria v nainštalovanej appke TyCitaj.
// Odtlačok je verejný SHA-256 certifikátu, ktorým GitHub Actions podpisuje APK.
const ANDROID_APP_CERT_SHA256 = "A2:E2:0B:0D:2E:8A:E0:CA:55:C2:2C:E0:C4:A8:F8:BB:DF:6D:39:B0:82:E5:95:34:1B:D2:51:D8:9F:74:87:F3";
function sendAssetLinks(req, res) {
  res.set("Cache-Control", "public, max-age=3600");
  res.json([{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "android_app", package_name: "eu.tyvymysli.tycitaj", sha256_cert_fingerprints: [ANDROID_APP_CERT_SHA256] }
  }]);
}

// One version for every static asset: a hash of all files in public/. index.html and service-worker.js carry the
// placeholder __ASSET_VERSION__ (and the service worker __APP_SHELL__), which is filled in here, so nobody bumps
// version numbers by hand. In production the result is computed once; in development on every request.
const publicDir = path.join(rootDir, "public");
function publicFiles(dir = publicDir) {
  return fsSync.readdirSync(dir, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name)).flatMap((entry) =>
    entry.isDirectory() ? publicFiles(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}
// /capacitor.js comes from node_modules, so its address carries the version of the installed package.
function capacitorVersion() {
  return JSON.parse(fsSync.readFileSync(path.join(rootDir, "node_modules", "@capacitor", "core", "package.json"), "utf8")).version;
}
function buildAppShell() {
  const hash = createHash("sha256");
  for (const file of publicFiles()) {
    hash.update(path.relative(publicDir, file).replaceAll("\\", "/"));
    hash.update(fsSync.readFileSync(file));
  }
  const version = hash.digest("hex").slice(0, 12);
  const page = fsSync.readFileSync(path.join(publicDir, "index.html"), "utf8").replaceAll("__ASSET_VERSION__", version)
    .replaceAll("__CAPACITOR_VERSION__", capacitorVersion());
  // Import map: modules import each other by plain path; the map sends every such import to the versioned address,
  // the same one the page preloads and the offline cache holds.
  const modules = [...page.matchAll(/<link rel="modulepreload" href="(\/js\/[^"?]+)\?v=/g)].map((match) => match[1]);
  const index = page.replace('"__IMPORT_MAP__"', JSON.stringify({ imports: Object.fromEntries(modules.map((file) => [file, `${file}?v=${version}`])) }));
  // The offline cache holds exactly what index.html loads, plus the icons and fonts.
  const assets = [...new Set([...index.matchAll(/(?:href|src)="(\/(?:css|js)\/[^"]+|\/capacitor\.js[^"]*)"/g)].map((match) => match[1]))];
  const shell = ["/", "/index.html", ...assets, "/manifest.webmanifest", "/favicon.svg", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png",
    ...publicFiles(path.join(publicDir, "fonts")).map((file) => `/fonts/${path.basename(file)}`)];
  const worker = fsSync.readFileSync(path.join(publicDir, "service-worker.js"), "utf8")
    .replaceAll("__ASSET_VERSION__", version).replace('"__APP_SHELL__"', JSON.stringify(shell));
  // The import map is the one script written in the page; the content policy allows it by this hash.
  const importMap = (index.match(/<script type="importmap">([\s\S]*?)<\/script>/) || [])[1] || "";
  return { version, index, worker, importMapHash: createHash("sha256").update(importMap).digest("base64") };
}
let appShellCache = null;
function appShell() {
  if (process.env.NODE_ENV !== "production") return buildAppShell();
  return appShellCache || (appShellCache = buildAppShell());
}
function sendIndex(req, res) {
  const shell = appShell();
  res.set("Cache-Control", "no-cache");
  setContentPolicy(res, appPolicy(shell.importMapHash));
  res.type("html").send(shell.index);
}
function sendServiceWorker(req, res) {
  res.set("Cache-Control", "no-cache");
  // A policy on the worker's own file would limit what the worker may fetch; the pages carry it.
  res.removeHeader("Content-Security-Policy");
  res.removeHeader("Content-Security-Policy-Report-Only");
  res.type("application/javascript").send(appShell().worker);
}
// An address with the current version never changes its content, so the browser may keep it for good.
function markImmutableAssets(req, res, next) {
  if (process.env.NODE_ENV === "production" && req.query.v === appShell().version) {
    res.set("Cache-Control", "public, max-age=31536000, immutable");
  }
  next();
}

module.exports = {
  guardBrandMark, legalPages, markImmutableAssets, publicDir, sendAssetLinks, sendCapacitorScript, sendIndex,
  sendLegalPage, sendServiceWorker
};
