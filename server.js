const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");
const express = require("express");
const { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } = require("node:crypto");
const dns = require("node:dns/promises");
const net = require("node:net");
const { BookmoryFormatError, exportBookmory, importBookmory, safeRemoteImage } = require("./bookmory");

require("dotenv").config();

const app = express();
const port = Number(process.env.PORT) || 3000;
const dataFile = path.resolve(process.env.DATA_FILE || path.join(__dirname, "data", "library.json"));
const dataDir = path.dirname(dataFile);
const allowedOwnership = new Set(["Vlastním", "Nevlastním", "Požičané"]);
const allowedStatuses = new Set(["Čítam", "Chcem čítať", "Pozastavené", "Nedočítané", "Čaká na vydanie", "Prečítané"]);
const legacyStatuses = new Map([["V očakávaní", "Čaká na vydanie"]]);
const allowedFormats = new Set(["Pevná väzba", "Mäkká väzba", "E-kniha", "Audiokniha"]);
const legacyFormats = new Map([["Papierová", "Mäkká väzba"]]);
const allowedMartinusHosts = new Set(["martinus.sk", "www.martinus.sk"]);
const sessions = new Map();
const nativeOAuthFlows = new Map();
const nativeAuthTickets = new Map();
const googleClientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
const googleClientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
const allowedGoogleEmails = [...new Set((process.env.GOOGLE_ALLOWED_EMAIL || "")
  .split(",")
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean))];
const primaryEmail = allowedGoogleEmails[0] || "";
// Martinus, Goodreads, Databáze knih a načítanie z ľubovoľného odkazu čítajú cudzie stránky, nie verejné API.
// Používajú ich len účty v BRAND_SOURCES_EMAIL (predvolene prvý povolený účet); ostatní majú Google Books a Open Library.
const brandSourceEmails = new Set((process.env.BRAND_SOURCES_EMAIL || primaryEmail)
  .split(",")
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean));

// Obálky z Martinusu a Databáze knih vidia len povolené účty a nikdy sa nezdieľajú verejne.
const brandCoverPattern = /^https:\/\/([^/]+\.)?(mrtns\.sk|databazeknih\.cz)\//;

function canUseBrandSources(email) {
  return brandSourceEmails.has(String(email || "").trim().toLowerCase());
}

// ---- Vyhľadávanie kníh pre všetky účty (rozhodnutie 21. 12. 2026) ----
// Knihu smie vyhľadať každý prihlásený účet. Názov zdroja, odkaz naň a jeho hodnotenie vidia ďalej len
// účty v BRAND_SOURCES_EMAIL. Aby sa cudzí web nezaťažoval: dopyty idú po jednom s pauzou, výsledok sa
// pamätá, bežný účet má denný limit a obálka sa stiahne raz a potom ju dáva náš server.
const coversDir = path.join(dataDir, "covers");
const coverFiles = new Map();
const coverFailures = new Map();
const coverTypes = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

async function localCover(isbn, remoteUrl) {
  const remote = String(remoteUrl || "");
  if (!brandCoverPattern.test(remote) || !googleAuthConfig) return "";
  const key = isbn13(isbn) || createHash("sha1").update(remote).digest("hex").slice(0, 20);
  const publicUrl = (name) => `${googleAuthConfig.baseUrl}/covers/${name}`;
  if (coverFiles.has(key)) return publicUrl(coverFiles.get(key));
  for (const extension of Object.values(coverTypes)) {
    try {
      await fs.access(path.join(coversDir, `${key}.${extension}`));
      coverFiles.set(key, `${key}.${extension}`);
      return publicUrl(coverFiles.get(key));
    } catch { /* súbor ešte nie je stiahnutý */ }
  }
  if (Date.now() - (coverFailures.get(remote) || 0) < 6 * 60 * 60 * 1000) return "";
  try {
    const image = await fetchPublicResource(remote, "image/*", 1500 * 1024);
    const extension = coverTypes[image.type];
    if (!extension) throw new Error(`nepodporovaný typ ${image.type}`);
    await fs.mkdir(coversDir, { recursive: true });
    await fs.writeFile(path.join(coversDir, `${key}.${extension}`), image.bytes);
    coverFiles.set(key, `${key}.${extension}`);
    return publicUrl(coverFiles.get(key));
  } catch (error) {
    if (coverFailures.size > 5000) coverFailures.clear();
    coverFailures.set(remote, Date.now());
    console.warn("Obálku sa nepodarilo stiahnuť:", error.message);
    return "";
  }
}

// Obálky z cudzieho zdroja v zozname kníh nahradí našimi kópiami (najviac 6 sťahovaní naraz).
async function localizeCovers(list) {
  const queue = (Array.isArray(list) ? list : []).filter((book) => book && typeof book === "object" && brandCoverPattern.test(String(book.cover || "")));
  const worker = async () => {
    while (queue.length) {
      const book = queue.pop();
      const local = await localCover(book.isbn, book.cover);
      if (local) book.cover = local;
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

let scrapeChain = Promise.resolve();
let lastScrapeAt = 0;
function scrapeSlot() {
  const turn = scrapeChain.then(async () => {
    const wait = lastScrapeAt + 1200 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastScrapeAt = Date.now();
  });
  scrapeChain = turn.catch(() => {});
  return turn;
}

const scrapeUse = new Map();
const scrapeDailyLimit = 150;
function scrapeAllowed(email) {
  if (canUseBrandSources(email)) return true;
  const day = new Date().toISOString().slice(0, 10);
  const use = scrapeUse.get(email);
  if (!use || use.day !== day) {
    scrapeUse.set(email, { day, count: 1 });
    return true;
  }
  use.count += 1;
  return use.count <= scrapeDailyLimit;
}

// Výsledok hľadania podľa ISBN sa pamätá: nájdená kniha deň, nenájdená tri dni.
const isbnLookups = new Map();
function cachedIsbnLookup(source, isbn) {
  const hit = isbnLookups.get(`${source}:${isbn}`);
  if (!hit) return undefined;
  if (Date.now() - hit.at > (hit.book ? 24 : 72) * 60 * 60 * 1000) return undefined;
  return hit.book;
}
function rememberIsbnLookup(source, isbn, book) {
  if (isbnLookups.size > 5000) isbnLookups.clear();
  isbnLookups.set(`${source}:${isbn}`, { at: Date.now(), book: book || null });
}

// Čo dostane appka: obálka z nášho servera, kniha sa zapíše do katalógu TyCitaj
// a bežnému účtu sa neposiela nič, z čoho je vidno zdroj.
async function publicLookupBook(req, book) {
  const brand = canUseBrandSources(req.user.email);
  const result = { ...book };
  if (brandCoverPattern.test(String(result.cover || ""))) {
    const local = await localCover(result.isbn, result.cover);
    result.cover = local || (brand ? result.cover : "");
  }
  rememberCatalogBooks([result]);
  if (!brand) for (const key of ["martinusUrl", "rating", "martinusRating", "databazeknihUrl", "ratings"]) delete result[key];
  return result;
}
let googleAuthConfig = null;

// ---- Google Drive: knižnica je u používateľa, server drží len zašifrovaný refresh token ----
const driveScope = "https://www.googleapis.com/auth/drive.file";
const tokenKey = (() => {
  const raw = (process.env.TOKEN_ENCRYPTION_KEY || "").trim();
  if (raw) return createHash("sha256").update(raw).digest();
  // Bez vlastného kľúča sa odvodí z tajomstva OAuth klienta; po jeho zmene sa treba znova prihlásiť.
  return googleClientSecret ? createHash("sha256").update(`tycitaj-drive-token:${googleClientSecret}`).digest() : null;
})();
const driveAccessTokens = new Map();
const migratedUsers = new Set();

function sealText(text) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", tokenKey, iv);
  const data = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
}

function openSealedText(sealed) {
  const [iv, tag, data] = String(sealed || "").split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", tokenKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

try {
  const baseUrl = new URL(process.env.APP_BASE_URL || "");
  const isLoopbackHttp = baseUrl.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname);
  if ((baseUrl.protocol === "https:" || isLoopbackHttp) && baseUrl.pathname === "/" &&
      !baseUrl.search && !baseUrl.hash && !baseUrl.username && !baseUrl.password &&
      googleClientId && googleClientSecret && allowedGoogleEmails.length) {
    googleAuthConfig = {
      clientId: googleClientId,
      clientSecret: googleClientSecret,
      allowedEmails: allowedGoogleEmails,
      baseUrl: baseUrl.origin,
      redirectUri: new URL("/auth/google/callback", baseUrl).toString(),
      secureCookies: baseUrl.protocol === "https:"
    };
  }
} catch {
  // Missing or invalid OAuth settings leave the login unavailable.
}

app.disable("x-powered-by");
// Export a import posielajú celú knižnicu aj s nahratými obálkami.
app.use(express.json({ limit: "40mb" }));
app.get("/capacitor.js", (req, res) => {
  res.sendFile(path.join(__dirname, "node_modules", "@capacitor", "core", "dist", "capacitor.js"));
});
// Logo Martinusu je cudzia značka: vydá sa len prihláseným účtom so značkovými zdrojmi.
// Obálky stiahnuté serverom; názov súboru je ISBN alebo odtlačok adresy, nič iné sa nevydá.
app.get("/covers/:name", (req, res) => {
  const name = String(req.params.name || "");
  if (!/^[0-9a-f]{13,20}\.(jpg|png|webp)$/.test(name)) return res.status(404).end();
  res.set("Cache-Control", "public, max-age=2592000, immutable");
  res.set("Access-Control-Allow-Origin", "*");
  res.sendFile(path.join(coversDir, name), (error) => {
    if (error && !res.headersSent) res.status(404).end();
  });
});

app.get("/images/martinus-mark.png", (req, res, next) => {
  const session = getSession(req);
  if (session && canUseBrandSources(session.email)) return next();
  res.status(404).end();
});

// Zásady ochrany súkromia a podmienky: prevádzkovateľ a kontakt sa doplnia z premenných prostredia.
const legalPages = { "/privacy": "privacy.html", "/terms": "terms.html" };
app.get(Object.keys(legalPages), async (req, res, next) => {
  try {
    const template = await fs.readFile(path.join(__dirname, "legal", legalPages[req.path]), "utf8");
    const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
    const operator = escape(process.env.TYCITAJ_OPERATOR || "prevádzkovateľ aplikácie TyCitaj");
    const contact = String(process.env.TYCITAJ_CONTACT_EMAIL || "").trim();
    const contactHtml = contact ? `<a href="mailto:${escape(contact)}">${escape(contact)}</a>` : "kontakt uvedený na stránke aplikácie";
    res.type("html").send(template.replaceAll("{{OPERATOR}}", operator).replaceAll("{{CONTACT}}", contactHtml));
  } catch (error) {
    next(error);
  }
});

// ---- Zdieľané zoznamy kníh: používateľ sám zverejní poličku ako odkaz /s/<id> ----
// Server ukladá len to, čo používateľ zdieľal (názov zoznamu, voliteľne krstné meno, knihy bez poznámok a čítania).
const sharesDir = path.join(dataDir, "shares");
// Nové zoznamy majú krátky kód (6 znakov bez zameniteľných 0/o/1/l/i), staré dlhé ID ostávajú platné.
const shareCodeAlphabet = "abcdefghjkmnpqrstuvwxyz23456789";
const shareCodePattern = /^[a-hjkmnp-z2-9]{6}$/;
const shareIdPattern = /^(?:[a-hjkmnp-z2-9]{6}|[A-Za-z0-9_-]{16,32})$/;
const escapeShareHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

// Súbor zoznamu tak, ako je uložený; pri starom dlhom ID to môže byť len odkaz { aliasOf } na nový kód.
async function readShareFile(id) {
  if (!shareIdPattern.test(String(id || ""))) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(sharesDir, `${id}.json`), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Zdieľaný zoznam sa nepodarilo načítať:", error.message);
    return null;
  }
}

async function readShare(id) {
  const share = await readShareFile(id);
  if (share && share.aliasOf) {
    const target = await readShareFile(share.aliasOf);
    return target && !target.aliasOf ? target : null;
  }
  return share;
}

// Odkaz môže byť /s/<kód>, /s/<nazov-poličky>-<kód> alebo starý /s/<dlhé ID>.
async function resolveShare(token) {
  const raw = String(token || "").slice(0, 200);
  const direct = await readShare(raw);
  if (direct) return direct;
  const match = raw.match(/-([a-hjkmnp-z2-9]{6})$/);
  return match ? readShare(match[1]) : null;
}

async function newShareCode() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const bytes = randomBytes(6);
    const code = [...bytes].map((byte) => shareCodeAlphabet[byte % shareCodeAlphabet.length]).join("");
    try {
      await fs.access(path.join(sharesDir, `${code}.json`));
    } catch {
      return code;
    }
  }
  throw new Error("Nepodarilo sa vytvoriť kód zdieľaného zoznamu.");
}

async function writeShareFile(id, data) {
  await fs.mkdir(sharesDir, { recursive: true });
  const target = path.join(sharesDir, `${id}.json`);
  const temporaryFile = `${target}.${randomUUID()}.tmp`;
  await fs.writeFile(temporaryFile, `${JSON.stringify(data)}\n`, "utf8");
  await fs.rename(temporaryFile, target);
}

// Starý zoznam s dlhým ID dostane krátky kód. Starý súbor ostane ako odkaz, aby fungovali
// už poslané odkazy aj poličky príjemcov, ktoré odoberajú zmeny.
async function migrateShareToCode(share) {
  if (shareCodePattern.test(share.id)) return share;
  const code = await newShareCode();
  const migrated = { ...share, id: code, previousIds: [...new Set([...(share.previousIds || []), share.id])] };
  await writeShareFile(code, migrated);
  await writeShareFile(share.id, { aliasOf: code });
  return migrated;
}

function publicShareBooks(list) {
  return (Array.isArray(list) ? list : []).slice(0, 1000).flatMap((book) => {
    if (!book || typeof book !== "object") return [];
    const title = String(book.title || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!title) return [];
    const cover = String(book.cover || "");
    return [{
      title,
      author: String(book.author || "").replace(/\s+/g, " ").trim().slice(0, 300),
      isbn: isbn13(book.isbn) || "",
      totalPages: Number(book.totalPages) > 0 ? Math.min(100000, Math.round(Number(book.totalPages))) : 0,
      genres: (Array.isArray(book.genres) ? book.genres : []).map((genre) => String(genre).trim().slice(0, 60)).filter(Boolean).slice(0, 5),
      // Verejne len obálky z voľných katalógov; obálky z Martinusu a nahrané fotky sa nezdieľajú.
      cover: /^https:\/\//.test(cover) && !brandCoverPattern.test(cover) ? cover.slice(0, 1000) : ""
    }];
  });
}

// Názov poličky v odkaze (/s/<nazov>-<kód>) je len pre čitateľnosť, zoznam sa hľadá podľa kódu na konci.
function shareSlug(title) {
  return String(title || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "");
}

function shareUrl(share) {
  const slug = shareSlug(share.title);
  if (!shareCodePattern.test(share.id)) return `/s/${share.id}${slug ? `/${slug}` : ""}`;
  return `/s/${slug ? `${slug}-` : ""}${share.id}`;
}

