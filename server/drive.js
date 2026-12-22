// Google Drive link of an account: the encrypted refresh token and the short-lived access token.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const fs = require("node:fs/promises");
const path = require("node:path");
const { createCipheriv, createDecipheriv, randomBytes, randomUUID } = require("node:crypto");
const { driveScope, googleAuthConfig, tokenKey } = require("./config");
const { userLibraryFile } = require("./storage");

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

// Writes of one account's file go one after another: two sign-ins of the same account at the same moment
// would otherwise replace the file at once, which Windows refuses (EPERM) and the sign-in fails.
const driveAccountWrites = new Map();
async function writeDriveAccount(email, record) {
  const filePath = userDriveFile(email);
  const write = (driveAccountWrites.get(filePath) || Promise.resolve()).catch(() => {}).then(async () => {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const temporaryFile = `${filePath}.${randomUUID()}.tmp`;
    await fs.writeFile(temporaryFile, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
    await fs.rename(temporaryFile, filePath);
  });
  driveAccountWrites.set(filePath, write);
  try {
    await write;
  } finally {
    if (driveAccountWrites.get(filePath) === write) driveAccountWrites.delete(filePath);
  }
}

async function isMigratedToDrive(email) {
  if (migratedUsers.has(email)) return true;
  const account = await readDriveAccount(email);
  if (!account.migratedAt) return false;
  migratedUsers.add(email);
  return true;
}

// Krátkodobý prístup k Drive pre appku. Server knižnicu nevidí: appka ju číta a zapisuje na Drive sama.
async function sendDriveToken(req, res, next) {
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
}

module.exports = {
  driveAccessTokens, isMigratedToDrive, migratedUsers, readDriveAccount, sealText, sendDriveToken,
  writeDriveAccount
};
