// Library stored on the device and synced to the user's Google Drive.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "./dom.js";
import {
  currentAccount, offlineStorageAvailable, offlineStore, setBooks, setCustomShelves, setShelvesLoaded, timer
} from "./state.js";
import { showToast } from "./toast.js";
import { bookGenres, bookTime } from "./book-model.js";
import {
  cacheOfflineValue, createLocalId, findLocalDuplicate, getPendingChanges, makeLocalBook, offlineCacheKey, parseBookPayload,
  readOfflineCache, renderDriveSyncRow, setLocalBooks, syncPendingChanges, updateSyncStatus
} from "./offline-queue.js";
import { api } from "./api.js";
import { renderAccountName } from "../features/account.js";
import { mergeDuplicateBooks, recoverLostBooks, repairCompletionDates, sameBookIdentity } from "../features/library-repair.js";
import { adoptRemoteTimer, noteServerTime } from "../features/reading-timer.js";
import { render } from "../app/render.js";

// ---- Library in the device and on the user's Google Drive ----
// The library (books, shelves, timer) is stored in the device (IndexedDB) and synced with the file
// TyCitaj/library.json on the user's Google Drive. The server does not see the library: it only hands out short-lived access to Drive.
// Changes from several devices are merged book by book (the newer edit wins); deleted books remember when they were deleted.
export const DRIVE_FILES = "https://www.googleapis.com/drive/v3/files";

const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

export let driveMode = false;

export let localLibrary = null;

let driveToken = null;

export let driveStatus = "";

export let driveError = "";

export let driveSyncRunning = null;

let driveSyncAgain = false;

let driveSyncTimer = 0;

export let driveLastSyncAt = 0;

let catalogQueue = new Map();

let catalogTimer = 0;

class DriveAuthError extends Error {}

function emptyLocalLibrary() {
  return { version: 2, books: [], deleted: {}, shelves: [], shelvesUpdatedAt: "", timer: null, profile: null, changeSeq: 0, syncedSeq: 0, driveFileId: "", driveFolderId: "", driveVersion: "", migrated: false, legacyCleanup: false };
}

export async function readLocalLibrary(email) {
  try {
    const saved = await readOfflineCache(offlineCacheKey("library", email));
    return saved && Array.isArray(saved.books) ? { ...emptyLocalLibrary(), ...saved } : null;
  } catch (error) {
    console.warn("Knižnicu v zariadení sa nepodarilo načítať.", error);
    return null;
  }
}

export async function saveLocalLibrary() {
  if (!currentAccount || !localLibrary || !offlineStorageAvailable) return;
  try {
    await cacheOfflineValue(offlineCacheKey("library", currentAccount.email), localLibrary);
  } catch {
    // The error is shown in the sync banner (offlineStorageError).
  }
}

export function scheduleDriveSync(delay = 1500) {
  clearTimeout(driveSyncTimer);
  driveSyncTimer = setTimeout(() => { void driveSync(); }, delay);
}

// Bulk changes (a shared shelf with 150 books): save, redraw and sync only once at the end.
let libraryBatch = null;

export async function withLibraryBatch(work) {
  if (libraryBatch || !(driveMode && localLibrary)) return work();
  libraryBatch = [];
  try {
    return await work();
  } finally {
    const changed = libraryBatch;
    libraryBatch = null;
    if (changed.touched) await commitLocalLibrary(changed);
  }
}

export async function commitLocalLibrary(changedBooks = []) {
  if (libraryBatch) {
    libraryBatch.push(...changedBooks);
    libraryBatch.touched = true;
    // The duplicate check during a batch must see the books already added; the redraw comes at the end.
    setBooks(localLibrary.books);
    return;
  }
  localLibrary.changeSeq += 1;
  await saveLocalLibrary();
  setLocalBooks(localLibrary.books);
  scheduleDriveSync();
  if (changedBooks.length) queueCatalogContribution(changedBooks);
  await updateSyncStatus();
}

