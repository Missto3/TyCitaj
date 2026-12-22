// Security headers of every answer, the content policy (CSP) of the pages and the size limits of request bodies.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const express = require("express");
const { cspMode, googleAuthConfig } = require("./config");

// What a page may load. Styles stay 'unsafe-inline': the app sets style attributes and writes the theme as a <style>.
const sharedPolicy = [
  "default-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // Google Drive and Google Books, Open Library search, the check for a new Android version.
  "connect-src 'self' https://www.googleapis.com https://openlibrary.org https://api.github.com",
  "worker-src 'self'",
  "manifest-src 'self'"
];
// The static pages (legal, shared shelf, Android download) carry small scripts of their own in the page.
const pagePolicy = [...sharedPolicy, "script-src 'self' 'unsafe-inline'"].join("; ");
// The app runs only files from this server; its one script in the page is the import map, allowed by its hash.
function appPolicy(importMapHash) {
  return [...sharedPolicy, `script-src 'self' 'sha256-${importMapHash}'`].join("; ");
}

// CSP_MODE=report (the default) only reports what the policy would stop, enforce stops it, off sends no policy.
function setContentPolicy(res, policy) {
  res.removeHeader("Content-Security-Policy");
  res.removeHeader("Content-Security-Policy-Report-Only");
  if (cspMode === "off") return;
  res.set(cspMode === "enforce" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only", `${policy}; report-uri /csp-report`);
}

function securityHeaders(req, res, next) {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  res.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=(), payment=(), usb=()");
  if (googleAuthConfig && googleAuthConfig.secureCookies) res.set("Strict-Transport-Security", "max-age=31536000");
  setContentPolicy(res, pagePolicy);
  next();
}

// The browser reports here what the policy stopped (or would stop). At most 30 lines an hour reach the log.
const readPolicyReport = express.json({ type: ["application/csp-report", "application/reports+json", "application/json"], limit: "20kb" });
let reportHour = 0;
let reportCount = 0;
function logPolicyReport(req, res) {
  const hour = Math.floor(Date.now() / 3600000);
  if (hour !== reportHour) {
    reportHour = hour;
    reportCount = 0;
  }
  const body = Array.isArray(req.body) ? req.body[0] && req.body[0].body : req.body && req.body["csp-report"];
  if (body && typeof body === "object" && (reportCount += 1) <= 30) {
    const clean = (value) => String(value || "").replace(/[\r\n]+/g, " ").slice(0, 300);
    console.warn("CSP:", clean(body["effective-directive"] || body.effectiveDirective || body["violated-directive"]),
      "blocked", clean(body["blocked-uri"] || body.blockedURL), "on", clean(body["document-uri"] || body.documentURL));
  }
  res.status(204).end();
}

// Request bodies: small everywhere; the routes that carry a whole library (with uploaded covers) take a large one,
// and only after sign-in.
const largeBodyRoutes = ["/api/files", "/api/import", "/api/martinus-sync", "/api/shares", "/api/catalog/books", "/api/books"];
const readSmallBody = express.json({ limit: "200kb" });
const readLargeBody = express.json({ limit: "40mb" });
function takesLargeBody(req) {
  return largeBodyRoutes.some((route) => req.path === route || req.path.startsWith(`${route}/`));
}
function readBody(req, res, next) {
  if (takesLargeBody(req) || req.path === "/csp-report") return next();
  readSmallBody(req, res, next);
}

module.exports = {
  appPolicy, largeBodyRoutes, logPolicyReport, readBody, readLargeBody, readPolicyReport, securityHeaders, setContentPolicy
};