app.get(["/s/:id", "/s/:id/:slug"], async (req, res, next) => {
  try {
    const share = await resolveShare(req.params.id);
    const template = await fs.readFile(path.join(__dirname, "legal", "share.html"), "utf8");
    if (!share) {
      // Aj neexistujúci odkaz dostane stránku vo vzhľade appky s cestou späť, nie holý text.
      res.set("Cache-Control", "no-store");
      return res.status(404).type("html").send(template
        .replace(/<a class="share-button"[^>]*>[^<]*<\/a>/, () => '<a class="share-button" href="/">Otvoriť TyCitaj</a>')
        .replace(/<p class="muted">[^<]*<\/p>/, "")
        .replaceAll("{{TITLE}}", "Zoznam sa nenašiel")
        .replaceAll("{{OWNER}}", "Zdieľaný zoznam neexistuje alebo ho autor prestal zdieľať.")
        .replaceAll("{{ID}}", encodeURIComponent(req.params.id))
        .replace("{{BOOKS}}", ""));
    }
    // Knihy ako na poličke v appke: obálky v mriežke, bez obálky farebná obálka s názvom.
    const booksHtml = share.books.length ? `<ul class="share-grid">${share.books.map((book, index) => {
      const cover = book.cover
        ? `<img src="${escapeShareHtml(book.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
        : `<span class="share-cover-text"><b>${escapeShareHtml(book.title)}</b>${book.author ? `<i>${escapeShareHtml(book.author)}</i>` : ""}</span>`;
      const meta = [book.author, book.totalPages ? `${book.totalPages} strán` : ""].filter(Boolean).join(" · ");
      return `<li class="share-book"><span class="share-cover${book.cover ? "" : ` is-blank tone-${index % 4}`}">${cover}</span><strong>${escapeShareHtml(book.title)}</strong>${meta ? `<small>${escapeShareHtml(meta)}</small>` : ""}</li>`;
    }).join("")}</ul>` : '<p class="share-empty">Zoznam je zatiaľ prázdny.</p>';
    const count = share.books.length;
    const owner = share.ownerName ? `Zdieľa ${share.ownerName} · ${count} ${count === 1 ? "kniha" : count >= 2 && count <= 4 ? "knihy" : "kníh"}` : `${count} ${count === 1 ? "kniha" : count >= 2 && count <= 4 ? "knihy" : "kníh"}`;
    res.set("Cache-Control", "no-store");
    res.type("html").send(template
      .replaceAll("{{TITLE}}", escapeShareHtml(share.title))
      .replaceAll("{{OWNER}}", escapeShareHtml(owner))
      .replaceAll("{{ID}}", encodeURIComponent(share.id))
      .replace("{{BOOKS}}", () => booksHtml));
  } catch (error) {
    next(error);
  }
});

// Android App Links: odkazy https://<server>/s/... sa otvoria v nainštalovanej appke TyCitaj.
// Odtlačok je verejný SHA-256 certifikátu, ktorým GitHub Actions podpisuje APK.
const ANDROID_APP_CERT_SHA256 = "A2:E2:0B:0D:2E:8A:E0:CA:55:C2:2C:E0:C4:A8:F8:BB:DF:6D:39:B0:82:E5:95:34:1B:D2:51:D8:9F:74:87:F3";
app.get("/.well-known/assetlinks.json", (req, res) => {
  res.set("Cache-Control", "public, max-age=3600");
  res.json([{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "android_app", package_name: "eu.tyvymysli.tycitaj", sha256_cert_fingerprints: [ANDROID_APP_CERT_SHA256] }
  }]);
});

// One version for every static asset: a hash of all files in public/. index.html and service-worker.js carry the
// placeholder __ASSET_VERSION__ (and the service worker __APP_SHELL__), which is filled in here, so nobody bumps
// version numbers by hand. In production the result is computed once; in development on every request.
const publicDir = path.join(__dirname, "public");
function publicFiles(dir = publicDir) {
  return fsSync.readdirSync(dir, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name)).flatMap((entry) =>
    entry.isDirectory() ? publicFiles(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}
function buildAppShell() {
  const hash = createHash("sha256");
  for (const file of publicFiles()) {
    hash.update(path.relative(publicDir, file).replaceAll("\\", "/"));
    hash.update(fsSync.readFileSync(file));
  }
  const version = hash.digest("hex").slice(0, 12);
  const page = fsSync.readFileSync(path.join(publicDir, "index.html"), "utf8").replaceAll("__ASSET_VERSION__", version);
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
  return { version, index, worker };
}
let appShellCache = null;
function appShell() {
  if (process.env.NODE_ENV !== "production") return buildAppShell();
  return appShellCache || (appShellCache = buildAppShell());
}
app.get(["/", "/index.html"], (req, res) => {
  res.set("Cache-Control", "no-cache");
  res.type("html").send(appShell().index);
});
app.get("/service-worker.js", (req, res) => {
  res.set("Cache-Control", "no-cache");
  res.type("application/javascript").send(appShell().worker);
});
// An address with the current version never changes its content, so the browser may keep it for good.
app.use(["/css", "/js"], (req, res, next) => {
  if (process.env.NODE_ENV === "production" && req.query.v === appShell().version) {
    res.set("Cache-Control", "public, max-age=31536000, immutable");
  }
  next();
});
app.use(express.static(publicDir));

let writeQueue = Promise.resolve();
const legacyMigrations = new Map();

function cookieValue(req, name) {
  const prefix = `${name}=`;
  const cookie = (req.headers.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
  if (!cookie) return "";
  try {
    return decodeURIComponent(cookie.slice(prefix.length));
  } catch {
    return "";
  }
}

function setCookie(res, name, value, maxAge) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (googleAuthConfig && googleAuthConfig.secureCookies) parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}

function getSession(req) {
  const id = cookieValue(req, "tycitaj_session");
  const session = id && sessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(id);
    return null;
  }
  return { id, ...session };
}

function cleanupNativeAuth() {
  const now = Date.now();
  for (const [state, flow] of nativeOAuthFlows) {
    if (flow.expiresAt <= now) nativeOAuthFlows.delete(state);
  }
  for (const [ticket, pending] of nativeAuthTickets) {
    if (pending.expiresAt <= now) {
      nativeAuthTickets.delete(ticket);
      sessions.delete(pending.sessionId);
    }
  }
}

function isBase64Url(value, minLength, maxLength) {
  return typeof value === "string" &&
    value.length >= minLength &&
    value.length <= maxLength &&
    /^[A-Za-z0-9_-]+$/.test(value);
}

function redirectNativeAuth(res, state, values = {}) {
  const target = new URL("tycitaj://auth");
  target.searchParams.set("state", state);
  for (const [key, value] of Object.entries(values)) target.searchParams.set(key, value);
  return res.redirect(target.toString());
}

app.get("/api/auth/status", (req, res) => {
  const session = getSession(req);
  res.json({
    configured: Boolean(googleAuthConfig),
    baseUrl: googleAuthConfig ? googleAuthConfig.baseUrl : null,
    authenticated: Boolean(session),
    user: session ? { email: session.email, name: session.name, picture: session.picture } : null,
    features: session ? { brandSources: canUseBrandSources(session.email), lookup: true, drive: Boolean(tokenKey) } : null
  });
});

app.get("/auth/google", (req, res) => {
  if (!googleAuthConfig) {
    return res.status(503).send("Google OAuth nie je nastavený. Pozri README.md.");
  }
  cleanupNativeAuth();
  const isNative = req.query.native === "1";
  const appState = String(req.query.state || "");
  const codeChallenge = String(req.query.code_challenge || "");
  if (isNative && (!isBase64Url(appState, 20, 128) || !isBase64Url(codeChallenge, 43, 43))) {
    return res.status(400).send("Android prihlásenie nemá platný bezpečnostný kód.");
  }
  const state = randomBytes(32).toString("base64url");
  if (isNative) {
    nativeOAuthFlows.set(state, {
      appState,
      codeChallenge,
      expiresAt: Date.now() + 10 * 60 * 1000
    });
    setCookie(res, "tycitaj_oauth_native_state", appState, 600);
  } else {
    setCookie(res, "tycitaj_oauth_native_state", "", 0);
  }
  setCookie(res, "tycitaj_oauth_state", state, 600);
  const params = new URLSearchParams({
    client_id: googleAuthConfig.clientId,
    redirect_uri: googleAuthConfig.redirectUri,
    response_type: "code",
    scope: `openid email profile ${driveScope}`,
    access_type: "offline",
    state,
    // consent=1: Google znova vydá refresh token (napr. po odobratí prístupu k Drive).
    prompt: req.query.consent === "1" ? "consent select_account" : "select_account"
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

app.get("/auth/google/callback", async (req, res) => {
  cleanupNativeAuth();
  const appStateCookie = cookieValue(req, "tycitaj_oauth_native_state");
  const oauthState = String(req.query.state || "");
  const nativeFlow = nativeOAuthFlows.get(oauthState) || null;
  const stateCookie = cookieValue(req, "tycitaj_oauth_state");
  setCookie(res, "tycitaj_oauth_native_state", "", 0);
  setCookie(res, "tycitaj_oauth_state", "", 0);
  if (!googleAuthConfig || !oauthState || oauthState !== stateCookie) {
    if (isBase64Url(appStateCookie, 20, 128)) {
      return redirectNativeAuth(res, appStateCookie, { error: "failed" });
    }
    return res.redirect("/?auth=failed");
  }
  if (appStateCookie) {
    nativeOAuthFlows.delete(oauthState);
    if (!nativeFlow || nativeFlow.appState !== appStateCookie || nativeFlow.expiresAt <= Date.now()) {
      return redirectNativeAuth(res, appStateCookie, { error: "failed" });
    }
  }
  if (req.query.error) {
    return nativeFlow ?
      redirectNativeAuth(res, nativeFlow.appState, { error: "cancelled" }) :
      res.redirect("/?auth=cancelled");
  }
  if (!req.query.code) {
    return nativeFlow ?
      redirectNativeAuth(res, nativeFlow.appState, { error: "failed" }) :
      res.redirect("/?auth=failed");
  }

  try {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: String(req.query.code),
        client_id: googleAuthConfig.clientId,
        client_secret: googleAuthConfig.clientSecret,
        redirect_uri: googleAuthConfig.redirectUri,
        grant_type: "authorization_code"
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!tokenResponse.ok) throw new Error(`Google token endpoint returned HTTP ${tokenResponse.status}.`);
    const token = await tokenResponse.json();
    if (typeof token.access_token !== "string") throw new Error("Google did not return an access token.");

    const userResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(10000)
    });
    if (!userResponse.ok) throw new Error(`Google userinfo endpoint returned HTTP ${userResponse.status}.`);
    const user = await userResponse.json();
    const email = String(user.email || "").trim().toLowerCase();
    if (user.email_verified !== true || !googleAuthConfig.allowedEmails.includes(email)) {
      if (nativeFlow) return redirectNativeAuth(res, nativeFlow.appState, { error: "not-allowed" });
      return res.redirect("/?auth=not-allowed");
    }

    const driveGranted = String(token.scope || "").split(" ").includes(driveScope);
    if (driveGranted && tokenKey) {
      if (typeof token.refresh_token === "string" && token.refresh_token) {
        const account = await readDriveAccount(email);
        await writeDriveAccount(email, { ...account, refreshToken: sealText(token.refresh_token), grantedAt: new Date().toISOString() });
      }
      driveAccessTokens.set(email, { token: token.access_token, expiresAt: Date.now() + (Number(token.expires_in) || 3600) * 1000 });
    }

    for (const [id, session] of sessions) {
      if (session.expiresAt <= Date.now()) sessions.delete(id);
    }
    const sessionId = randomBytes(32).toString("base64url");
    sessions.set(sessionId, {
      email,
      name: String(user.name || email).slice(0, 200),
      picture: typeof user.picture === "string" && user.picture.startsWith("https://") ? user.picture : "",
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000
    });
    if (nativeFlow) {
      const ticket = randomBytes(32).toString("base64url");
      nativeAuthTickets.set(ticket, {
        sessionId,
        codeChallenge: nativeFlow.codeChallenge,
        expiresAt: Date.now() + 2 * 60 * 1000
      });
      return redirectNativeAuth(res, nativeFlow.appState, { ticket });
    }
    setCookie(res, "tycitaj_session", sessionId, 7 * 24 * 60 * 60);
    res.redirect("/");
  } catch (error) {
    console.error("Google OAuth callback failed:", error.message);
    if (nativeFlow) return redirectNativeAuth(res, nativeFlow.appState, { error: "failed" });
    res.redirect("/?auth=failed");
  }
});

app.post("/api/auth/native/exchange", (req, res) => {
  if (!googleAuthConfig) {
    return res.status(503).json({ error: "Google OAuth nie je nastavený. Postup nájdeš v README.md." });
  }
  let origin;
  try {
    origin = new URL(req.get("origin") || "").origin;
  } catch {
    return res.status(403).json({ error: "Požiadavka nemá platný pôvod." });
  }
  if (origin !== googleAuthConfig.baseUrl) {
    return res.status(403).json({ error: "Požiadavka prišla z nepovolenej stránky." });
  }

  const ticket = String(req.body && req.body.ticket || "");
  const verifier = String(req.body && req.body.verifier || "");
  if (!isBase64Url(ticket, 43, 43) || !isBase64Url(verifier, 43, 128)) {
    return res.status(400).json({ error: "Android prihlásenie nemá platný bezpečnostný kód." });
  }
  const pending = nativeAuthTickets.get(ticket);
  if (!pending || pending.expiresAt <= Date.now()) {
    nativeAuthTickets.delete(ticket);
    return res.status(401).json({ error: "Platnosť Android prihlásenia vypršala. Prihlás sa znova." });
  }
  const actualChallenge = createHash("sha256").update(verifier).digest("base64url");
  const actualBytes = Buffer.from(actualChallenge);
  const expectedBytes = Buffer.from(pending.codeChallenge);
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) {
    return res.status(401).json({ error: "Android prihlásenie sa nepodarilo overiť." });
  }

  const session = sessions.get(pending.sessionId);
  nativeAuthTickets.delete(ticket);
  if (!session || session.expiresAt <= Date.now()) {
    return res.status(401).json({ error: "Platnosť prihlásenia vypršala. Prihlás sa znova." });
  }
  setCookie(res, "tycitaj_session", pending.sessionId, 7 * 24 * 60 * 60);
  res.json({ authenticated: true });
});

app.use("/api", (req, res, next) => {
  if (!googleAuthConfig) {
    return res.status(503).json({ error: "Google OAuth nie je nastavený. Postup nájdeš v README.md." });
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    let origin;
    try {
      origin = new URL(req.get("origin") || "").origin;
    } catch {
      return res.status(403).json({ error: "Požiadavka nemá platný pôvod." });
    }
    if (origin !== googleAuthConfig.baseUrl) {
      return res.status(403).json({ error: "Požiadavka prišla z nepovolenej stránky." });
    }
  }
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: "Prihlás sa cez Google." });
  req.user = session;
  next();
});

// Hľadanie na cudzích stránkach smie každý účet, bežný účet len do denného limitu.
const scrapeRoutes = new Set(["/api/lookup/martinus", "/api/lookup/martinus-search", "/api/lookup/martinus-isbn", "/api/lookup/databazeknih-isbn"]);
app.use("/api", (req, res, next) => {
  if (scrapeRoutes.has(req.originalUrl.split("?")[0]) && !scrapeAllowed(req.user.email)) {
    return res.status(429).json({ error: "Dnes si už vyhľadal veľa kníh. Skús to zajtra alebo doplň údaje manuálne." });
  }
  next();
});

app.post("/api/auth/logout", (req, res) => {
  sessions.delete(req.user.id);
  driveAccessTokens.delete(req.user.email);
  setCookie(res, "tycitaj_session", "", 0);
  res.json({ ok: true });
});

function userDriveFile(email) {
  return path.join(path.dirname(userLibraryFile(email)), "google-drive.json");
}

async function readDriveAccount(email) {
  try {
    return JSON.parse(await fs.readFile(userDriveFile(email), "utf8")) || {};
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Údaje o prepojení s Google Drive sa nepodarilo načítať:", error.message);
    return {};
  }
}

async function writeDriveAccount(email, record) {
  const filePath = userDriveFile(email);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryFile = `${filePath}.${randomUUID()}.tmp`;
  await fs.writeFile(temporaryFile, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
  await fs.rename(temporaryFile, filePath);
}

async function isMigratedToDrive(email) {
  if (migratedUsers.has(email)) return true;
  const account = await readDriveAccount(email);
  if (!account.migratedAt) return false;
  migratedUsers.add(email);
  return true;
}

// Krátkodobý prístup k Drive pre appku. Server knižnicu nevidí: appka ju číta a zapisuje na Drive sama.
app.get("/api/drive/token", async (req, res, next) => {
  try {
    const email = req.user.email;
    const cached = driveAccessTokens.get(email);
    if (cached && cached.expiresAt - 120000 > Date.now()) {
      return res.json({ accessToken: cached.token, expiresAt: cached.expiresAt, serverTime: Date.now() });
    }
    const reauth = () => res.status(401).json({ error: "Povoľ TyCitaj prístup k tvojmu Google Drive.", reauth: true });
    const account = await readDriveAccount(email);
    if (!tokenKey || !account.refreshToken) return reauth();
    let refreshToken;
    try {
      refreshToken = openSealedText(account.refreshToken);
    } catch {
      return reauth();
    }
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: googleAuthConfig.clientId,
        client_secret: googleAuthConfig.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token"
      }),
      signal: AbortSignal.timeout(10000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (result.error === "invalid_grant") {
        await writeDriveAccount(email, { ...account, refreshToken: "" });
        return reauth();
      }
      throw new Error(`Google token endpoint returned HTTP ${response.status}.`);
    }
    if (result.scope && !String(result.scope).split(" ").includes(driveScope)) return reauth();
    const entry = { token: result.access_token, expiresAt: Date.now() + (Number(result.expires_in) || 3600) * 1000 };
    driveAccessTokens.set(email, entry);
    res.json({ accessToken: entry.token, expiresAt: entry.expiresAt, serverTime: Date.now() });
  } catch (error) {
    next(error);
  }
});

// Knižnica uložená na serveri pred presunom na Drive: appka si ju raz prevezme a potom ju server zmaže.
app.get("/api/legacy-library", async (req, res, next) => {
  try {
    if (await isMigratedToDrive(req.user.email)) return res.json({ migrated: true, books: [] });
    const data = await readLibrary(req.user.email);
    // Knihy s rovnakým ID by sa v appke zliali do jednej; každá dostane vlastné ID.
    res.json({ migrated: false, books: withUniqueBookIds(data.books).books, shelves: normalizeShelves(data.shelves), timer: await readTimerState(req.user.email) });
  } catch (error) {
    next(error);
  }
});

// Záloha knižnice, ktorá ostala na serveri po presune na Drive (library-pred-drive-*.json).
// Appka z nej obnoví knihy, ktoré pri presune zmizli (zlúčenie kníh s rovnakým ID).
app.get("/api/legacy-library/backup", async (req, res, next) => {
  try {
    const email = req.user.email;
    const candidates = [];
    const collect = async (dir, prefix) => {
      let files;
      try {
        files = await fs.readdir(dir);
      } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
      }
      for (const file of files) {
        if (file.startsWith(`${prefix}-pred-drive-`) && file.endsWith(".json")) candidates.push(path.join(dir, file));
      }
    };
    await collect(path.dirname(userLibraryFile(email)), "library");
    if (String(email).trim().toLowerCase() === primaryEmail) await collect(path.dirname(dataFile), path.basename(dataFile, ".json"));
    const lists = [];
    for (const file of candidates.sort().reverse().slice(0, 3)) {
      try {
        lists.push((await readLibraryFile(file)).books);
      } catch (error) {
        console.warn("Zálohu knižnice sa nepodarilo prečítať:", path.basename(file), error.message);
      }
    }
    res.json({ lists });
  } catch (error) {
    next(error);
  }
});

app.post("/api/legacy-library/done", async (req, res, next) => {
  try {
    const email = req.user.email;
    await serializedWrite(async () => {
      const account = await readDriveAccount(email);
      await writeDriveAccount(email, { ...account, migratedAt: account.migratedAt || new Date().toISOString() });
      migratedUsers.add(email);
      // Podľa plánu presunu: pôvodná knižnica sa nemaže hneď, ostane ako záloha mimo appky,
      // kým presun nebude potvrdený; potom ju správca zmaže (súbory library-pred-drive-*.json).
      const stamp = new Date().toISOString().slice(0, 10);
      const keep = async (file) => {
        try {
          await fs.rename(file, path.join(path.dirname(file), `${path.basename(file, ".json")}-pred-drive-${stamp}.json`));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      };
      await keep(userLibraryFile(email));
      await keep(userTimerFile(email));
      if (String(email).trim().toLowerCase() === primaryEmail) await keep(dataFile);
      timerStates.delete(email);
    });
    console.log("Knižnica používateľa bola presunutá na jeho Google Drive; serverová kópia ostala ako záloha.");
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Po presune na Drive server knižnicu nemá; staršia appka dostane jasnú hlášku namiesto prázdnej knižnice.
app.use(["/api/books", "/api/shelves", "/api/timer", "/api/import", "/api/export"], async (req, res, next) => {
  try {
    if (req.originalUrl.startsWith("/api/import/preview")) return next();
    if (await isMigratedToDrive(req.user.email)) {
      return res.status(410).json({ error: "Knižnica je uložená na tvojom Google Drive. Aktualizuj appku TyCitaj." });
    }
    next();
  } catch (error) {
    next(error);
  }
});

function shareOwner(email) {
  return createHash("sha256").update(`tycitaj-share:${String(email).trim().toLowerCase()}`).digest("hex");
}

async function listOwnShares(email) {
  const owner = shareOwner(email);
  let files = [];
  try {
    files = await fs.readdir(sharesDir);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const shares = await Promise.all(files.filter((file) => file.endsWith(".json")).map((file) => readShareFile(file.slice(0, -5))));
  return shares.filter((share) => share && !share.aliasOf && share.owner === owner);
}

const shareSummary = (share) => ({ id: share.id, shelfKey: share.shelfKey, title: share.title, count: share.books.length, showName: Boolean(share.ownerName), updatedAt: share.updatedAt, url: shareUrl(share) });

app.get("/api/shares", async (req, res, next) => {
  try {
    // Staré zoznamy s dlhým ID sa pri prvom otvorení prevedú na krátky odkaz.
    const shares = await serializedWrite(async () => {
      const own = await listOwnShares(req.user.email);
      const result = [];
      for (const share of own) result.push(await migrateShareToCode(share));
      return result;
    });
    res.json({ shares: shares.map(shareSummary) });
  } catch (error) {
    next(error);
  }
});

// Vytvorí alebo aktualizuje zdieľanie jednej poličky (jedna polička = jeden odkaz).
app.post("/api/shares", async (req, res, next) => {
  try {
    const body = req.body || {};
    const shelfKey = String(body.shelfKey || "").slice(0, 120);
    const title = String(body.title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!shelfKey || !title) return res.status(400).json({ error: "Chýba názov zdieľaného zoznamu." });
    // Obálky z cudzieho zdroja sa do zdieľaného zoznamu dostanú ako naše kópie.
    await localizeCovers(body.books);
    const result = await serializedWrite(async () => {
      const own = await listOwnShares(req.user.email);
      // shareId: existujúci zdieľaný zoznam sa prepojí s inou poličkou (obnovená polička) a odkaz ostane rovnaký.
      const existing = body.shareId ? own.find((share) => share.id === String(body.shareId)) : own.find((share) => share.shelfKey === shelfKey);
      if (!existing && own.length >= 100) return { error: "Zdieľať môžeš najviac 100 zoznamov." };
      const now = new Date().toISOString();
      const firstName = String(req.user.name || "").trim().split(/\s+/)[0];
      // Prezývka z profilu v aplikácii; bez nej krstné meno z Google účtu.
      const chosenName = String(body.ownerName || "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
      const base = existing ? await migrateShareToCode(existing) : null;
      const share = {
        id: base ? base.id : await newShareCode(),
        ...(base && base.previousIds ? { previousIds: base.previousIds } : {}),
        owner: shareOwner(req.user.email),
        shelfKey,
        title,
        ownerName: !body.showName ? "" : chosenName || (firstName && !firstName.includes("@") ? firstName.slice(0, 40) : ""),
        books: publicShareBooks(body.books),
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now
      };
      await writeShareFile(share.id, share);
      return { share };
    });
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(shareSummary(result.share));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/shares/:id", async (req, res, next) => {
  try {
    const share = await readShare(req.params.id);
    if (!share || share.owner !== shareOwner(req.user.email)) return res.status(404).json({ error: "Zdieľaný zoznam sa nenašiel." });
    for (const id of [share.id, ...(share.previousIds || [])]) {
      if (shareIdPattern.test(String(id))) await fs.rm(path.join(sharesDir, `${id}.json`), { force: true });
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Prihlásený používateľ si otvorí cudzí zdieľaný zoznam a môže si knihy pridať.
app.get("/api/shares/:id", async (req, res, next) => {
  try {
    const share = await resolveShare(req.params.id);
    if (!share) return res.status(404).json({ error: "Zdieľaný zoznam neexistuje alebo ho autor prestal zdieľať." });
    const mine = share.owner === shareOwner(req.user.email);
    res.json({
      id: share.id,
      previousIds: share.previousIds || [],
      title: share.title,
      ownerName: share.ownerName,
      books: share.books,
      mine,
      ...(mine ? { shelfKey: share.shelfKey, showName: Boolean(share.ownerName) } : {})
    });
  } catch (error) {
    next(error);
  }
});

// Spoločný katalóg: appka posiela len bibliografické údaje kníh (ISBN, názov, autor, strany, obálka, žánre).
app.post("/api/catalog/books", (req, res) => {
  const list = Array.isArray(req.body && req.body.books) ? req.body.books.slice(0, 3000) : [];
  rememberCatalogBooks(list.filter((book) => book && typeof book === "object" && !Array.isArray(book)));
  res.json({ ok: true });
});

function booksFromRequest(list) {
  return (Array.isArray(list) ? list : []).slice(0, 5000).flatMap((book) => {
    try {
      return [normalizeBook(book, book)];
    } catch {
      return [];
    }
  });
}

// Export do CSV a ZIP bez ukladania: appka pošle svoje knihy a dostane súbor.
app.post("/api/files/export", async (req, res, next) => {
  try {
    const format = req.body && req.body.format;
    const list = booksFromRequest(req.body && req.body.books);
    if (format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.csv"');
      return res.send(exportCsv(list));
    }
    if (format === "zip") {
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.zip"');
      return res.send(await exportBookmory(list));
    }
    res.status(400).json({ error: "Vyber formát CSV alebo ZIP." });
  } catch (error) {
    next(error);
  }
});

// Záloha z Bookmory sa rozbalí na serveri a knihy sa vrátia appke; nič sa neukladá.
app.post("/api/files/import", async (req, res, next) => {
  try {
    if (!req.body || req.body.format !== "bookmory") return res.status(400).json({ error: "Podporovaný je iba súbor Bookmory." });
    const imported = await importBookmory(decodeBookmoryUpload(req.body.file));
    const { books: list, duplicates } = resolveImportDuplicates(imported.map((book) => normalizeBook(book, book)));
    res.json({ books: list, duplicates });
  } catch (error) {
    if (error instanceof BookmoryFormatError) return res.status(400).json({ error: error.message });
    next(error);
  }
});

function userLibraryFile(email) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!normalizedEmail) throw new Error("Pri používateľskej knižnici chýba e-mailová adresa.");
  const userId = createHash("sha256").update(normalizedEmail).digest("hex");
  return path.join(dataDir, "users", userId, "library.json");
}

async function readLibraryFile(filePath) {
  const contents = await fs.readFile(filePath, "utf8");
  const data = JSON.parse(contents);
  if (!data || !Array.isArray(data.books)) {
    throw new Error("Súbor knižnice nemá očakávaný formát.");
  }
  return data;
}

async function readLibrary(email) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const filePath = userLibraryFile(normalizedEmail);
  try {
    return await readLibraryFile(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  if (normalizedEmail !== primaryEmail) return { version: 1, books: [] };

  let migration = legacyMigrations.get(filePath);
  if (!migration) {
    migration = (async () => {
      try {
        return await readLibraryFile(filePath);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }

      let legacy;
      try {
        legacy = await readLibraryFile(dataFile);
      } catch (error) {
        if (error.code === "ENOENT") return { version: 1, books: [] };
        throw error;
      }
      await writeLibraryFile(legacy, filePath);
      return legacy;
    })();
    legacyMigrations.set(filePath, migration);
  }

  try {
    return await migration;
  } finally {
    if (legacyMigrations.get(filePath) === migration) legacyMigrations.delete(filePath);
  }
}

async function writeLibraryFile(data, filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });

  try {
    await fs.access(filePath);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await fs.copyFile(filePath, `${filePath}.${stamp}.bak`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const temporaryFile = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporaryFile, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    await fs.rename(temporaryFile, filePath);
  } catch (error) {
    await fs.rm(temporaryFile, { force: true });
    throw error;
  }
}

async function writeLibrary(data, email) {
  await writeLibraryFile(data, userLibraryFile(email));
  rememberCatalogBooks(data.books);
}

// Spoločný katalóg kníh TyCitaj: bibliografické údaje podľa ISBN (názov, autor, strany, obálka, žánre).
// Napĺňa sa z kníh, ktoré používatelia uložia, a z odpovedí Google Books, aby sa tá istá kniha
// nemusela hľadať na webe znova. Neobsahuje nič osobné: stav čítania, poznámky, hodnotenia ani výpožičky.
const catalogFile = path.join(dataDir, "catalog.json");
let catalogBooks = new Map();
let catalogSaveTimer = null;

function catalogEntryFromBook(book) {
  const isbn = isbn13(book && book.isbn);
  const title = String((book && book.title) || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!isbn || !title) return null;
  const cover = typeof book.cover === "string" && /^https:\/\//.test(book.cover) && book.cover.length <= 1000 ? book.cover : "";
  const genres = (Array.isArray(book.genres) ? book.genres : String(book.genres || "").split(","))
    .map((genre) => String(genre).trim()).filter((genre) => genre && genre.length <= 40).slice(0, 5);
  return {
    isbn,
    title,
    author: String(book.author || "").replace(/\s+/g, " ").trim().slice(0, 300),
    totalPages: Number(book.totalPages) > 0 && Number(book.totalPages) < 20000 ? Math.round(Number(book.totalPages)) : 0,
    cover,
    genres
  };
}

function rememberCatalogBooks(list) {
  let changed = false;
  for (const book of Array.isArray(list) ? list : []) {
    const entry = catalogEntryFromBook(book);
    if (!entry) continue;
    const existing = catalogBooks.get(entry.isbn);
    if (!existing) {
      catalogBooks.set(entry.isbn, { ...entry, updatedAt: new Date().toISOString() });
      changed = true;
      continue;
    }
    // Doplní len to, čo v katalógu chýba; prvý záznam sa neprepisuje.
    const merged = { ...existing };
    for (const key of ["author", "totalPages", "cover"]) if (!merged[key] && entry[key]) merged[key] = entry[key];
    if (!merged.genres.length && entry.genres.length) merged.genres = entry.genres;
    if (JSON.stringify(merged) !== JSON.stringify(existing)) {
      merged.updatedAt = new Date().toISOString();
      catalogBooks.set(entry.isbn, merged);
      changed = true;
    }
  }
  if (changed) scheduleCatalogSave();
}

function scheduleCatalogSave() {
  clearTimeout(catalogSaveTimer);
  catalogSaveTimer = setTimeout(async () => {
    const temporaryFile = `${catalogFile}.${randomUUID()}.tmp`;
    try {
      await fs.mkdir(path.dirname(catalogFile), { recursive: true });
      const books = Object.fromEntries([...catalogBooks.entries()].sort(([left], [right]) => left.localeCompare(right)));
      await fs.writeFile(temporaryFile, `${JSON.stringify({ version: 1, books }, null, 2)}\n`, "utf8");
      await fs.rename(temporaryFile, catalogFile);
    } catch (error) {
      await fs.rm(temporaryFile, { force: true }).catch(() => {});
      console.error("Katalóg kníh sa nepodarilo uložiť:", error.message);
    }
  }, 2000);
}

// Pri štarte načíta katalóg a doplní ho knihami, ktoré už sú v knižniciach používateľov.
async function loadCatalog() {
  try {
    const data = JSON.parse(await fs.readFile(catalogFile, "utf8"));
    for (const [isbn, entry] of Object.entries((data && data.books) || {})) {
      if (isbn13(isbn) === isbn && entry && entry.title) catalogBooks.set(isbn, { ...entry, isbn, genres: Array.isArray(entry.genres) ? entry.genres : [] });
    }
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Katalóg kníh sa nepodarilo načítať:", error.message);
  }
  const before = catalogBooks.size;
  const files = [dataFile];
  try {
    for (const userId of await fs.readdir(path.join(dataDir, "users"))) files.push(path.join(dataDir, "users", userId, "library.json"));
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Priečinok používateľov sa nepodarilo prečítať:", error.message);
  }
  for (const file of files) {
    try {
      rememberCatalogBooks((await readLibraryFile(file)).books);
    } catch (error) {
      if (error.code !== "ENOENT") console.error(`Knižnicu ${path.basename(path.dirname(file))} sa nepodarilo pridať do katalógu:`, error.message);
    }
  }
  console.log(`Katalóg kníh: ${catalogBooks.size} ISBN (${catalogBooks.size - before} nových z knižníc).`);
}

function rememberGoogleBooksItem(query, data) {
  const isbn = isbn13(String(query).replace(/^isbn:/i, ""));
  if (!/^isbn:/i.test(query) || !isbn) return;
  const info = data && Array.isArray(data.items) && data.items[0] && data.items[0].volumeInfo;
  if (!info || !info.title) return;
  const identifiers = Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers.map((entry) => isbn13(entry.identifier)) : [];
  if (!identifiers.includes(isbn)) return;
  const image = info.imageLinks && (info.imageLinks.thumbnail || info.imageLinks.smallThumbnail);
  rememberCatalogBooks([{
    isbn,
    title: info.subtitle ? `${info.title}: ${info.subtitle}` : info.title,
    author: Array.isArray(info.authors) ? info.authors.join(", ") : "",
    totalPages: info.pageCount,
    cover: image ? String(image).replace(/^http:/, "https:").replace("&edge=curl", "") : "",
    genres: info.categories
  }]);
}

function serializedWrite(operation) {
  const result = writeQueue.then(operation);
  writeQueue = result.catch(() => {});
  return result;
}

function parseMartinusUrl(value) {
  if (typeof value !== "string" || value.length > 2048) {
    throw new Error("Vlož platný odkaz na knihu z Martinus.sk.");
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Vlož platný odkaz na knihu z Martinus.sk.");
  }
  if (url.protocol !== "https:" || !allowedMartinusHosts.has(url.hostname) || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Načítanie údajov je povolené len z bezpečného odkazu na Martinus.sk.");
  }
  return url;
}

async function fetchMartinusPage(startUrl) {
  await scrapeSlot();
  let url = startUrl;
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    const response = await fetch(url, {
      headers: {
        Accept: "text/html",
        "User-Agent": "TyCitaj/1.0 (+local book library)"
      },
      redirect: "manual",
      signal: AbortSignal.timeout(10000)
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Martinus presmeroval na neplatnú adresu.");
      await response.body?.cancel();
      const redirectedUrl = parseMartinusUrl(new URL(location, url).toString());
      if (redirects === 5) throw new Error("Martinus presmeroval príliš veľakrát.");
      url = redirectedUrl;
      continue;
    }
    if (!response.ok) throw new Error(`Martinus vrátil chybu HTTP ${response.status}.`);
    if (!response.headers.get("content-type")?.includes("text/html")) {
      throw new Error("Odkaz nevedie na HTML stránku knihy.");
    }
    return { html: await response.text(), url };
  }
  throw new Error("Stránku Martinusu sa nepodarilo načítať.");
}

function findBookSchema(value) {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const match = findBookSchema(entry);
      if (match) return match;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const type = Array.isArray(value["@type"]) ? value["@type"] : [value["@type"]];
  if (type.includes("Book") && value.name) return value;
  for (const entry of Object.values(value)) {
    const match = findBookSchema(entry);
    if (match) return match;
  }
  return null;
}

function extractMartinusBook(html, url) {
  const scripts = html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const script of scripts) {
    try {
      const schema = findBookSchema(JSON.parse(script[1]));
      if (!schema) continue;
      const authors = Array.isArray(schema.author) ? schema.author : [schema.author];
      const author = authors
        .map((entry) => typeof entry === "string" ? entry : entry && entry.name)
        .filter(Boolean)
        .join(", ");
      const schemaFormat = String(schema.bookFormat || "");
      const isEbook = /ebook|e-book|e-kniha/i.test(`${schemaFormat} ${url.pathname}`);
      const cover = Array.isArray(schema.image) ? schema.image[0] : schema.image;
      const ratingValue = Number(schema.aggregateRating && schema.aggregateRating.ratingValue);
      const ratingCount = Number(schema.aggregateRating && schema.aggregateRating.ratingCount);
      const rating = Number.isFinite(ratingValue) && ratingValue > 0 && ratingValue <= 5
        ? { value: Math.round(ratingValue * 10) / 10, count: Number.isFinite(ratingCount) && ratingCount > 0 ? Math.round(ratingCount) : 0 }
        : null;
      const publisher = schema.publisher && typeof schema.publisher.name === "string" ? schema.publisher.name.trim().slice(0, 200) : "";
      const description = typeof schema.description === "string"
        ? schema.description.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1500)
        : "";
      return {
        rating,
        publisher,
        description,
        genres: extractMartinusGenres(html),
        title: String(schema.name).trim(),
        author,
        isbn: String(schema.isbn || "").trim(),
        totalPages: Math.max(0, Number.parseInt(schema.numberOfPages, 10) || 0),
        format: isEbook ? "E-kniha" : /hardcover/i.test(schemaFormat) ? "Pevná väzba" : /paperback/i.test(schemaFormat) ? "Mäkká väzba" : "",
        cover: typeof cover === "string" && cover.startsWith("https://mrtns.sk/") ? cover : "",
        // Názov série z údajov o knihe; číslo dielu stránka neuvádza, dopĺňa sa ručne.
        series: decodeHtmlText((html.match(/<dt[^>]*>\s*Séria\s*<\/dt>\s*<dd>\s*<a[^>]*>([^<]+)<\/a>/) || [])[1] || "").slice(0, 120),
        martinusUrl: url.toString()
      };
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
  }
  return null;
}

function normalizeGenres(value) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const genres = [];
  for (const entry of list) {
    const genre = String(entry || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (genre && !genres.some((known) => known.toLowerCase() === genre.toLowerCase())) genres.push(genre);
    if (genres.length >= 10) break;
  }
  return genres;
}

const HTML_ENTITIES = {
  amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  laquo: "«", raquo: "»", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", sbquo: "‚", szlig: "ß"
};
// Písmená s diakritikou ako &ccaron; alebo &aacute; sa skladajú z písmena a diakritického znamienka.
const HTML_ACCENTS = { acute: "́", caron: "̌", uml: "̈", circ: "̂", grave: "̀", ring: "̊", tilde: "̃", cedil: "̧" };

function decodeHtmlText(value) {
  return String(value || "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (entity, code) => {
      if (code[0] === "#") {
        const number = code[1].toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
        return Number.isInteger(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : entity;
      }
      if (Object.prototype.hasOwnProperty.call(HTML_ENTITIES, code.toLowerCase())) return HTML_ENTITIES[code.toLowerCase()];
      const accented = code.match(/^([a-z])(acute|caron|uml|circ|grave|ring|tilde|cedil)$/i);
      return accented ? `${accented[1]}${HTML_ACCENTS[accented[2]]}`.normalize("NFC") : entity;
    })
    .replace(/\s+/g, " ").trim();
}

// Stránka môže byť v inom kódovaní než UTF-8 (napr. windows-1250); inak by sa mäkčene a dĺžne pokazili.
function decodeHtmlBytes(bytes, charset) {
  const head = bytes.subarray(0, 4096).toString("latin1");
  const declared = String(charset || (head.match(/<meta[^>]+charset=["']?\s*([\w-]+)/i) || [])[1] || "").trim().toLowerCase();
  if (declared && !/^utf-?8$/.test(declared)) {
    try {
      return new TextDecoder(declared).decode(bytes);
    } catch { /* neznáme kódovanie, skúsi sa UTF-8 */ }
  }
  const text = bytes.toString("utf8");
  if (!declared && (text.match(/�/g) || []).length > 3) {
    try {
      return new TextDecoder("windows-1250").decode(bytes);
    } catch { /* ostane UTF-8 */ }
  }
  return text;
}

// Žánre z omrvinkovej navigácie produktu, napr. Knihy › Beletria › Romantika.
function extractMartinusGenres(html) {
  const scripts = html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const script of scripts) {
    try {
      const schema = JSON.parse(script[1]);
      const types = Array.isArray(schema["@type"]) ? schema["@type"] : [schema["@type"]];
      if (!types.includes("BreadcrumbList") || !Array.isArray(schema.itemListElement)) continue;
      const names = schema.itemListElement
        .map((entry) => entry && (entry.name || (entry.item && entry.item.name)))
        .filter((name) => typeof name === "string")
        .map((name) => name.trim())
        .filter((name) => name && !/^(knihy|e-knihy|eknihy|audioknihy|martinus|domov)$/i.test(name));
      if (names.length) return normalizeGenres(names);
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
  }
  return [];
}

function extractMartinusSearchResults(html) {
  const results = [];
  for (const block of html.split('<div class="mj-product listing__item').slice(1)) {
    const link = block.match(/class="product-cover[^"]*"\s+href="(\/[^"?#]+)"/);
    const title = block.match(/listing__item__title[^>]*>\s*<a[^>]*>([^<]+)<\/a>/);
    if (!link || !title) continue;
    if (!/\/(kniha|ekniha|audiokniha)$/.test(link[1])) continue;
    const author = block.match(/list-inline--delimited"\s+title="([^"]*)"/);
    const image = block.match(/<img\s+src="(\/\/mrtns\.sk\/[^"]+)"/);
    const format = /\/ekniha(\/|$)/.test(link[1]) ? "E-kniha" : /\/audiokniha(\/|$)/.test(link[1]) ? "Audiokniha" : "Kniha";
    results.push({
      title: decodeHtmlText(title[1]).slice(0, 300),
      author: decodeHtmlText(author ? author[1] : "").slice(0, 300),
      cover: image ? `https:${image[1]}` : "",
      format,
      martinusUrl: new URL(link[1], "https://www.martinus.sk").toString()
    });
    if (results.length >= 8) break;
  }
  return results;
}

function normalizeBook(input, existing = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Kniha musí byť objekt.");
  }
  const book = { ...existing, ...input };
  book.title = String(book.title || "").trim();
  if (!book.title) throw new Error("Názov knihy je povinný.");
  if (book.title.length > 300) throw new Error("Názov knihy je príliš dlhý.");
  book.id = existing.id || input.id || randomUUID();
  book.author = String(book.author || "").trim().slice(0, 300);
  book.ownership = allowedOwnership.has(book.ownership) ? book.ownership : "Nevlastním";
  if (legacyStatuses.has(book.status)) book.status = legacyStatuses.get(book.status);
  book.status = allowedStatuses.has(book.status) ? book.status : "Chcem čítať";
  if (legacyFormats.has(book.format)) book.format = legacyFormats.get(book.format);
  book.format = allowedFormats.has(book.format) ? book.format : "Mäkká väzba";
  if (book.rating !== undefined) {
    const rating = Math.round(Number(book.rating) * 4) / 4;
    book.rating = Number.isFinite(rating) && rating > 0 && rating <= 5 ? rating : 0;
  }
  if (book.martinusRating !== undefined) {
    const value = Number(book.martinusRating && book.martinusRating.value);
    const count = Number(book.martinusRating && book.martinusRating.count);
    book.martinusRating = Number.isFinite(value) && value > 0 && value <= 5
      ? { value: Math.round(value * 10) / 10, count: Number.isFinite(count) && count > 0 ? Math.round(count) : 0 }
      : null;
  }
  if (book.description !== undefined) book.description = String(book.description || "").slice(0, 5000);
  if (book.ratings !== undefined) book.ratings = normalizeCatalogRatings(book.ratings);
  if (book.ratingsChecked !== undefined) {
    book.ratingsChecked = (Array.isArray(book.ratingsChecked) ? book.ratingsChecked : [])
      .filter((site) => typeof site === "string" && site.length <= 30).slice(0, 20);
  }
  book.isbn = String(book.isbn || "").trim().slice(0, 40);
  book.martinusUrl = String(book.martinusUrl || "").trim().slice(0, 2000);
  book.notes = String(book.notes || "").slice(0, 20000);
  const isUploadedCover = typeof book.cover === "string" && book.cover.startsWith("data:image/");
  const isRemoteCover = Boolean(safeRemoteImage(book.cover));
  book.cover = isUploadedCover || isRemoteCover ? book.cover : "";
  book.totalPages = Math.max(0, Number.parseInt(book.totalPages, 10) || 0);
  book.currentPage = Math.max(0, Number.parseInt(book.currentPage, 10) || 0);
  book.sessions = Array.isArray(book.sessions) ? book.sessions : [];
  if (book.genres !== undefined) book.genres = normalizeGenres(book.genres);
  if (book.tags !== undefined) book.tags = normalizeTags(book.tags);
  // Požičanie: "Požičané" = kniha od niekoho, lentOut = vlastná kniha je u niekoho.
  const loanText = (value) => String(value || "").trim().slice(0, 120);
  const loanDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : "";
  const borrowed = book.ownership === "Požičané";
  if (borrowed || book.loanFrom !== undefined || book.loanDate !== undefined || book.loanDue !== undefined) {
    book.loanFrom = borrowed ? loanText(book.loanFrom) : "";
    book.loanDate = borrowed ? loanDay(book.loanDate) : "";
    book.loanDue = borrowed ? loanDay(book.loanDue) : "";
  }
  const lentOut = book.ownership === "Vlastním" && (book.lentOut === true || book.lentOut === "true");
  if (lentOut || book.lentOut !== undefined || book.lentTo !== undefined || book.lentDate !== undefined || book.lentDue !== undefined) {
    book.lentOut = lentOut;
    book.lentTo = lentOut ? loanText(book.lentTo) : "";
    book.lentDate = lentOut ? loanDay(book.lentDate) : "";
    book.lentDue = lentOut ? loanDay(book.lentDue) : "";
  }
  if (book.loanHistory !== undefined) {
    book.loanHistory = (Array.isArray(book.loanHistory) ? book.loanHistory : [])
      .filter((entry) => entry && typeof entry === "object")
      .slice(-30)
      .map((entry) => ({
        kind: entry.kind === "lent" ? "lent" : "borrowed",
        who: loanText(entry.who),
        from: loanDay(entry.from),
        due: loanDay(entry.due),
        returned: loanDay(entry.returned)
      }));
  }
  if (book.dnfReasons !== undefined) {
    book.dnfReasons = (Array.isArray(book.dnfReasons) ? book.dnfReasons : [])
      .filter((reason) => typeof reason === "string" && reason.trim())
      .map((reason) => reason.trim().slice(0, 60)).slice(0, 12);
  }
  if (book.dnfNote !== undefined) book.dnfNote = String(book.dnfNote || "").slice(0, 500);
  if (book.dnfPage !== undefined) book.dnfPage = Math.max(0, Number.parseInt(book.dnfPage, 10) || 0);
  book.createdAt = existing.createdAt || input.createdAt || new Date().toISOString();
  const previousUpdate = Date.parse(existing.updatedAt);
  book.updatedAt = new Date(Number.isFinite(previousUpdate) ? Math.max(Date.now(), previousUpdate + 1) : Date.now()).toISOString();
  return book;
}

// Štítky knihy: zároveň ručne skladané poličky (polička "Wishlist" = kniha so štítkom "Wishlist").
function normalizeTags(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(",");
  const seen = new Set();
  const tags = [];
  for (const item of list) {
    const tag = String(item || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const key = tag.toLocaleLowerCase("sk");
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 30) break;
  }
  return tags;
}

// Vlastné štítky používateľa; štítky, ktoré prišli z importu Bookmory (bookmoryTags), sa medzi ne nerátajú.
function userTags(book) {
  const imported = new Set((Array.isArray(book.bookmoryTags) ? book.bookmoryTags : []).map((tag) => String(tag).toLocaleLowerCase("sk")));
  return (Array.isArray(book.tags) ? book.tags : []).filter((tag) => typeof tag === "string" && tag && !imported.has(tag.toLocaleLowerCase("sk")));
}

const shelfFilterKeys = ["status", "ownership", "format", "genre", "tag"];

// Vlastné poličky: "tag" = ručne vybrané knihy (štítok), "filter" = knihy podľa uložených filtrov.
function normalizeShelves(value) {
  const seen = new Set();
  const shelves = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (!item || typeof item !== "object") continue;
    const name = String(item.name || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const key = name.toLocaleLowerCase("sk");
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const id = /^[\w-]{1,60}$/.test(String(item.id || "")) ? String(item.id) : randomUUID();
    const shelf = { id, name, kind: item.kind === "filter" ? "filter" : "tag" };
    // Polička prevzatá zo zdieľaného zoznamu: odkaz na zdroj, či odoberá zmeny, a knihy zdroja pri poslednej synchronizácii.
    if (shelf.kind === "tag" && shareIdPattern.test(String(item.shareId || ""))) {
      shelf.shareId = String(item.shareId);
      shelf.follow = item.follow === true;
      shelf.syncedKeys = (Array.isArray(item.syncedKeys) ? item.syncedKeys : [])
        .map((key) => String(key).slice(0, 200)).filter(Boolean).slice(0, 1000);
    }
    if (shelf.kind === "filter") {
      const source = item.filter && typeof item.filter === "object" ? item.filter : {};
      shelf.filter = {};
      for (const filterKey of shelfFilterKeys) {
        const filterValue = String(source[filterKey] || "").trim().slice(0, 60);
        if (filterValue) shelf.filter[filterKey] = filterValue;
      }
    }
    shelves.push(shelf);
    if (shelves.length >= 50) break;
  }
  return shelves;
}

function normalizeDuplicateText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function normalizeIsbn(value) {
  return String(value || "").toUpperCase().replace(/[^0-9X]/g, "");
}

function findDuplicateBook(books, candidate, excludedId = "") {
  const title = normalizeDuplicateText(candidate.title);
  const author = normalizeDuplicateText(candidate.author);
  const isbn = normalizeIsbn(candidate.isbn);

  return books.find((book) => {
    if (excludedId && book.id === excludedId) return false;
    const existingIsbn = normalizeIsbn(book.isbn);
    if (isbn && existingIsbn && isbn === existingIsbn) return true;
    return title === normalizeDuplicateText(book.title) &&
      author === normalizeDuplicateText(book.author);
  }) || null;
}

// Pri oprave sa nič nezlučuje (ani pri rovnakom ISBN), druhá kniha s rovnakým ID len dostane nové ID.
function withUniqueBookIds(list) {
  const seen = new Set();
  let duplicates = 0;
  const books = (Array.isArray(list) ? list : []).map((book) => {
    if (!book || !book.id || !seen.has(book.id)) {
      if (book && book.id) seen.add(book.id);
      return book;
    }
    duplicates += 1;
    const renamed = { ...book, id: randomUUID() };
    seen.add(renamed.id);
    return renamed;
  });
  return { books, duplicates };
}

function duplicateBookError(book) {
  return `Kniha „${book.title}“ už v knižnici existuje.`;
}

app.get("/api/books", async (req, res, next) => {
  try {
    let data = await readLibrary(req.user.email);
    if (new Set(data.books.map((book) => book.id)).size !== data.books.length) {
      // Dve rôzne knihy s rovnakým ID: ťuknutie na jednu otváralo druhú. Oprava sa uloží raz.
      data = await serializedWrite(async () => {
        const fresh = await readLibrary(req.user.email);
        const { books, duplicates } = withUniqueBookIds(fresh.books);
        if (!duplicates) return fresh;
        const repaired = { ...fresh, books };
        await writeLibrary(repaired, req.user.email);
        console.warn(`Knižnica: opravených ${duplicates} duplicitných ID kníh.`);
        return repaired;
      });
    }
    res.json(data.books.map((book) => legacyFormats.has(book.format) || legacyStatuses.has(book.status)
      ? { ...book, format: legacyFormats.get(book.format) || book.format, status: legacyStatuses.get(book.status) || book.status }
      : book));
  } catch (error) {
    next(error);
  }
});

app.post("/api/lookup/martinus", async (req, res) => {
  let url;
  try {
    url = parseMartinusUrl(req.body && req.body.url);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  try {
    const page = await fetchMartinusPage(url);
    const book = extractMartinusBook(page.html, page.url);
    if (!book) return res.status(422).json({ error: "Na stránke sa nenašli údaje o knihe. Skontroluj odkaz alebo údaje doplň ručne." });
    res.json(await publicLookupBook(req, book));
  } catch (error) {
    console.error("Nepodarilo sa načítať knihu z Martinusu:", error);
    res.status(502).json({ error: "Stránku Martinusu sa nepodarilo načítať. Skús to znova alebo údaje doplň ručne." });
  }
});

function isbn13(value) {
  const isbn = normalizeIsbn(value);
  if (/^97[89]\d{10}$/.test(isbn)) return isbn;
  if (!/^\d{9}[\dX]$/.test(isbn)) return "";
  const body = `978${isbn.slice(0, 9)}`;
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

// Vyhľadá knihu na Martinuse podľa ISBN a vráti ju len vtedy, keď ISBN produktu presne sedí.
async function findMartinusBookByIsbn(isbn) {
  const searchUrl = new URL("https://www.martinus.sk/search");
  searchUrl.searchParams.set("q", isbn);
  const search = await fetchMartinusPage(searchUrl);
  const direct = extractMartinusBook(search.html, search.url);
  if (direct && isbn13(direct.isbn) === isbn) return direct;

  const links = [];
  for (const match of search.html.matchAll(/class="product-cover[^"]*"\s+href="(\/[^"?#]+)"/g)) {
    if (!links.includes(match[1])) links.push(match[1]);
    if (links.length >= 3) break;
  }
  for (const link of links) {
    const page = await fetchMartinusPage(parseMartinusUrl(new URL(link, "https://www.martinus.sk").toString()));
    const book = extractMartinusBook(page.html, page.url);
    if (book && isbn13(book.isbn) === isbn) return book;
  }
  return null;
}

function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19));
  }
  const lower = address.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  // Verejné IPv6 adresy sú len v rozsahu 2000::/3.
  return !/^[23][0-9a-f]{3}:/.test(lower);
}

// Povolené sú len verejné HTTPS stránky; adresy vo vnútornej sieti sa odmietnu.
async function assertPublicUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Vlož platný odkaz na stránku knihy.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || String(value).length > 2048 ||
      net.isIP(host) || !host.includes(".") || /(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/i.test(host)) {
    throw new Error("Načítať sa dá len verejná stránka s adresou https://.");
  }
  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error("Stránku na tejto adrese sa nepodarilo nájsť.");
  }
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error("Načítať sa dá len verejná stránka s adresou https://.");
  }
  return url;
}

async function fetchPublicResource(startUrl, accept, maxBytes) {
  let url = await assertPublicUrl(String(startUrl));
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    const response = await fetch(url, {
      headers: { Accept: accept, "User-Agent": "TyCitaj/1.0 (+local book library)" },
      redirect: "manual",
      signal: AbortSignal.timeout(10000)
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || redirects === 4) throw new Error("Stránka presmerovala príliš veľakrát.");
      url = await assertPublicUrl(new URL(location, url).toString());
      continue;
    }
    if (!response.ok) throw new Error(`Stránka vrátila chybu HTTP ${response.status}.`);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) throw new Error("Stránka je príliš veľká.");
      chunks.push(chunk);
    }
    const contentType = response.headers.get("content-type") || "";
    return {
      bytes: Buffer.concat(chunks),
      type: contentType.split(";")[0].trim().toLowerCase(),
      charset: (contentType.match(/charset=["']?([\w-]+)/i) || [])[1] || "",
      url
    };
  }
  throw new Error("Stránku sa nepodarilo načítať.");
}

function metaContent(html, names) {
  for (const name of names) {
    const pattern = new RegExp(`<meta\\b[^>]*(?:property|name)=["']${name}["'][^>]*>`, "i");
    const tag = html.match(pattern);
    const content = tag && tag[0].match(/content=["']([^"']*)["']/i);
    if (content && content[1].trim()) return decodeHtmlText(content[1]);
  }
  return "";
}