// The shared TyCitaj catalogue gets bibliographic data only, nothing about reading and no notes.
function queueCatalogContribution(list) {
  for (const book of list) {
    if (!book || !book.isbn || !book.title) continue;
    catalogQueue.set(book.id, {
      isbn: book.isbn,
      title: book.title,
      author: book.author || "",
      totalPages: Number(book.totalPages) || 0,
      cover: /^https:\/\//.test(String(book.cover || "")) ? book.cover : "",
      genres: bookGenres(book)
    });
  }
  clearTimeout(catalogTimer);
  catalogTimer = setTimeout(() => { void flushCatalogContribution(); }, 5000);
}

async function flushCatalogContribution() {
  if (!navigator.onLine || !catalogQueue.size) return;
  const list = [...catalogQueue.values()].slice(0, 3000);
  catalogQueue = new Map();
  try {
    await fetch("/api/catalog/books", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ books: list }) });
  } catch (error) {
    console.warn("Katalóg kníh sa nepodarilo doplniť.", error);
  }
}

export function isLocalLibraryRequest(url, method) {
  const path = url.split("?")[0];
  if (/^\/api\/books(\/[^/]+)?$/.test(path) || path === "/api/shelves") return true;
  if (url === "/api/export" && method === "GET") return true;
  return path === "/api/import" && method === "POST";
}

export async function localLibraryApi(url, method, options) {
  const library = localLibrary;
  const path = url.split("?")[0];
  const bookPath = path.match(/^\/api\/books(?:\/([^/]+))?$/);
  if (bookPath) {
    const bookId = bookPath[1] ? decodeURIComponent(bookPath[1]) : "";
    if (method === "GET") return bookId ? library.books.find((book) => book.id === bookId) || null : library.books;
    if (method === "POST") {
      const book = makeLocalBook(parseBookPayload(options));
      // A new book never takes the ID of another book (the sync would merge them into one).
      if (library.books.some((item) => item.id === book.id)) book.id = createLocalId();
      const duplicate = findLocalDuplicate(book);
      if (duplicate) throw new Error(`Kniha „${duplicate.title}“ už v knižnici existuje.`);
      delete library.deleted[book.id];
      library.books = [book, ...library.books];
      await commitLocalLibrary([book]);
      return book;
    }
    const index = library.books.findIndex((book) => book.id === bookId);
    if (index < 0) throw new Error("Kniha sa nenašla v knižnici.");
    if (method === "PUT") {
      const updated = makeLocalBook(parseBookPayload(options), library.books[index]);
      const duplicate = findLocalDuplicate(updated, updated.id);
      // An edit (such as saving a reading) must not fail on a duplicate that was already in the library; only a new one is blocked.
      if (duplicate && duplicate !== findLocalDuplicate(library.books[index], updated.id)) throw new Error(`Kniha „${duplicate.title}“ už v knižnici existuje.`);
      library.books = library.books.map((book, position) => position === index ? updated : book);
      await commitLocalLibrary([updated]);
      return updated;
    }
    if (method === "DELETE") {
      library.books = library.books.filter((book) => book.id !== bookId);
      library.deleted[bookId] = new Date().toISOString();
      await commitLocalLibrary();
      return null;
    }
  }
  if (path === "/api/shelves") {
    if (method === "PUT") {
      const body = parseBookPayload(options);
      library.shelves = Array.isArray(body.shelves) ? body.shelves : [];
      library.shelvesUpdatedAt = new Date().toISOString();
      await commitLocalLibrary();
    }
    return { shelves: library.shelves };
  }
  if (path === "/api/export") {
    return { version: 1, books: library.books, shelves: library.shelves, exportedAt: new Date().toISOString() };
  }
  if (path === "/api/import") {
    const body = parseBookPayload(options);
    const incoming = (Array.isArray(body.books) ? body.books : []).filter((book) => book && typeof book === "object" && !Array.isArray(book));
    const seen = new Set();
    let duplicates = 0;
    const imported = incoming.map((input) => {
      let book = makeLocalBook(input);
      if (seen.has(book.id)) {
        duplicates += 1;
        book = { ...book, id: createLocalId() };
      }
      seen.add(book.id);
      return book;
    });
    const now = new Date().toISOString();
    for (const book of library.books) if (!seen.has(book.id)) library.deleted[book.id] = now;
    for (const id of seen) delete library.deleted[id];
    library.books = imported;
    if (Array.isArray(body.shelves)) {
      library.shelves = body.shelves;
      library.shelvesUpdatedAt = now;
    }
    await commitLocalLibrary(imported);
    return { imported: imported.length, duplicates };
  }
  throw new Error("Táto požiadavka nie je pre knižnicu v zariadení podporovaná.");
}

