// Sign-in with Google (web and Android), sessions, cookies and the guard of /api.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const fsSync = require("node:fs");
const path = require("node:path");
const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");
const { canUseBrandSources, dataDir, driveScope, googleAuthConfig, tokenKey } = require("./config");
const { driveAccessTokens, readDriveAccount, sealText, writeDriveAccount } = require("./drive");

// Sessions survive a restart of the server: they are kept in data/sessions.json. The file holds only a hash of
// each session id, so reading it does not let anyone sign in.
const sessionsFile = path.join(dataDir, "sessions.json");
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const sessions = loadSessions();
let sessionsSaveTimer = null;

function sessionKey(id) {
  return createHash("sha256").update(String(id)).digest("hex");
}

function loadSessions() {
  const loaded = new Map();
  try {
    const data = JSON.parse(fsSync.readFileSync(sessionsFile, "utf8"));
    for (const [key, session] of Object.entries((data && data.sessions) || {})) {
      if (/^[0-9a-f]{64}$/.test(key) && session && typeof session.email === "string" && Number(session.expiresAt) > Date.now()) {
        loaded.set(key, {
          email: session.email,
          name: String(session.name || session.email).slice(0, 200),
          picture: typeof session.picture === "string" && session.picture.startsWith("https://") ? session.picture : "",
          expiresAt: Number(session.expiresAt)
        });
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Sessions could not be read, everyone signs in again:", error.message);
  }
  return loaded;
}

// Written right away on shutdown, otherwise a moment after the last change.
function saveSessionsNow() {
  clearTimeout(sessionsSaveTimer);
  sessionsSaveTimer = null;
  const temporaryFile = `${sessionsFile}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    fsSync.mkdirSync(dataDir, { recursive: true });
    fsSync.writeFileSync(temporaryFile, `${JSON.stringify({ version: 1, sessions: Object.fromEntries(sessions) })}\n`, { encoding: "utf8", mode: 0o600 });
    fsSync.renameSync(temporaryFile, sessionsFile);
  } catch (error) {
    fsSync.rmSync(temporaryFile, { force: true });
    console.error("Sessions could not be saved:", error.message);
  }
}

function scheduleSessionsSave() {
  if (sessionsSaveTimer) return;
  sessionsSaveTimer = setTimeout(saveSessionsNow, 500);
  sessionsSaveTimer.unref();
}

function storeSession(id, session) {
  sessions.set(sessionKey(id), session);
  scheduleSessionsSave();
}

function dropSession(id) {
  if (sessions.delete(sessionKey(id))) scheduleSessionsSave();
}

function dropExpiredSessions() {
  for (const [key, session] of sessions) {
    if (session.expiresAt <= Date.now()) {
      sessions.delete(key);
      scheduleSessionsSave();
    }
  }
}
const nativeOAuthFlows = new Map();
const nativeAuthTickets = new Map();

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
  const session = id && sessions.get(sessionKey(id));
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    dropSession(id);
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
      dropSession(pending.sessionId);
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

function sendAuthStatus(req, res) {
  const session = getSession(req);
  res.json({
    configured: Boolean(googleAuthConfig),
    baseUrl: googleAuthConfig ? googleAuthConfig.baseUrl : null,
    authenticated: Boolean(session),
    user: session ? { email: session.email, name: session.name, picture: session.picture } : null,
    features: session ? { brandSources: canUseBrandSources(session.email), lookup: true, drive: Boolean(tokenKey) } : null
  });
}

function startGoogleSignIn(req, res) {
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
}

async function finishGoogleSignIn(req, res) {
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

    dropExpiredSessions();
    const sessionId = randomBytes(32).toString("base64url");
    storeSession(sessionId, {
      email,
      name: String(user.name || email).slice(0, 200),
      picture: typeof user.picture === "string" && user.picture.startsWith("https://") ? user.picture : "",
      expiresAt: Date.now() + sessionLifetime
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
}

function exchangeNativeTicket(req, res) {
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

  const session = sessions.get(sessionKey(pending.sessionId));
  nativeAuthTickets.delete(ticket);
  if (!session || session.expiresAt <= Date.now()) {
    return res.status(401).json({ error: "Platnosť prihlásenia vypršala. Prihlás sa znova." });
  }
  setCookie(res, "tycitaj_session", pending.sessionId, 7 * 24 * 60 * 60);
  res.json({ authenticated: true });
}

function requireSession(req, res, next) {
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
}

function signOut(req, res) {
  dropSession(req.user.id);
  driveAccessTokens.delete(req.user.email);
  setCookie(res, "tycitaj_session", "", 0);
  res.json({ ok: true });
}

module.exports = {
  exchangeNativeTicket, finishGoogleSignIn, getSession, requireSession, saveSessionsNow, sendAuthStatus, signOut,
  startGoogleSignIn
};