// Údaje o knihe z ľubovoľnej stránky: schema.org Book, inak Open Graph značky.
function extractGenericBook(html) {
  let schema = null;
  for (const script of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      schema = findBookSchema(JSON.parse(script[1]));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (schema) break;
  }
  const schemaAuthors = schema ? (Array.isArray(schema.author) ? schema.author : [schema.author]) : [];
  const schemaImage = schema ? (Array.isArray(schema.image) ? schema.image[0] : schema.image) : "";
  const schemaFormat = String((schema && schema.bookFormat) || "");
  const title = decodeHtmlText((schema && schema.name) || metaContent(html, ["og:title", "twitter:title"])).slice(0, 300);
  if (!title) return null;
  const pages = Number.parseInt(schema && schema.numberOfPages, 10) || Number.parseInt(metaContent(html, ["books:page_count"]), 10) || 0;
  const description = decodeHtmlText(String((schema && schema.description) || metaContent(html, ["og:description", "description"])).replace(/<[^>]*>/g, " ")).slice(0, 1500);
  return {
    title,
    author: decodeHtmlText(schemaAuthors.map((entry) => typeof entry === "string" ? entry : entry && entry.name).filter(Boolean).join(", ") ||
      metaContent(html, ["books:author", "book:author", "author"])).slice(0, 300),
    isbn: String((schema && schema.isbn) || metaContent(html, ["books:isbn", "book:isbn"])).replace(/[^0-9Xx-]/g, "").slice(0, 40),
    totalPages: Math.max(0, pages),
    format: /ebook/i.test(schemaFormat) ? "E-kniha" : /hardcover/i.test(schemaFormat) ? "Pevná väzba" : /paperback/i.test(schemaFormat) ? "Mäkká väzba" : "",
    description,
    coverUrl: typeof schemaImage === "string" && schemaImage ? schemaImage : metaContent(html, ["og:image", "twitter:image"]),
    rating: null,
    publisher: "",
    genres: []
  };
}