async function driveAccessToken() {
  if (driveToken && driveToken.expiresAt - 60000 > Date.now()) return driveToken.accessToken;
  const response = await fetch("/api/drive/token", { credentials: "same-origin" });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401) throw new DriveAuthError(result.error || "Prihlás sa znova.");
  if (!response.ok) throw new Error(result.error || `Prístup ku Google Drive zlyhal (${response.status}).`);
  if (result.serverTime) noteServerTime(result.serverTime);
  driveToken = result;
  return result.accessToken;
}

export async function driveFetch(url, options = {}, retry = true) {
  const token = await driveAccessToken();
  const response = await fetch(url, { ...options, headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` } });
  if (response.status === 401 && retry) {
    driveToken = null;
    return driveFetch(url, options, false);
  }
  if (response.status === 403) {
    const text = await response.text().catch(() => "");
    if (/insufficient|scope|permission/i.test(text) && !/rate|quota/i.test(text)) throw new DriveAuthError("Prístup ku Google Drive nie je povolený.");
    throw new Error("Google Drive teraz neprijíma požiadavky, skúsi sa to znova o chvíľu.");
  }
  if (!response.ok && response.status !== 404) throw new Error(`Google Drive odpovedal chybou ${response.status}.`);
  return response;
}

async function driveQuery(query) {
  const params = new URLSearchParams({ q: query, spaces: "drive", fields: "files(id,version)", orderBy: "modifiedTime desc", pageSize: "10" });
  const response = await driveFetch(`${DRIVE_FILES}?${params}`);
  return (await response.json()).files || [];
}

// The TyCitaj folder and the library.json file; the app sees only files it created itself (drive.file permission).
async function locateDriveFile() {
  if (localLibrary.driveFileId) return localLibrary.driveFileId;
  const folders = await driveQuery("name = 'TyCitaj' and mimeType = 'application/vnd.google-apps.folder' and trashed = false");
  for (const folder of folders) {
    const files = await driveQuery(`name = 'library.json' and '${folder.id}' in parents and trashed = false`);
    if (files.length) {
      localLibrary.driveFolderId = folder.id;
      localLibrary.driveFileId = files[0].id;
      return files[0].id;
    }
  }
  if (folders.length) {
    localLibrary.driveFolderId = folders[0].id;
  } else {
    const response = await driveFetch(`${DRIVE_FILES}?fields=id`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "TyCitaj", mimeType: "application/vnd.google-apps.folder" })
    });
    localLibrary.driveFolderId = (await response.json()).id;
  }
  return "";
}

async function downloadDriveLibrary() {
  const meta = await driveFetch(`${DRIVE_FILES}/${encodeURIComponent(localLibrary.driveFileId)}?fields=id,version,trashed`);
  const info = meta.status === 404 ? null : await meta.json();
  if (!info || info.trashed) {
    localLibrary.driveFileId = "";
    localLibrary.driveVersion = "";
    return null;
  }
  if (String(info.version) === String(localLibrary.driveVersion)) return { unchanged: true, version: String(info.version) };
  const response = await driveFetch(`${DRIVE_FILES}/${encodeURIComponent(localLibrary.driveFileId)}?alt=media`);
  if (response.status === 404) return null;
  let data;
  try {
    data = JSON.parse(await response.text());
  } catch {
    throw new Error("Súbor TyCitaj/library.json na Google Drive je poškodený. Obnov ho z histórie verzií na Drive.");
  }
  if (!data || !Array.isArray(data.books)) throw new Error("Súbor TyCitaj/library.json na Google Drive nemá očakávaný formát.");
  return { data, version: String(info.version) };
}

function driveLibraryContent() {
  return {
    app: "TyCitaj",
    version: 2,
    savedAt: new Date().toISOString(),
    books: localLibrary.books,
    deleted: localLibrary.deleted,
    shelves: localLibrary.shelves,
    shelvesUpdatedAt: localLibrary.shelvesUpdatedAt,
    timer: localLibrary.timer,
    profile: localLibrary.profile || null
  };
}

async function uploadDriveLibrary() {
  const body = JSON.stringify(driveLibraryContent());
  if (localLibrary.driveFileId) {
    const response = await driveFetch(`${DRIVE_UPLOAD}/${encodeURIComponent(localLibrary.driveFileId)}?uploadType=media&fields=id,version`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body
    });
    if (response.status !== 404) return response.json();
    localLibrary.driveFileId = "";
    if (await locateDriveFile()) return uploadDriveLibrary();
  }
  const boundary = `tycitaj${createLocalId().replace(/-/g, "")}`;
  const metadata = { name: "library.json", mimeType: "application/json", parents: [localLibrary.driveFolderId], description: "Knižnica z aplikácie TyCitaj" };
  const multipart = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, body, `\r\n--${boundary}--`
  ]);
  const response = await driveFetch(`${DRIVE_UPLOAD}?uploadType=multipart&fields=id,version`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: multipart
  });
  const result = await response.json();
  localLibrary.driveFileId = result.id;
  return result;
}

// Two different books with the same ID must not merge into one. The second gets a derived ID
// (id-2, id-3…) that comes out the same on every device, so the sync does not double it.
function uniqueBookIds(list) {
  const all = new Set();
  for (const book of Array.isArray(list) ? list : []) if (book && book.id) all.add(book.id);
  const seen = new Set();
  let changed = 0;
  const result = (Array.isArray(list) ? list : []).map((book) => {
    if (!book || typeof book !== "object" || !book.id) return book;
    if (!seen.has(book.id)) {
      seen.add(book.id);
      return book;
    }
    let suffix = 2;
    while (seen.has(`${book.id}-${suffix}`) || all.has(`${book.id}-${suffix}`)) suffix += 1;
    changed += 1;
    const renamed = { ...book, id: `${book.id}-${suffix}` };
    seen.add(renamed.id);
    return renamed;
  });
  return { books: result, changed };
}

// Merge of the library in the device and on Drive: for every book the newer edit wins, a deletion holds
// if it is newer than the last edit of the book. Shelves and timer: the newer state wins.
function mergeLibraries(local, remote) {
  const deleted = { ...(remote.deleted && typeof remote.deleted === "object" ? remote.deleted : {}) };
  for (const [id, at] of Object.entries(local.deleted || {})) if (!deleted[id] || deleted[id] < at) deleted[id] = at;
  const byId = new Map();
  for (const book of uniqueBookIds(local.books).books) byId.set(book.id, book);
  for (const book of uniqueBookIds(remote.books).books) {
    if (!book || typeof book !== "object" || !book.id) continue;
    const mine = byId.get(book.id);
    if (!mine || bookTime(book) > bookTime(mine)) byId.set(book.id, book);
  }
  const books = [...byId.values()].filter((book) => {
    const removedAt = Date.parse(deleted[book.id]) || 0;
    return !removedAt || removedAt < bookTime(book);
  });
  const cutoff = Date.now() - 180 * 86400000;
  for (const id of Object.keys(deleted)) if ((Date.parse(deleted[id]) || 0) < cutoff) delete deleted[id];
  const remoteShelves = String(remote.shelvesUpdatedAt || "") > String(local.shelvesUpdatedAt || "");
  const remoteTimer = (Number(remote.timer && remote.timer.updatedAt) || 0) > (Number(local.timer && local.timer.updatedAt) || 0);
  // Nickname: the newer change wins.
  const localProfile = local.profile && typeof local.profile === "object" ? local.profile : null;
  const remoteProfile = remote.profile && typeof remote.profile === "object" ? remote.profile : null;
  const profile = remoteProfile && String(remoteProfile.updatedAt || "") > String((localProfile && localProfile.updatedAt) || "") ? remoteProfile : localProfile;
  return {
    profile,
    books,
    deleted,
    shelves: remoteShelves ? (Array.isArray(remote.shelves) ? remote.shelves : []) : local.shelves,
    shelvesUpdatedAt: remoteShelves ? remote.shelvesUpdatedAt : local.shelvesUpdatedAt,
    timer: remoteTimer ? remote.timer : local.timer
  };
}

function libraryFingerprint(library) {
  return JSON.stringify([
    (library.books || []).map((book) => `${book.id}@${book.updatedAt || ""}`).sort(),
    Object.keys(library.deleted || {}).sort(),
    library.shelvesUpdatedAt || "",
    Number(library.timer && library.timer.updatedAt) || 0,
    (library.profile && library.profile.updatedAt) || ""
  ]);
}

export async function driveSync() {
  if (!driveMode || !localLibrary || !currentAccount) return;
  if (driveSyncRunning) {
    driveSyncAgain = true;
    return driveSyncRunning;
  }
  if (!navigator.onLine) {
    await updateSyncStatus();
    return;
  }
  const email = currentAccount.email;
  setTimeout(renderDriveSyncRow, 0);
  driveSyncRunning = (async () => {
    try {
      const fileId = await locateDriveFile();
      let remote = null;
      let version = localLibrary.driveVersion;
      if (fileId) {
        const downloaded = await downloadDriveLibrary();
        if (downloaded) version = downloaded.version;
        if (downloaded && !downloaded.unchanged) remote = downloaded.data;
      }
      if (!currentAccount || currentAccount.email !== email) return;
      const before = libraryFingerprint(localLibrary);
      const previousTimer = Number(localLibrary.timer && localLibrary.timer.updatedAt) || 0;
      if (remote) Object.assign(localLibrary, mergeLibraries(localLibrary, remote));
      const changedHere = remote && libraryFingerprint(localLibrary) !== before;
      const needsUpload = !localLibrary.driveFileId || localLibrary.changeSeq !== localLibrary.syncedSeq ||
        (remote && libraryFingerprint(localLibrary) !== libraryFingerprint(remote));
      if (needsUpload) {
        const uploadedSeq = localLibrary.changeSeq;
        const result = await uploadDriveLibrary();
        version = String(result.version || "");
        localLibrary.syncedSeq = uploadedSeq;
      }
      localLibrary.driveVersion = version || "";
      driveLastSyncAt = Date.now();
      localLibrary.lastSyncAt = driveLastSyncAt;
      driveStatus = "";
      driveError = "";
      await saveLocalLibrary();
      if (changedHere) {
        setLocalBooks(localLibrary.books);
        setCustomShelves(localLibrary.shelves);
        render();
        renderAccountName();
        const remoteTimer = localLibrary.timer;
        if (remoteTimer && Number(remoteTimer.updatedAt) > previousTimer && Number(remoteTimer.updatedAt) > (Number(timer.updatedAt) || 0)) {
          adoptRemoteTimer(remoteTimer);
        }
      }
      if (localLibrary.legacyCleanup && localLibrary.changeSeq === localLibrary.syncedSeq) await finishLegacyMigration();
    } catch (error) {
      driveStatus = error instanceof DriveAuthError ? "auth" : "error";
      driveError = error.message;
      console.warn("Synchronizácia s Google Drive zlyhala.", error);
    } finally {
      driveSyncRunning = null;
      await updateSyncStatus();
      if (driveSyncAgain || (driveStatus === "" && localLibrary && localLibrary.changeSeq !== localLibrary.syncedSeq)) {
        driveSyncAgain = false;
        scheduleDriveSync(1000);
      }
    }
  })();
  return driveSyncRunning;
}

// First opening after the move to Drive: the library from the server (and changes still waiting to be sent)
// moves into the device; after a successful upload to Drive the server deletes it.
async function migrateLegacyLibrary(email) {
  try {
    await syncPendingChanges(email);
  } catch (error) {
    console.warn("Čakajúce zmeny sa nepodarilo odoslať na server.", error);
  }
  let legacy;
  try {
    legacy = await api("/api/legacy-library");
  } catch (error) {
    console.warn("Knižnicu zo servera sa nepodarilo prevziať, skúsi sa to pri ďalšom otvorení.", error);
    return;
  }
  const pending = await getPendingChanges(email).catch(() => []);
  const byId = new Map(localLibrary.books.map((book) => [book.id, book]));
  if (!legacy.migrated) {
    for (const book of uniqueBookIds(legacy.books).books) {
      const mine = byId.get(book.id);
      if (!mine && localLibrary.books.some((item) => sameBookIdentity(item, book))) continue;
      if (!mine || bookTime(book) > bookTime(mine)) byId.set(book.id, book);
    }
  }
  const now = new Date().toISOString();
  for (const item of pending) {
    if (item.method === "DELETE") {
      byId.delete(item.bookId);
      localLibrary.deleted[item.bookId] = now;
    } else if (item.book) {
      byId.set(item.book.id, { ...item.book, updatedAt: now });
    }
  }
  localLibrary.books = [...byId.values()];
  if (!legacy.migrated) {
    if (!localLibrary.shelves.length && Array.isArray(legacy.shelves) && legacy.shelves.length) {
      localLibrary.shelves = legacy.shelves;
      localLibrary.shelvesUpdatedAt = now;
    }
    if (legacy.timer && (Number(legacy.timer.updatedAt) || 0) > (Number(localLibrary.timer && localLibrary.timer.updatedAt) || 0)) {
      localLibrary.timer = legacy.timer;
    }
    localLibrary.legacyCleanup = true;
  } else {
    localLibrary.migrated = true;
  }
  localLibrary.changeSeq += 1;
  await saveLocalLibrary();
  for (const item of pending) await offlineStore.deleteOutbox(item.key).catch(() => {});
  await offlineStore.deleteCache(offlineCacheKey("books", email)).catch(() => {});
}

async function finishLegacyMigration() {
  try {
    await api("/api/legacy-library/done", { method: "POST" });
    localLibrary.legacyCleanup = false;
    localLibrary.migrated = true;
    await saveLocalLibrary();
  } catch (error) {
    console.warn("Server zatiaľ nepotvrdil zmazanie starej knižnice.", error);
  }
}

export async function openDriveLibrary() {
  const email = currentAccount.email;
  // After a reconnect the library stays in memory (a sync may be running in it).
  if (!localLibrary || localLibrary.email !== email) localLibrary = { ...(await readLocalLibrary(email) || emptyLocalLibrary()), email };
  if (!localLibrary.migrated && !localLibrary.legacyCleanup) await migrateLegacyLibrary(email);
  const repaired = uniqueBookIds(localLibrary.books);
  if (repaired.changed) {
    localLibrary.books = repaired.books;
    localLibrary.changeSeq += 1;
    await saveLocalLibrary();
    console.warn(`Knižnica: opravených ${repaired.changed} kníh s rovnakým ID.`);
  }
  setLocalBooks(localLibrary.books);
  setCustomShelves(localLibrary.shelves);
  setShelvesLoaded(true);
  render();
  // New device: wait for the library from Drive. Otherwise show it at once and sync in the background.
  const syncing = driveSync();
  if (!localLibrary.books.length || !localLibrary.driveVersion) await syncing;
  // After the sync, check once whether books went missing through older bugs (backup on the server, history on Drive).
  Promise.resolve(syncing).then(() => recoverLostBooks()).then(() => mergeDuplicateBooks()).then(() => repairCompletionDates())
    .catch((error) => console.warn("Kontrola chýbajúcich alebo duplicitných kníh zlyhala.", error));
}

function requestDriveAccess() {
  if (window.TycitajAndroid && window.TycitajAndroid.isNative) {
    window.TycitajAndroid.beginLogin({ consent: true }).catch((error) => {
      console.error("Povolenie Google Drive sa nepodarilo spustiť:", error);
      showToast("Povolenie Google Drive sa nepodarilo spustiť. Skús to znova.", "warn");
    });
    return;
  }
  window.location.href = "/auth/google?consent=1";
}

// An imported variable is read-only: other files change these through the functions below.
export function setDriveStatus(value) {
  driveStatus = value;
}

export function setDriveMode(value) {
  driveMode = value;
}

export function setLocalLibrary(value) {
  localLibrary = value;
}

export function setDriveToken(value) {
  driveToken = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupDriveSync() {
  $("#sync-drive-auth").addEventListener("click", requestDriveAccess);

  $("#drive-allow").addEventListener("click", requestDriveAccess);

  $("#drive-sync-now").addEventListener("click", async () => {
    driveStatus = "";
    driveLastSyncAt = 0;
    await driveSync();
    if (driveStatus === "") showToast("Knižnica je synchronizovaná s Google Drive.");
  });

  $("#drive-recover").addEventListener("click", () => { void recoverLostBooks(true).then(() => repairCompletionDates(true)); });

  window.addEventListener("online", () => { if (driveMode) scheduleDriveSync(500); });
}
