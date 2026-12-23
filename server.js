// TyCitaj server: the list of routes in the order they are tried. What each route does is in server/*.js.
// The order matters: everything under /api after requireSession needs a signed-in account.

const express = require("express");
const { port } = require("./server/config");
const {
  largeBodyRoutes, logPolicyReport, readBody, readLargeBody, readPolicyReport, securityHeaders
} = require("./server/security");
const { redirectToLocalCover, sendCover } = require("./server/covers");
const { sendDriveToken } = require("./server/drive");
const { saveTimer, sendTimer } = require("./server/timer");
const {
  exchangeNativeTicket, finishGoogleSignIn, requireSession, saveSessionsNow, sendAuthStatus, signOut,
  startGoogleSignIn
} = require("./server/auth");
const { addCatalogBooks, loadCatalog, sendCatalogBook } = require("./server/shared-catalog");
const {
  addBook, deleteBook, finishLegacyMigration, listBooks, listShelves, refuseMigratedLibrary, saveShelves,
  sendLegacyBackups, sendLegacyLibrary, updateBook
} = require("./server/library");
const { deleteShare, listShares, saveShare, sendShare, sendSharePage } = require("./server/shares");
const {
  completeBookData, limitScraping, lookupDatabazeKnihIsbn, lookupLink, lookupMartinusIsbn,
  lookupMartinusLink, searchGoogleBooks, searchMartinus
} = require("./server/lookup");
const { lookupSeries } = require("./server/series");
const { sendEnrichStatus, startEnrichJob } = require("./server/enrich-job");
const { exportFile, exportLibrary, importFile, importLibrary, previewImport } = require("./server/import-export");
const {
  guardBrandMark, legalPages, markImmutableAssets, publicDir, sendAssetLinks, sendCapacitorScript, sendIndex,
  sendLegalPage, sendServiceWorker
} = require("./server/static");

const app = express();
app.disable("x-powered-by");

// ---- Every request ----
app.use(securityHeaders);
app.use(readBody);
app.post("/csp-report", readPolicyReport, logPolicyReport);

// ---- Pages and files, no sign-in ----
app.get("/capacitor.js", sendCapacitorScript);
app.get("/covers/:name", sendCover);
app.get("/images/martinus-mark.png", guardBrandMark);
app.get(Object.keys(legalPages), sendLegalPage);
app.get(["/s/:id", "/s/:id/:slug"], sendSharePage);
app.get("/.well-known/assetlinks.json", sendAssetLinks);
app.get(["/", "/index.html"], sendIndex);
app.get("/service-worker.js", sendServiceWorker);
app.use(["/css", "/js"], markImmutableAssets);
app.use(express.static(publicDir));

// ---- Sign-in ----
app.get("/api/auth/status", sendAuthStatus);
app.get("/auth/google", startGoogleSignIn);
app.get("/auth/google/callback", finishGoogleSignIn);
app.post("/api/auth/native/exchange", exchangeNativeTicket);

// ---- From here on: signed-in accounts only ----
app.use("/api", requireSession);
app.use(largeBodyRoutes, readLargeBody);
app.use("/api", limitScraping);
app.post("/api/auth/logout", signOut);
app.get("/api/drive/token", sendDriveToken);

// ---- Library kept on this server before the move to Google Drive ----
app.get("/api/legacy-library", sendLegacyLibrary);
app.get("/api/legacy-library/backup", sendLegacyBackups);
app.post("/api/legacy-library/done", finishLegacyMigration);
app.use(["/api/books", "/api/shelves", "/api/timer", "/api/import", "/api/export"], refuseMigratedLibrary);

// ---- Shared shelves, catalogue, files ----
app.get("/api/shares", listShares);
app.post("/api/shares", saveShare);
app.delete("/api/shares/:id", deleteShare);
app.get("/api/shares/:id", sendShare);
app.post("/api/catalog/books", addCatalogBooks);
app.post("/api/files/export", exportFile);
app.post("/api/files/import", importFile);
app.get("/api/books", listBooks);

// ---- Book lookup ----
app.post("/api/lookup/martinus", lookupMartinusLink);
app.get("/api/lookup/google-books", searchGoogleBooks);
app.get("/api/cover-local", redirectToLocalCover);
app.get("/api/catalog/isbn/:isbn", sendCatalogBook);
app.post("/api/lookup/complete", completeBookData);
app.post("/api/lookup/series", lookupSeries);
app.post("/api/lookup/databazeknih-isbn", lookupDatabazeKnihIsbn);
app.post("/api/lookup/link", lookupLink);
app.post("/api/lookup/martinus-search", searchMartinus);
app.post("/api/lookup/martinus-isbn", lookupMartinusIsbn);

// ---- Timer, background data job, the rest of the old server library ----
app.get("/api/timer", sendTimer);
app.put("/api/timer", saveTimer);
app.get("/api/martinus-sync", sendEnrichStatus);
app.post("/api/martinus-sync", startEnrichJob);
app.get("/api/shelves", listShelves);
app.put("/api/shelves", saveShelves);
app.post("/api/books", addBook);
app.put("/api/books/:id", updateBook);
app.delete("/api/books/:id", deleteBook);
app.get("/api/export", exportLibrary);
app.post("/api/import/preview", previewImport);
app.post("/api/import", importLibrary);

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({ error: "Požiadavka neobsahuje platný JSON." });
  }
  if (error && error.type === "entity.too.large") {
    return res.status(413).json({ error: "Požiadavka je príliš veľká." });
  }
  console.error(error);
  res.status(500).json({ error: "Operácia zlyhala. Skontrolujte serverové logy." });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`TyCitaj počúva na porte ${port}`);
  loadCatalog().catch((error) => console.error("Katalóg kníh sa nepodarilo pripraviť:", error.message));
});

// A stop of the container (docker compose up --build) keeps everyone signed in.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    saveSessionsNow();
    process.exit(0);
  });
}