// Odkaz z Google Books (books.google.*, google.com/books/edition, play.google.com/store/books) → ID zväzku.
function googleBooksVolumeId(value) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const isBooks = /^books\.google\.[a-z.]+$/.test(host) ||
    (/^google\.[a-z.]+$/.test(host) && url.pathname.startsWith("/books")) ||
    (host === "play.google.com" && url.pathname.startsWith("/store/books")) ||
    (host === "googleapis.com" && url.pathname.startsWith("/books/v1/volumes/"));
  if (!isBooks) return "";
  const id = url.searchParams.get("id") ||
    (url.pathname.match(/\/books\/edition\/[^/]*\/([\w-]+)/) || [])[1] ||
    (url.pathname.match(/\/books\/v1\/volumes\/([\w-]+)/) || [])[1] || "";
  return /^[\w-]{8,24}$/.test(id) ? id : "";
}

// Údaje o knihe z verejného Google Books API (JSON v UTF-8, takže diakritika ostane správna).
async function lookupGoogleBooksVolume(id) {
  const data = await fetchCatalogJson(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(id)}`);
  const info = (data && data.volumeInfo) || {};
  if (!info.title) return null;
  const identifiers = Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers : [];
  const identifier = identifiers.find((entry) => entry.type === "ISBN_13") || identifiers.find((entry) => entry.type === "ISBN_10");
  const images = info.imageLinks || {};
  const image = images.large || images.medium || images.small || images.thumbnail || images.smallThumbnail || "";
  const pages = Number(info.pageCount) > 0 ? Number(info.pageCount) : Number(info.printedPageCount) || 0;
  return {
    title: decodeHtmlText(info.subtitle ? `${info.title}: ${info.subtitle}` : info.title).slice(0, 300),
    author: decodeHtmlText((Array.isArray(info.authors) ? info.authors : []).join(", ")).slice(0, 300),
    isbn: identifier ? String(identifier.identifier).replace(/[^0-9Xx]/g, "") : "",
    totalPages: Math.max(0, Math.round(pages)),
    format: data.saleInfo && data.saleInfo.isEbook && !pages ? "E-kniha" : "",
    description: decodeHtmlText(String(info.description || "").replace(/<[^>]*>/g, " ")).slice(0, 1500),
    cover: image ? safeRemoteImage(String(image).replace(/^http:/, "https:").replace("&edge=curl", "")) || "" : "",
    rating: null,
    publisher: decodeHtmlText(info.publisher || "").slice(0, 200),
    genres: [...new Set((Array.isArray(info.categories) ? info.categories : []).flatMap((category) => String(category).split("/"))
      .map((genre) => decodeHtmlText(genre)).filter(Boolean))].slice(0, 3),
    martinusUrl: String(info.canonicalVolumeLink || info.infoLink || `https://books.google.com/books?id=${id}`).replace(/^http:/, "https:")
  };
}

