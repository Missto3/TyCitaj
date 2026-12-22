// Settings read from the environment once at start: paths, Google sign-in, allowed accounts, keys.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const path = require("node:path");
const { createHash } = require("node:crypto");

require("dotenv").config();

const rootDir = path.join(__dirname, "..");

const port = Number(process.env.PORT) || 3000;
// Content policy of the pages: "report" only reports, "enforce" stops what is not allowed, "off" sends none.
const cspMode = ["enforce", "report", "off"].includes(String(process.env.CSP_MODE || "").trim()) ? String(process.env.CSP_MODE).trim() : "report";
const dataFile = path.resolve(process.env.DATA_FILE || path.join(rootDir, "data", "library.json"));
const dataDir = path.dirname(dataFile);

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

let googleAuthConfig = null;

// ---- Google Drive: knižnica je u používateľa, server drží len zašifrovaný refresh token ----
const driveScope = "https://www.googleapis.com/auth/drive.file";
const tokenKey = (() => {
  const raw = (process.env.TOKEN_ENCRYPTION_KEY || "").trim();
  if (raw) return createHash("sha256").update(raw).digest();
  // Bez vlastného kľúča sa odvodí z tajomstva OAuth klienta; po jeho zmene sa treba znova prihlásiť.
  return googleClientSecret ? createHash("sha256").update(`tycitaj-drive-token:${googleClientSecret}`).digest() : null;
})();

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

module.exports = {
  brandCoverPattern, canUseBrandSources, cspMode, dataDir, dataFile, driveScope, googleAuthConfig, port, primaryEmail,
  rootDir, tokenKey
};