// Čo zdroj nemal (strany, žánre, anotácia, obálka), sa doplní z Google Books a Open Library podľa ISBN alebo názvu.
async function completeFromCatalogs(book) {
  if (!book || (Number(book.totalPages) > 0 && book.genres && book.genres.length && book.description && (book.cover || book.coverUrl))) return book;
  const found = await findCatalogBook(book);
  if (!found) return book;
  if (!(Number(book.totalPages) > 0) && found.totalPages) book.totalPages = found.totalPages;
  if (!(Array.isArray(book.genres) && book.genres.length) && found.genres.length) book.genres = found.genres;
  if (!book.description && found.description) book.description = found.description.slice(0, 1500);
  if (!book.cover && !book.coverUrl && found.cover) book.cover = found.cover;
  return book;
}

async function lookupBookLink(value) {
  const volumeId = googleBooksVolumeId(value);
  if (volumeId) {
    try {
      const volume = await lookupGoogleBooksVolume(volumeId);
      if (volume) return completeFromCatalogs(volume);
    } catch (error) {
      // Google Books API bez kľúča občas obmedzí požiadavky (HTTP 429); vtedy sa načíta samotná stránka knihy.
      console.warn("Google Books API neodpovedá, načítavam stránku:", error.message);
    }
  }
  let martinusUrl = null;
  try {
    martinusUrl = parseMartinusUrl(value);
  } catch {
    martinusUrl = null;
  }
  if (martinusUrl) {
    const page = await fetchMartinusPage(martinusUrl);
    return extractMartinusBook(page.html, page.url);
  }
  const page = await fetchPublicResource(value, "text/html", 3 * 1024 * 1024);
  if (!page.type.includes("html")) throw new Error("Odkaz nevedie na stránku knihy.");
  const html = decodeHtmlBytes(page.bytes, page.charset);
  const book = await completeFromCatalogs(extractGenericBook(html));
  if (!book) return null;
  book.martinusUrl = page.url.toString();
  book.cover = book.cover || "";
  if (book.coverUrl) {
    try {
      const image = await fetchPublicResource(new URL(book.coverUrl, page.url).toString(), "image/*", 1500 * 1024);
      if (/^image\/(jpeg|png|webp|gif)$/.test(image.type)) book.cover = `data:${image.type};base64,${image.bytes.toString("base64")}`;
    } catch (error) {
      console.warn("Obálku z odkazu sa nepodarilo načítať:", error.message);
    }
  }
  delete book.coverUrl;
  return book;
}

// Vyhľadávanie v Google Books ide cez server, aby sa použil kľúč TyCitaj. Rovnaký dopyt sa 6 hodín neopakuje.
const googleBooksSearchCache = new Map();
app.get("/api/lookup/google-books", async (req, res) => {
  const query = String(req.query.q || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (query.length < 2) return res.status(400).json({ error: "Zadaj názov, autora alebo ISBN." });
  const cached = googleBooksSearchCache.get(query);
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) return res.json(cached.data);
  try {
    const data = await fetchCatalogJson(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=5`);
    if (googleBooksSearchCache.size > 500) googleBooksSearchCache.clear();
    googleBooksSearchCache.set(query, { at: Date.now(), data });
    rememberGoogleBooksItem(query, data);
    res.json(data);
  } catch (error) {
    const status = Number((String(error.message).match(/HTTP (\d{3})/) || [])[1]);
    res.status(status === 429 ? 429 : 502).json({ error: status === 429 ? "Google Books momentálne obmedzuje vyhľadávanie." : "Google Books neodpovedá." });
  }
});

// Farba chrbta knihy sa číta z obálky; cudzí server to prehliadaču nedovolí, preto appka dostane našu kópiu obálky.
app.get("/api/cover-local", async (req, res) => {
  const remote = String(req.query.url || "");
  if (!brandCoverPattern.test(remote)) return res.status(400).json({ error: "Neplatná adresa obálky." });
  const local = await localCover("", remote);
  if (!local) return res.status(404).json({ error: "Obálku sa nepodarilo načítať." });
  res.set("Cache-Control", "private, max-age=86400");
  res.redirect(302, new URL(local).pathname);
});

app.get("/api/catalog/isbn/:isbn", async (req, res) => {
  const isbn = isbn13(req.params.isbn);
  if (!isbn) return res.status(400).json({ error: "Neplatné ISBN." });
  const entry = catalogBooks.get(isbn);
  if (!entry) return res.status(404).json({ error: "Kniha v katalógu TyCitaj nie je." });
  // Obálka z cudzieho zdroja sa pri prvom dopyte stiahne k nám a katalóg si zapamätá našu kópiu.
  let cover = entry.cover;
  if (brandCoverPattern.test(String(cover || ""))) {
    const local = await localCover(isbn, cover);
    if (local) {
      cover = local;
      if (/^https:\/\//.test(local)) {
        entry.cover = local;
        scheduleCatalogSave();
      }
    } else if (!canUseBrandSources(req.user.email)) {
      cover = "";
    }
  }
  res.json({ isbn: entry.isbn, title: entry.title, author: entry.author, totalPages: entry.totalPages, cover, genres: entry.genres });
});

app.post("/api/lookup/complete", async (req, res) => {
  const body = req.body || {};
  const book = {
    title: String(body.title || "").replace(/\s+/g, " ").trim().slice(0, 300),
    author: String(body.author || "").replace(/\s+/g, " ").trim().slice(0, 300),
    isbn: String(body.isbn || "").slice(0, 40)
  };
  if (!book.title && !isbn13(book.isbn)) return res.status(400).json({ error: "Chýba názov alebo ISBN knihy." });
  const found = await findCatalogBook(book);
  const result = found ? { totalPages: found.totalPages, genres: found.genres, description: found.description, cover: found.cover } : {};
  // Slovenské a české knihy často nemajú obálku vo voľných katalógoch; doplní sa z Databáze knih (do denného limitu).
  if (!result.cover && scrapeAllowed(req.user.email)) {
    try {
      const extra = await findDatabazeKnihBook(book);
      if (extra) {
        result.cover = await localCover(isbn13(book.isbn) || extra.isbn, extra.cover) || (canUseBrandSources(req.user.email) ? extra.cover : "");
        if (!result.description) result.description = extra.description;
        if (!(result.genres && result.genres.length)) result.genres = extra.genres;
      }
    } catch (error) {
      console.warn("Databáze knih neodpovedá:", error.message);
    }
  }
  res.json(result);
});

// Kniha z Databáze knih (JSON-LD na stránke knihy): podľa ISBN, inak podľa názvu so zhodou autora.
async function findDatabazeKnihBook(book) {
  const isbn = isbn13(book.isbn);
  const load = async (url) => {
    await scrapeSlot();
    const page = await fetchPublicResource(url, "text/html", 4 * 1024 * 1024);
    return { html: page.bytes.toString("utf8"), url: page.url.toString() };
  };
  const authorsOf = (schema) => [].concat(schema.author || []).map((author) => author && author.name || author || "").filter(Boolean).join(", ");
  const toBook = (schema, url) => {
    const image = Array.isArray(schema.image) ? schema.image[0] : schema.image;
    return {
      title: String(schema.name || "").trim(),
      author: authorsOf(schema),
      isbn: isbn13(schema.isbn) || isbn || "",
      cover: typeof image === "string" && /^https:\/\/www\.databazeknih\.cz\/img\//.test(image) ? image : "",
      genres: [].concat(schema.genre || []).map((genre) => String(genre).trim()).filter(Boolean).slice(0, 5),
      description: typeof schema.description === "string" ? schema.description.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1500) : "",
      databazeknihUrl: url.split("?")[0],
      ratings: { databazeknih: siteRatingFromSchema(schema, url.split("?")[0]) }
    };
  };
  if (isbn) {
    const page = await load(`https://www.databazeknih.cz/search?q=${isbn}`);
    const schema = bookSchemasFromHtml(page.html)[0];
    if (schema && /\/prehled-knihy\//.test(page.url) && (!schema.isbn || isbn13(schema.isbn) === isbn)) return toBook(schema, page.url);
  }
  if (!book.title) return null;
  const search = await load(`https://www.databazeknih.cz/search?q=${encodeURIComponent([book.title, book.author].filter(Boolean).join(" "))}`);
  const direct = bookSchemasFromHtml(search.html)[0];
  const candidates = direct && /\/prehled-knihy\//.test(search.url) ? [{ schema: direct, url: search.url }] : [];
  if (!candidates.length) {
    const links = [...new Set([...search.html.matchAll(/href="(\/prehled-knihy\/[a-z0-9-]+)"/g)].map((match) => match[1]))].slice(0, 3);
    for (const link of links) {
      const page = await load(`https://www.databazeknih.cz${link}`);
      const schema = bookSchemasFromHtml(page.html)[0];
      if (schema) candidates.push({ schema, url: page.url });
    }
  }
  const hit = candidates.find(({ schema }) => titlesMatch(schema.name, book.title) && authorsMatch(book.author, authorsOf(schema)));
  return hit ? toBook(hit.schema, hit.url) : null;
}

app.post("/api/lookup/databazeknih-isbn", async (req, res) => {
  const isbn = isbn13(req.body && req.body.isbn);
  if (!isbn) return res.status(400).json({ error: "Zadaj platné ISBN‑10 alebo ISBN‑13." });
  try {
    let book = cachedIsbnLookup("databazeknih", isbn);
    if (book === undefined) {
      book = await findDatabazeKnihBook({ isbn });
      rememberIsbnLookup("databazeknih", isbn, book);
    }
    if (!book) return res.status(404).json({ error: "Kniha s týmto ISBN sa na Databáze knih nenašla." });
    res.json(await publicLookupBook(req, book));
  } catch (error) {
    console.error("Nepodarilo sa vyhľadať knihu na Databáze knih:", error);
    res.status(502).json({ error: "Databáze knih sa nepodarilo prehľadať." });
  }
});

app.post("/api/lookup/link", async (req, res) => {
  const value = req.body && req.body.url;
  if (typeof value !== "string" || !value.trim()) return res.status(400).json({ error: "Vlož odkaz na stránku knihy." });
  // Výsledok hľadania (kníhkupectvo) smie otvoriť každý účet; ľubovoľnú inú stránku len účty so značkovými zdrojmi.
  let fromShop = false;
  try {
    fromShop = Boolean(parseMartinusUrl(value.trim()));
  } catch {
    fromShop = false;
  }
  if (!canUseBrandSources(req.user.email) && !googleBooksVolumeId(value) && !fromShop) {
    return res.status(403).json({ error: "Načítať sa dá odkaz z Google Books. Iné stránky nie sú pre tvoj účet dostupné." });
  }
  if (fromShop && !scrapeAllowed(req.user.email)) {
    return res.status(429).json({ error: "Dnes si už vyhľadal veľa kníh. Skús to zajtra alebo doplň údaje manuálne." });
  }
  try {
    const book = await lookupBookLink(value.trim());
    if (!book) return res.status(422).json({ error: "Na stránke sa nenašli údaje o knihe. Skús iný odkaz alebo údaje doplň manuálne." });
    res.json(fromShop ? await publicLookupBook(req, book) : book);
  } catch (error) {
    console.error("Nepodarilo sa načítať knihu z odkazu:", error);
    const known = /^(Vlož|Načítať|Stránk|Odkaz)/.test(error.message);
    res.status(known ? 400 : 502).json({ error: known ? error.message : "Stránku sa nepodarilo načítať. Skús to znova alebo údaje doplň manuálne." });
  }
});

app.post("/api/lookup/martinus-search", async (req, res) => {
  const query = String((req.body && req.body.q) || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (query.length < 2) return res.status(400).json({ error: "Zadaj aspoň dva znaky názvu alebo autora." });
  try {
    const searchUrl = new URL("https://www.martinus.sk/search");
    searchUrl.searchParams.set("q", query);
    const page = await fetchMartinusPage(searchUrl);
    res.json({ results: extractMartinusSearchResults(page.html) });
  } catch (error) {
    console.error("Nepodarilo sa prehľadať Martinus:", error);
    res.status(502).json({ error: "Martinus sa nepodarilo prehľadať. Skús to znova neskôr." });
  }
});

app.post("/api/lookup/martinus-isbn", async (req, res) => {
  const isbn = isbn13(req.body && req.body.isbn);
  if (!isbn) return res.status(400).json({ error: "Zadaj platné ISBN‑10 alebo ISBN‑13." });
  try {
    let book = cachedIsbnLookup("martinus", isbn);
    if (book === undefined) {
      book = await findMartinusBookByIsbn(isbn);
      rememberIsbnLookup("martinus", isbn, book);
    }
    if (!book) return res.status(404).json({ error: "Kniha s týmto ISBN sa na Martinuse nenašla." });
    res.json(await publicLookupBook(req, book));
  } catch (error) {
    console.error("Nepodarilo sa vyhľadať knihu na Martinuse podľa ISBN:", error);
    res.status(502).json({ error: "Martinus sa nepodarilo prehľadať. Skús to znova neskôr." });
  }
});

// Dopĺňanie údajov o knihách beží na serveri, takže pokračuje aj pri zamknutom telefóne.
// Zdroje v poradí: Martinus (odkaz, ISBN, názov), potom Google Books a Open Library.
const martinusJobs = new Map();
const dataCheckVersion = 3;

// Hodnotenia z katalógov: { google: { value, count, url }, openlibrary: { … } }.
function normalizeCatalogRatings(value) {
  const ratings = {};
  for (const source of ["google", "openlibrary", "goodreads", "databazeknih"]) {
    const entry = value && typeof value === "object" ? value[source] : null;
    if (!entry || typeof entry !== "object") continue;
    const score = Number(entry.value);
    const count = Number(entry.count);
    let url = "";
    try {
      const parsed = new URL(String(entry.url || ""));
      if (parsed.protocol === "https:") url = parsed.toString().slice(0, 500);
    } catch { /* bez odkazu */ }
    if (!url && !(score > 0)) continue;
    ratings[source] = {
      value: Number.isFinite(score) && score > 0 && score <= 5 ? Math.round(score * 10) / 10 : 0,
      count: Number.isFinite(count) && count > 0 ? Math.round(count) : 0,
      url
    };
  }
  return ratings;
}

function bookMissingData(book) {
  return !book.cover || !(Array.isArray(book.genres) && book.genres.length) || !book.description ||
    !(Number(book.totalPages) > 0) || !book.martinusUrl || book.martinusRating === undefined || book.ratings === undefined;
}

// Stránky s hodnoteniami, z ktorých vieme načítať číslo a odkaz (majú údaje o knihe priamo v stránke).
const ratingSites = new Set(["goodreads", "databazeknih"]);

function bookNeedsSiteRating(book, site) {
  if (!ratingSites.has(site) || !book.title) return false;
  if (book.ratings && book.ratings[site]) return false;
  if (Array.isArray(book.ratingsChecked) && book.ratingsChecked.includes(site)) return false;
  return site !== "goodreads" || Boolean(isbn13(book.isbn));
}

function bookNeedsBaseData(book) {
  return book.dataChecked !== dataCheckVersion && Boolean(book.title) && bookMissingData(book);
}

function martinusJobCandidate(book, site) {
  return bookNeedsBaseData(book) || bookNeedsSiteRating(book, site);
}

function bookSchemasFromHtml(html) {
  const schemas = [];
  for (const match of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const schema = findBookSchema(JSON.parse(match[1]));
      if (schema) schemas.push(schema);
    } catch { /* poškodený blok údajov */ }
  }
  return schemas;
}

function siteRatingFromSchema(schema, url) {
  const rating = schema.aggregateRating || {};
  const best = Number(String(rating.bestRating || 5).replace(",", ".")) || 5;
  const value = Number(String(rating.ratingValue || "").replace(",", "."));
  return {
    value: Number.isFinite(value) && value > 0 ? Math.min(5, (value / best) * 5) : 0,
    count: Number(rating.ratingCount || rating.reviewCount) || 0,
    url
  };
}

// Hodnotenie a odkaz zo zvolenej stránky. Goodreads sa dá nájsť len podľa ISBN,
// Databáze knih podľa ISBN aj podľa názvu s kontrolou autora.
async function findSiteRating(site, book) {
  const isbn = isbn13(book.isbn);
  const load = async (url) => {
    await scrapeSlot();
    const page = await fetchPublicResource(url, "text/html", 4 * 1024 * 1024);
    return { html: page.bytes.toString("utf8"), url: page.url.toString() };
  };
  const schemaAuthors = (schema) => [].concat(schema.author || []).map((author) => author && author.name || author || "").join(" ");
  const matches = (schema, byIsbn) => (byIsbn && (!schema.isbn || isbn13(schema.isbn) === isbn)) ||
    (titlesMatch(schema.name, book.title) && authorsMatch(book.author, schemaAuthors(schema)));
  if (site === "goodreads") {
    if (!isbn) return null;
    const page = await load(`https://www.goodreads.com/book/isbn/${isbn}`);
    if (!/\/book\/show\//.test(page.url)) return null;
    const schema = bookSchemasFromHtml(page.html)[0];
    return schema ? siteRatingFromSchema(schema, page.url.split("?")[0]) : null;
  }
  if (site === "databazeknih") {
    const queries = [isbn, book.title].filter(Boolean);
    for (const query of queries) {
      const search = await load(`https://www.databazeknih.cz/search?q=${encodeURIComponent(query)}`);
      const direct = bookSchemasFromHtml(search.html)[0];
      if (direct && /\/prehled-knihy\//.test(search.url)) {
        if (matches(direct, query === isbn)) return siteRatingFromSchema(direct, search.url.split("?")[0]);
        continue;
      }
      if (query === isbn) continue;
      const links = [...new Set([...search.html.matchAll(/href="(\/prehled-knihy\/[a-z0-9-]+)"/g)].map((match) => match[1]))].slice(0, 3);
      for (const link of links) {
        const page = await load(`https://www.databazeknih.cz${link}`);
        const schema = bookSchemasFromHtml(page.html)[0];
        if (schema && matches(schema, false)) return siteRatingFromSchema(schema, page.url.split("?")[0]);
      }
    }
  }
  return null;
}

function martinusJobStatus(job) {
  if (!job) return { running: false, total: 0, done: 0, matched: 0, missing: 0, missingBooks: [], current: "", message: "", finishedAt: "" };
  const { running, total, done, matched, missing, missingBooks, current, message, finishedAt } = job;
  return { running, total, done, matched, missing, missingBooks: missingBooks || [], current, message, finishedAt };
}

function titlesMatch(left, right) {
  const a = normalizeDuplicateText(left);
  const b = normalizeDuplicateText(right);
  if (!a || !b) return false;
  return a === b || (Math.min(a.length, b.length) >= 6 && (a.startsWith(`${b} `) || b.startsWith(`${a} `)));
}

function authorsMatch(left, right) {
  const a = normalizeDuplicateText(left).split(" ").filter((word) => word.length > 2);
  const b = new Set(normalizeDuplicateText(right).split(" "));
  return !a.length || !b.size || a.some((word) => b.has(word));
}

// Kniha bez ISBN: na Martinuse sa prijme len výsledok s rovnakým názvom a zhodným autorom.
async function findMartinusBookByTitle(book) {
  const searchUrl = new URL("https://www.martinus.sk/search");
  searchUrl.searchParams.set("q", [book.title, book.author].filter(Boolean).join(" "));
  const search = await fetchMartinusPage(searchUrl);
  const results = extractMartinusSearchResults(search.html)
    .filter((result) => titlesMatch(result.title, book.title) && authorsMatch(book.author, result.author));
  const hit = results.find((result) => result.format === "Kniha") || results[0];
  if (!hit) return null;
  const page = await fetchMartinusPage(parseMartinusUrl(hit.martinusUrl));
  const found = extractMartinusBook(page.html, page.url);
  return found && titlesMatch(found.title, book.title) ? found : null;
}

// Google Books bez kľúča zdieľa denný limit so všetkými aplikáciami na svete a často vracia HTTP 429.
// S vlastným kľúčom (GOOGLE_BOOKS_API_KEY, zadarmo 1000 dopytov denne) má TyCitaj vlastný limit.
const googleBooksApiKey = String(process.env.GOOGLE_BOOKS_API_KEY || "").trim();

function withGoogleBooksKey(url) {
  if (!googleBooksApiKey) return url;
  const parsed = new URL(url);
  if (parsed.hostname !== "www.googleapis.com" || !parsed.pathname.startsWith("/books/")) return url;
  parsed.searchParams.set("key", googleBooksApiKey);
  return parsed.toString();
}

async function fetchCatalogJson(url, attempt = 0) {
  url = withGoogleBooksKey(url);
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "TyCitaj/1.0 (+local book library)" },
    signal: AbortSignal.timeout(10000)
  });
  // Krátke obmedzenie (HTTP 429) často po chvíli pustí: jeden ďalší pokus o 1,5 s.
  if (response.status === 429 && attempt === 0) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return fetchCatalogJson(url, 1);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

// Google Books a Open Library: obálka, počet strán, anotácia a žánre pre knihy, ktoré Martinus nemá.
async function findCatalogBook(book) {
  const isbn = isbn13(book.isbn);
  const found = { cover: "", totalPages: 0, description: "", genres: [], ratings: {} };
  const googleQuery = isbn ? `isbn:${isbn}` : `intitle:"${book.title}"${book.author ? ` inauthor:"${book.author}"` : ""}`;
  try {
    const data = await fetchCatalogJson(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(googleQuery)}&maxResults=5`);
    const item = (Array.isArray(data.items) ? data.items : []).map((entry) => entry.volumeInfo || {}).find((info) =>
      isbn ? (info.industryIdentifiers || []).some((id) => isbn13(id.identifier) === isbn)
        : titlesMatch(info.title, book.title) && authorsMatch(book.author, (info.authors || []).join(" ")));
    if (item) {
      const image = item.imageLinks && (item.imageLinks.thumbnail || item.imageLinks.smallThumbnail);
      if (image) found.cover = safeRemoteImage(String(image).replace(/^http:/, "https:").replace("&edge=curl", ""));
      found.totalPages = Number(item.pageCount) > 0 ? Math.round(Number(item.pageCount)) : 0;
      found.description = typeof item.description === "string" ? item.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "";
      found.genres = (Array.isArray(item.categories) ? item.categories : []).flatMap((category) => String(category).split("/"))
        .map((genre) => genre.trim()).filter(Boolean).slice(0, 3);
      found.ratings.google = { value: item.averageRating, count: item.ratingsCount, url: String(item.infoLink || item.canonicalVolumeLink || "").replace(/^http:/, "https:") };
    }
  } catch (error) {
    console.warn("Google Books neodpovedá:", error.message);
  }
  {
    try {
      const params = new URLSearchParams({ fields: "key,title,author_name,cover_i,number_of_pages_median,ratings_average,ratings_count,subject", limit: "5" });
      if (isbn) params.set("isbn", isbn);
      else {
        params.set("title", book.title);
        if (book.author) params.set("author", book.author);
      }
      const data = await fetchCatalogJson(`https://openlibrary.org/search.json?${params}`);
      const item = (Array.isArray(data.docs) ? data.docs : []).find((doc) =>
        isbn || (titlesMatch(doc.title, book.title) && authorsMatch(book.author, (doc.author_name || []).join(" "))));
      if (item) {
        // Obálka z Open Library je väčšia než náhľad z Google Books.
        if (item.cover_i) found.cover = `https://covers.openlibrary.org/b/id/${Number(item.cover_i)}-L.jpg`;
        if (!found.totalPages && Number(item.number_of_pages_median) > 0) found.totalPages = Math.round(Number(item.number_of_pages_median));
        // Žánre z Open Library len vtedy, keď ich Google Books nemá; témy bývajú dlhé, berú sa krátke.
        if (!found.genres.length && Array.isArray(item.subject)) {
          found.genres = item.subject.map((subject) => String(subject).trim())
            .filter((subject) => subject && subject.length <= 30 && !/[,:=]/.test(subject)).slice(0, 3);
        }
        found.ratings.openlibrary = { value: item.ratings_average, count: item.ratings_count, url: /^\/works\/\w+$/.test(String(item.key)) ? `https://openlibrary.org${item.key}` : "" };
      }
    } catch (error) {
      console.warn("Open Library neodpovedá:", error.message);
    }
  }
  found.ratings = normalizeCatalogRatings(found.ratings);
  return found.cover || found.totalPages || found.description || found.genres.length || Object.keys(found.ratings).length ? found : null;
}

// Zmena knihy z dopĺňania: pri knihách z appky sa len zapíše do zoznamu zmien, ktoré si appka stiahne.
async function applyMartinusJobUpdate(email, job, bookId, build) {
  if (job.books) {
    const current = job.books.get(bookId);
    if (!current) return;
    const update = build(current);
    const next = normalizeBook(update, current);
    job.books.set(bookId, next);
    job.updates.push({ id: bookId, update: Object.fromEntries(Object.keys(update).map((key) => [key, next[key]])) });
    return;
  }
  await serializedWrite(async () => {
    const data = await readLibrary(email);
    const index = data.books.findIndex((item) => item.id === bookId);
    if (index < 0) return;
    data.books[index] = normalizeBook(build(data.books[index]), data.books[index]);
    await writeLibrary(data, email);
  });
}

async function runMartinusJob(email, job) {
  let failures = 0;
  const brand = canUseBrandSources(email);
  try {
    // Knihy poslala appka (knižnica na Drive) alebo, pri starej appke, knižnica na serveri.
    const source = job.books ? [...job.books.values()] : (await readLibrary(email)).books;
    const queue = source.filter((book) => martinusJobCandidate(book, job.site)).map((book) => book.id);
    job.total = queue.length;
    for (const bookId of queue) {
      if (job.stopRequested) { job.message = "Zastavené."; break; }
      const book = job.books ? job.books.get(bookId) : (await readLibrary(email)).books.find((item) => item.id === bookId);
      job.done += 1;
      if (!book) continue;
      job.current = book.title;
      try {
        const needsBase = bookNeedsBaseData(book);
        const needsSite = bookNeedsSiteRating(book, job.site);
        let martinus = null;
        let catalog = null;
        if (needsBase) {
          let linked = null;
          try { linked = brand && book.martinusUrl ? parseMartinusUrl(book.martinusUrl) : null; } catch { linked = null; }
          if (linked) {
            const page = await fetchMartinusPage(linked);
            martinus = extractMartinusBook(page.html, page.url);
          } else if (brand && isbn13(book.isbn)) {
            martinus = await findMartinusBookByIsbn(isbn13(book.isbn));
          }
          if (brand && !martinus && !linked) martinus = await findMartinusBookByTitle(book);
          const merged = { ...book, ...(martinus ? {
            cover: book.cover || martinus.cover || "",
            description: book.description || martinus.description || "",
            totalPages: Number(book.totalPages) > 0 ? book.totalPages : martinus.totalPages || 0,
            genres: Array.isArray(book.genres) && book.genres.length ? book.genres : martinus.genres || []
          } : {}) };
          const stillMissing = !merged.cover || !merged.description || !(Number(merged.totalPages) > 0) || !(merged.genres || []).length;
          catalog = stillMissing || book.ratings === undefined ? await findCatalogBook(book) : null;
        }
        let siteRating = null;
        if (needsSite) {
          try {
            siteRating = await findSiteRating(job.site, book);
          } catch (error) {
            console.warn(`Hodnotenie zo stránky ${job.site} sa nepodarilo načítať:`, error.message);
          }
        }
        await applyMartinusJobUpdate(email, job, bookId, (current) => {
          const update = {};
          const ratings = { ...(current.ratings || {}) };
          if (needsBase) {
            const hasGenres = Array.isArray(current.genres) && current.genres.length;
            const sources = [martinus, catalog].filter(Boolean);
            const pick = (field) => sources.map((source) => source[field]).find((value) => Array.isArray(value) ? value.length : value);
            Object.assign(update, {
              dataChecked: dataCheckVersion,
              cover: current.cover || pick("cover") || "",
              description: current.description || pick("description") || "",
              totalPages: Number(current.totalPages) > 0 ? current.totalPages : pick("totalPages") || 0,
              genres: hasGenres ? current.genres : pick("genres") || []
            });
            if (catalog) Object.assign(ratings, catalog.ratings);
            if (martinus) {
              Object.assign(update, {
                martinusUrl: current.martinusUrl || martinus.martinusUrl,
                martinusRating: martinus.rating || null,
                format: martinus.format || current.format,
                martinusFormatChecked: true,
                isbn: current.isbn || martinus.isbn || ""
              });
            } else if (brand) {
              update.martinusMissing = true;
            }
          }
          if (needsSite) {
            if (siteRating) ratings[job.site] = siteRating;
            update.ratingsChecked = [...new Set([...(Array.isArray(current.ratingsChecked) ? current.ratingsChecked : []), job.site])];
          }
          update.ratings = ratings;
          return update;
        });
        if (martinus || catalog || siteRating) {
          job.matched += 1;
        } else {
          job.missing += 1;
          // Zoznam nenájdených titulov, aby bolo jasné, ktoré knihy treba doplniť ručne.
          if (job.missingBooks.length < 500) job.missingBooks.push({ id: book.id, title: book.title, author: book.author || "" });
        }
        failures = 0;
      } catch (error) {
        failures += 1;
        console.warn("Údaje o knihe sa nepodarilo doplniť:", error.message);
        if (failures >= 3) { job.message = "Zdroje neodpovedajú, načítanie sa prerušilo. Skús to neskôr."; break; }
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (!job.message) job.message = "Hotovo.";
  } catch (error) {
    console.error("Načítanie údajov o knihách zlyhalo:", error);
    job.message = "Načítanie údajov zlyhalo. Skús to neskôr.";
  } finally {
    job.running = false;
    job.current = "";
    job.finishedAt = new Date().toISOString();
  }
}

// ---- Stopky: stav sa drží pri účte, aby ich videli všetky zariadenia ----
// Server čas nepočíta, len uchová knihu, čas spustenia a nazbierané sekundy. Platí posledná zmena.
const timerStates = new Map();

function userTimerFile(email) {
  return path.join(path.dirname(userLibraryFile(email)), "timer.json");
}

function normalizeTimerState(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const startedAt = Number(input.startedAt);
  const startPage = Number.parseInt(input.startPage, 10);
  const updatedAt = Number(input.updatedAt);
  return {
    bookId: String(input.bookId || "").slice(0, 100),
    elapsed: Math.min(30 * 86400, Math.max(0, Math.round(Number(input.elapsed) || 0))),
    startedAt: Number.isFinite(startedAt) && startedAt > 0 ? Math.round(startedAt) : null,
    ...(Number.isInteger(startPage) && startPage >= 0 ? { startPage } : {}),
    // Hodiny zariadenia nesmú predbehnúť server, inak by jeho stav už nikto neprepísal.
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? Math.min(Math.round(updatedAt), Date.now() + 60000) : Date.now()
  };
}

async function readTimerState(email) {
  if (timerStates.has(email)) return timerStates.get(email);
  let state = null;
  try {
    state = normalizeTimerState(JSON.parse(await fs.readFile(userTimerFile(email), "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Stav stopiek sa nepodarilo načítať:", error.message);
  }
  timerStates.set(email, state);
  return state;
}

app.get("/api/timer", async (req, res, next) => {
  try {
    res.json({ timer: await readTimerState(req.user.email), serverTime: Date.now() });
  } catch (error) {
    next(error);
  }
});

app.put("/api/timer", async (req, res, next) => {
  try {
    const incoming = normalizeTimerState(req.body);
    if (!incoming) return res.status(400).json({ error: "Stav stopiek nemá očakávaný formát." });
    const current = await readTimerState(req.user.email);
    if (current && current.updatedAt > incoming.updatedAt) {
      return res.status(409).json({ timer: current, serverTime: Date.now() });
    }
    timerStates.set(req.user.email, incoming);
    const filePath = userTimerFile(req.user.email);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, `${JSON.stringify(incoming)}\n`, "utf8");
    res.json({ timer: incoming, serverTime: Date.now() });
  } catch (error) {
    next(error);
  }
});

app.get("/api/martinus-sync", (req, res) => {
  const job = martinusJobs.get(req.user.email);
  const since = Math.max(0, Number.parseInt(req.query.since, 10) || 0);
  res.json({ ...martinusJobStatus(job), updates: job && job.updates ? job.updates.slice(since) : [], updateCount: job && job.updates ? job.updates.length : 0 });
});

app.post("/api/martinus-sync", (req, res) => {
  const existing = martinusJobs.get(req.user.email);
  if (req.body && req.body.action === "stop") {
    if (existing && existing.running) existing.stopRequested = true;
    return res.json(martinusJobStatus(existing));
  }
  if (existing && existing.running) return res.json(martinusJobStatus(existing));
  const requestedSite = typeof (req.body && req.body.site) === "string" ? req.body.site.slice(0, 30) : "";
  // Goodreads a Databáze knih sa čítajú zo stránok, preto len pre účty so značkovými zdrojmi.
  const site = ratingSites.has(requestedSite) && !canUseBrandSources(req.user.email) ? "" : requestedSite;
  const job = { running: true, stopRequested: false, site, total: 0, done: 0, matched: 0, missing: 0, missingBooks: [], current: "", message: "", finishedAt: "" };
  if (req.body && Array.isArray(req.body.books)) {
    job.books = new Map(booksFromRequest(req.body.books).map((book) => [book.id, book]));
    job.updates = [];
  }
  martinusJobs.set(req.user.email, job);
  runMartinusJob(req.user.email, job);
  res.status(202).json(martinusJobStatus(job));
});

app.get("/api/shelves", async (req, res, next) => {
  try {
    const data = await readLibrary(req.user.email);
    res.json({ shelves: normalizeShelves(data.shelves) });
  } catch (error) {
    next(error);
  }
});

app.put("/api/shelves", async (req, res, next) => {
  try {
    if (!req.body || !Array.isArray(req.body.shelves)) return res.status(400).json({ error: "Chýba zoznam políc." });
    const shelves = normalizeShelves(req.body.shelves);
    await serializedWrite(async () => {
      const data = await readLibrary(req.user.email);
      await writeLibrary({ ...data, shelves }, req.user.email);
    });
    res.json({ shelves });
  } catch (error) {
    next(error);
  }
});

app.post("/api/books", async (req, res, next) => {
  try {
    const book = normalizeBook(req.body);
    let duplicate;
    await serializedWrite(async () => {
      const data = await readLibrary(req.user.email);
      duplicate = findDuplicateBook(data.books, book);
      if (duplicate) return;
      // Nová kniha nikdy neprevezme ID inej knihy.
      if (data.books.some((item) => item.id === book.id)) book.id = randomUUID();
      data.books.unshift(book);
      await writeLibrary(data, req.user.email);
    });
    if (duplicate) return res.status(409).json({ error: duplicateBookError(duplicate), duplicateBook: duplicate });
    res.status(201).json(book);
  } catch (error) {
    if (error.message.includes("povinný") || error.message.includes("príliš dlhý") || error.message.includes("objekt")) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.put("/api/books/:id", async (req, res, next) => {
  try {
    let updated;
    let duplicate;
    let conflictBook;
    let unchangedBook;
    const expectedUpdatedAt = req.get("if-match");
    await serializedWrite(async () => {
      const data = await readLibrary(req.user.email);
      const index = data.books.findIndex((book) => book.id === req.params.id);
      if (index < 0) return;
      unchangedBook = data.books[index];
      if (expectedUpdatedAt && (data.books[index].updatedAt || "__missing__") !== expectedUpdatedAt) {
        conflictBook = data.books[index];
        return;
      }
      updated = normalizeBook(req.body, data.books[index]);
      duplicate = findDuplicateBook(data.books, updated, updated.id);
      // Duplicita, ktorá v knižnici už bola, neblokuje úpravu (napr. uloženie čítania); blokuje sa len nová.
      if (duplicate && findDuplicateBook(data.books, data.books[index], updated.id) === duplicate) duplicate = null;
      if (duplicate) return;
      data.books[index] = updated;
      await writeLibrary(data, req.user.email);
    });
    if (conflictBook) return res.status(409).json({ error: "Kniha sa medzitým zmenila na serveri.", currentBook: conflictBook });
    if (!updated) return res.status(404).json({ error: "Kniha sa nenašla." });
    if (duplicate) return res.status(409).json({
      error: duplicateBookError(duplicate),
      duplicateBook: duplicate,
      currentBook: unchangedBook
    });
    res.json(updated);
  } catch (error) {
    if (error.message.includes("povinný") || error.message.includes("príliš dlhý") || error.message.includes("objekt")) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.delete("/api/books/:id", async (req, res, next) => {
  try {
    let removed = false;
    let conflictBook;
    const expectedUpdatedAt = req.get("if-match");
    await serializedWrite(async () => {
      const data = await readLibrary(req.user.email);
      const currentBook = data.books.find((book) => book.id === req.params.id);
      if (currentBook && expectedUpdatedAt && (currentBook.updatedAt || "__missing__") !== expectedUpdatedAt) {
        conflictBook = currentBook;
        return;
      }
      const remaining = data.books.filter((book) => book.id !== req.params.id);
      if (remaining.length === data.books.length) return;
      data.books = remaining;
      await writeLibrary(data, req.user.email);
      removed = true;
    });
    if (conflictBook) return res.status(409).json({ error: "Kniha sa medzitým zmenila na serveri.", currentBook: conflictBook });
    if (!removed) return res.status(404).json({ error: "Kniha sa nenašla." });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

// CSV v stĺpcoch, ktoré poznajú Goodreads a StoryGraph, doplnené o údaje TyCitaj.
function exportCsv(books) {
  const cell = (value) => {
    const text = value === undefined || value === null ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const day = (value) => {
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return "";
    const date = new Date(time);
    return `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`;
  };
  const shelves = { "Prečítané": "read", "Čítam": "currently-reading", "Pozastavené": "paused", "Nedočítané": "did-not-finish", "Chcem čítať": "to-read", "Čaká na vydanie": "to-read", "V očakávaní": "to-read" };
  const bindings = { "Pevná väzba": "Hardcover", "Mäkká väzba": "Paperback", "E-kniha": "ebook", "Audiokniha": "Audiobook", "Papierová": "Paperback" };
  const header = ["Title", "Author", "ISBN", "ISBN13", "My Rating", "Average Rating", "Binding", "Number of Pages", "Date Read", "Date Added",
    "Exclusive Shelf", "Bookshelves", "My Review", "Stav", "Aktuálna strana", "Minúty čítania", "Počet čítaní", "Vlastníctvo", "Odkaz", "Štítky"];
  const rows = books.map((book) => {
    const isbn = normalizeIsbn(book.isbn);
    const sessions = Array.isArray(book.sessions) ? book.sessions : [];
    const lastSession = sessions.reduce((latest, session) => {
      const time = Date.parse(session.date);
      return Number.isFinite(time) && time > latest ? time : latest;
    }, 0);
    const completed = book.status === "Prečítané" ? book.completedAt || (lastSession ? new Date(lastSession).toISOString() : "") : "";
    return [
      book.title, book.author, isbn.length === 10 ? isbn : "", isbn.length === 13 ? isbn : "",
      Number(book.rating) > 0 ? Math.round(Number(book.rating)) : "",
      book.martinusRating && book.martinusRating.value ? book.martinusRating.value : "",
      bindings[book.format] || "", book.totalPages || "", day(completed), day(book.createdAt),
      shelves[book.status] || "to-read", (Array.isArray(book.genres) ? book.genres : []).join(", "), book.notes || "",
      book.status, book.currentPage || "", sessions.reduce((total, session) => total + (Number(session.minutes) || 0), 0) || "",
      sessions.length || "", book.ownership, book.martinusUrl || "", userTags(book).join(", ")
    ].map(cell).join(",");
  });
  return `\ufeff${[header.map(cell).join(","), ...rows].join("\r\n")}\r\n`;
}

app.get("/api/export", async (req, res, next) => {
  try {
    const data = await readLibrary(req.user.email);
    if (req.query.format === "zip" || req.query.format === "bookmory") {
      const archive = await exportBookmory(data.books);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.zip"');
      return res.send(archive);
    }
    if (req.query.format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.csv"');
      return res.send(exportCsv(data.books));
    }
    if (req.query.format && req.query.format !== "json") {
      return res.status(400).json({ error: "Vyber formát JSON, CSV alebo ZIP." });
    }
    res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.json"');
    res.json({ ...data, exportedAt: new Date().toISOString() });
  } catch (error) {
    next(error);
  }
});

// Rovnaké ID v importe: tá istá kniha sa zlúči (ostane novšia verzia, záznamy čítania sa spoja),
// iná kniha s tým istým ID dostane nové ID. Import kvôli tomu nezlyhá.
function resolveImportDuplicates(books) {
  const byId = new Map();
  const result = [];
  let duplicates = 0;
  for (const book of books) {
    const index = byId.get(book.id);
    if (index === undefined) {
      byId.set(book.id, result.length);
      result.push(book);
      continue;
    }
    duplicates += 1;
    const kept = result[index];
    if (findDuplicateBook([kept], book)) {
      const newer = (Date.parse(book.updatedAt) || 0) >= (Date.parse(kept.updatedAt) || 0) ? book : kept;
      const seen = new Set();
      const sessions = [...(kept.sessions || []), ...(book.sessions || [])].filter((session) => {
        const key = JSON.stringify(session);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      result[index] = { ...newer, sessions };
    } else {
      const renamed = { ...book, id: randomUUID() };
      byId.set(renamed.id, result.length);
      result.push(renamed);
    }
  }
  return { books: result, duplicates };
}

function decodeBookmoryUpload(value) {
  if (typeof value !== "string" || !value || value.length > 11_184_812 ||
      value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new BookmoryFormatError("Bookmory súbor sa nepodarilo načítať.");
  }
  const bytes = Buffer.from(value, "base64");
  if (!bytes.length || bytes.length > 8 * 1024 * 1024 || bytes.toString("base64") !== value) {
    throw new BookmoryFormatError("Bookmory súbor je neplatný alebo väčší ako 8 MB.");
  }
  return bytes;
}

app.post("/api/import/preview", async (req, res, next) => {
  try {
    if (!req.body || req.body.format !== "bookmory") {
      return res.status(400).json({ error: "Náhľad podporuje iba súbor Bookmory." });
    }
    const books = await importBookmory(decodeBookmoryUpload(req.body.file));
    res.json({ imported: books.length });
  } catch (error) {
    if (error instanceof BookmoryFormatError) return res.status(400).json({ error: error.message });
    next(error);
  }
});

app.post("/api/import", async (req, res, next) => {
  try {
    const importedBooks = req.body && req.body.format === "bookmory"
      ? await importBookmory(decodeBookmoryUpload(req.body.file))
      : null;
    const books = importedBooks || (Array.isArray(req.body) ? req.body : req.body && req.body.books);
    if (!Array.isArray(books)) return res.status(400).json({ error: "Import musí obsahovať zoznam kníh." });
    const { books: normalized, duplicates } = resolveImportDuplicates(books.map((book) => normalizeBook(book, book)));
    // Záloha TyCitaj nesie aj vlastné poličky; iný formát ich nemá, vtedy ostanú doterajšie.
    const importedShelves = !importedBooks && req.body && Array.isArray(req.body.shelves) ? normalizeShelves(req.body.shelves) : null;
    await serializedWrite(async () => {
      const shelves = importedShelves || normalizeShelves((await readLibrary(req.user.email)).shelves);
      await writeLibrary({ version: 1, books: normalized, shelves }, req.user.email);
    });
    res.json({ imported: normalized.length, duplicates });
  } catch (error) {
    if (error instanceof BookmoryFormatError) return res.status(400).json({ error: error.message });
    if (error.message.includes("povinný") || error.message.includes("príliš dlhý") || error.message.includes("objekt")) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({ error: "Požiadavka neobsahuje platný JSON." });
  }
  console.error(error);
  res.status(500).json({ error: "Operácia zlyhala. Skontrolujte serverové logy." });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`TyCitaj počúva na porte ${port}`);
  loadCatalog().catch((error) => console.error("Katalóg kníh sa nepodarilo pripraviť:", error.message));
});
