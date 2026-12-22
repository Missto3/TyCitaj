// Offline cache, queued changes, sync status and service worker registration.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "./dom.js";
import { uiLocale } from "./i18n.js";
import {
  books, currentAccount, demoMode, offlineStorageAvailable, offlineStorageError, offlineStore, recoveringBooks, selectedBookId,
  serviceWorkerReady, setBooks, setOfflineStorageError, setServiceWorkerReady, setSyncCompletion, setSyncConnectionError,
  setSyncLastError, setSyncRunning, syncCompletion, syncConnectionError, syncLastError, syncRunning
} from "./state.js";
import { showToast } from "./toast.js";
import { driveError, driveMode, driveStatus, driveSync, driveSyncRunning, localLibrary, setDriveStatus } from "./drive-sync.js";
import { scheduleShareRefresh } from "../features/shelf-sharing.js";
import { loadBooks, render } from "../app/render.js";

export function offlineCacheKey(kind, email) {
  return `${kind}:${email}`;
}

export async function readOfflineCache(key) {
  if (!offlineStorageAvailable) return null;
  const record = await offlineStore.getCache(key);
  return record ? record.value : null;
}

export async function cacheOfflineValue(key, value) {
  if (!offlineStorageAvailable) return;
  try {
    await offlineStore.putCache(key, value);
    setOfflineStorageError("");
  } catch (error) {
    setOfflineStorageError(error.message);
    console.error("Offline data could not be cached:", error);
    throw error;
  }
}

export async function readOfflineBooks(email) {
  const value = await readOfflineCache(offlineCacheKey("books", email));
  return Array.isArray(value) ? value : null;
}

export async function getPendingChanges(email = currentAccount && currentAccount.email) {
  if (!offlineStorageAvailable || !email) return [];
  return offlineStore.getOutbox(email);
}

export function renderSyncBanner(message, state, showRetry, showConflicts, showDriveAuth = false) {
  const banner = $("#sync-banner");
  banner.dataset.state = state || "";
  $("#sync-message").textContent = message;
  $("#sync-retry").hidden = !showRetry;
  $("#sync-conflicts").hidden = !showConflicts;
  $("#sync-drive-auth").hidden = !showDriveAuth;
  banner.hidden = !message;
}

// Google Drive status in Settings: when the last sync was and a link to the folder.
export function renderDriveSyncRow() {
  // The button that looks for lost books is in the FAQ, not in the Google Drive row.
  const recover = $("#drive-recover");
  if (recover) {
    recover.hidden = !driveMode || !localLibrary || demoMode;
    recover.disabled = recoveringBooks || !navigator.onLine;
  }
  const row = $("#drive-sync-row");
  if (!row) return;
  row.hidden = !driveMode || !localLibrary || demoMode;
  if (row.hidden) return;
  const lastSync = Number(localLibrary.lastSyncAt) || 0;
  const when = lastSync ? new Date(lastSync).toLocaleString(uiLocale(), { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  const unsynced = localLibrary.changeSeq !== localLibrary.syncedSeq;
  let text;
  if (driveStatus === "auth") text = "Prístup ku Google Drive nie je povolený. Zmeny sú zatiaľ len v tomto zariadení.";
  else if (driveSyncRunning) text = "Synchronizuje sa…";
  else if (driveStatus === "error") text = `Posledná synchronizácia zlyhala: ${driveError}`;
  else if (!lastSync) text = "Ešte nesynchronizované.";
  else if (unsynced) text = `Synchronizované ${when}. Novšie zmeny čakajú na nahratie.`;
  else text = `Synchronizované ${when} · súbor TyCitaj/library.json.`;
  $("#drive-sync-state").textContent = text;
  const folder = $("#drive-open-folder");
  folder.hidden = !localLibrary.driveFolderId;
  if (localLibrary.driveFolderId) folder.href = `https://drive.google.com/drive/folders/${encodeURIComponent(localLibrary.driveFolderId)}`;
  $("#drive-allow").hidden = driveStatus !== "auth";
  $("#drive-sync-now").disabled = Boolean(driveSyncRunning) || !navigator.onLine;
}

export async function updateSyncStatus() {
  renderDriveSyncRow();
  if (!currentAccount || demoMode) {
    renderSyncBanner("", "", false, false);
    return;
  }
  if (driveMode) {
    const unsynced = Boolean(localLibrary && localLibrary.changeSeq !== localLibrary.syncedSeq);
    if (driveStatus === "auth") {
      renderSyncBanner("Na ukladanie knižnice potrebuje TyCitaj prístup k tvojmu Google Drive. Kým ho povolíš, zmeny ostávajú v tomto zariadení.", "error", false, false, true);
    } else if (driveStatus === "error" && navigator.onLine) {
      renderSyncBanner(`Synchronizácia s Google Drive zlyhala: ${driveError} Knižnica je uložená v zariadení.`, "error", true, false);
    } else if (!navigator.onLine) {
      renderSyncBanner(unsynced ? "Zmeny sú uložené v zariadení, na Google Drive sa nahrajú po pripojení." :
        "Offline režim · zobrazuje sa uložená knižnica.", "pending", false, false);
    } else if (!offlineStorageAvailable) {
      renderSyncBanner("Tento prehliadač nevie uložiť knižnicu v zariadení; zmeny sa ukladajú len na Google Drive.", "pending", false, false);
    } else {
      renderSyncBanner("", "", false, false);
    }
    return;
  }
  if (!offlineStorageAvailable) {
    renderSyncBanner(
      window.indexedDB && offlineStore ?
        "Offline úložisko aplikácie potrebuje aktualizáciu. Obnov stránku a skús to znova." :
        "Tento prehliadač nevie bezpečne uložiť knižnicu offline.",
      "error",
      false,
      false
    );
    return;
  }

  let pending;
  try {
    pending = await getPendingChanges();
  } catch (error) {
    setOfflineStorageError(error.message);
    console.error("Offline change queue could not be read:", error);
    renderSyncBanner("Lokálne úložisko sa nepodarilo načítať; offline zmeny nie sú dostupné.", "error", false, false);
    return;
  }
  if (offlineStorageError) {
    renderSyncBanner(`Offline úložisko nie je dostupné: ${offlineStorageError}`, "error", false, false);
    return;
  }
  const conflicts = pending.filter((item) => item.conflictReason);
  const unresolved = pending.filter((item) => !item.conflictReason);
  const failed = unresolved.find((item) => item.error);
  if (conflicts.length) {
    renderSyncBanner(
      `${conflicts.length} zmien potrebuje tvoje rozhodnutie. Obe verzie sú zachované.`,
      "conflict",
      false,
      true
    );
  } else if (failed || unresolved.length && syncLastError) {
    renderSyncBanner(
      `${unresolved.length} zmien čaká na synchronizáciu. ${(failed && failed.error) || syncLastError}`,
      "error",
      true,
      false
    );
  } else if (unresolved.length && (!navigator.onLine || syncConnectionError)) {
    renderSyncBanner(
      `${unresolved.length} ${unresolved.length === 1 ? "zmena čaká" : "zmien čaká"} na synchronizáciu po pripojení.`,
      "pending",
      navigator.onLine,
      false
    );
  } else if (!navigator.onLine) {
    renderSyncBanner("Offline režim · zobrazuje sa uložená knižnica.", "pending", false, false);
  } else if (!serviceWorkerReady) {
    renderSyncBanner("Na opätovné otvorenie appky offline použi HTTPS alebo localhost.", "pending", false, false);
  } else {
    renderSyncBanner("", "", false, false);
  }
}

export function makeLocalBook(input, existing = null) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Kniha musí byť objekt.");
  }
  const title = String(input.title || "").trim();
  if (!title) throw new Error("Názov knihy je povinný.");
  if (title.length > 300) throw new Error("Názov knihy je príliš dlhý.");
  const now = new Date().toISOString();
  return {
    ...existing,
    ...input,
    id: existing ? existing.id : input.id || createLocalId(),
    title,
    author: String(input.author || "").trim().slice(0, 300),
    ownership: ["Vlastním", "Nevlastním", "Požičané"].includes(input.ownership) ? input.ownership : "Nevlastním",
    status: ["Čítam", "Chcem čítať", "Pozastavené", "Nedočítané", "Čaká na vydanie", "Prečítané"].includes(input.status) ? input.status :
      input.status === `V ${"očakávaní"}` ? "Čaká na vydanie" : "Chcem čítať",
    format: ["Pevná väzba", "Mäkká väzba", "E-kniha", "Audiokniha"].includes(input.format) ? input.format : "Mäkká väzba",
    isbn: String(input.isbn || "").trim().slice(0, 40),
    martinusUrl: String(input.martinusUrl || "").trim().slice(0, 2000),
    notes: String(input.notes || "").slice(0, 20000),
    totalPages: Math.max(0, Number.parseInt(input.totalPages, 10) || 0),
    currentPage: Math.max(0, Number.parseInt(input.currentPage, 10) || 0),
    sessions: Array.isArray(input.sessions) ? input.sessions : [],
    createdAt: existing && existing.createdAt || input.createdAt || now,
    updatedAt: now
  };
}

export function normalizeLocalDuplicateText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isbnAs13(value) {
  const isbn = String(value || "").toUpperCase().replace(/[^0-9X]/g, "");
  if (/^97[89]\d{10}$/.test(isbn)) return isbn;
  if (!/^\d{9}[\dX]$/.test(isbn)) return "";
  const body = `978${isbn.slice(0, 9)}`;
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

export function findLocalDuplicate(candidate, excludedId = "") {
  const isbn = String(candidate.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
  return books.find((book) => {
    if (excludedId && book.id === excludedId) return false;
    const existingIsbn = String(book.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
    if (isbn && existingIsbn && isbn === existingIsbn) return true;
    return normalizeLocalDuplicateText(candidate.title) === normalizeLocalDuplicateText(book.title) &&
      normalizeLocalDuplicateText(candidate.author) === normalizeLocalDuplicateText(book.author);
  }) || null;
}

export function setLocalBooks(nextBooks) {
  setBooks(nextBooks.map((book) => book.format === "Papierová" ? { ...book, format: "Mäkká väzba" } : book));
  render();
  scheduleShareRefresh();
  const selectedBook = books.find((book) => book.id === selectedBookId);
  if (!$("#timer-page").value && selectedBook) $("#timer-page").value = selectedBook.currentPage || "";
}

export function parseBookPayload(options) {
  try {
    return JSON.parse(options.body || "{}");
  } catch {
    throw new Error("Knihu sa nepodarilo pripraviť na uloženie.");
  }
}

export function createLocalId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function clearOperationConflict(operation) {
  delete operation.conflictBook;
  delete operation.conflictReason;
  delete operation.serverBook;
  delete operation.error;
}

export async function queueBookMutation(url, options) {
  if (!offlineStorageAvailable) {
    if (!navigator.onLine) throw new Error("Offline úložisko nie je dostupné. Zmenu sa nepodarilo uložiť.");
    const response = await fetch(url, options);
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || `Požiadavka zlyhala (${response.status}).`);
    }
    return response.status === 204 ? null : response.json();
  }
  if (!currentAccount || !currentAccount.email) throw new Error("Pred úpravou knižnice sa prihlás online.");

  const email = currentAccount.email;
  const method = (options.method || "GET").toUpperCase();
  const bookPath = url.match(/^\/api\/books(?:\/([^/?]+))?$/);
  if (!bookPath) throw new Error("Tento typ zmeny nie je podporovaný offline.");
  const bookId = bookPath[1] ? decodeURIComponent(bookPath[1]) : "";
  const pending = await getPendingChanges(email);
  const existingOperation = pending.find((item) => item.bookId === bookId);
  let nextBooks = [...books];
  let operation;
  let responseBook = null;

  if (method === "POST") {
    const input = parseBookPayload(options);
    const book = makeLocalBook(input);
    const duplicate = findLocalDuplicate(book);
    if (duplicate) throw new Error(`Kniha „${duplicate.title}“ už v knižnici existuje.`);
    responseBook = book;
    nextBooks.unshift(book);
    operation = {
      key: `${email}:${book.id}`,
      email,
      bookId: book.id,
      method: "POST",
      book,
      baseBook: null,
      queuedAt: Date.now()
    };
  } else {
    const index = nextBooks.findIndex((book) => book.id === bookId);
    const existingBook = index < 0 ? null : nextBooks[index];
    if (!existingBook) throw new Error("Kniha sa nenašla v uloženej knižnici.");
    const editingDuplicateConflict = method === "PUT" && existingOperation &&
      existingOperation.conflictReason === "duplicate" &&
      ["POST", "PUT"].includes(existingOperation.method);
    if (existingOperation && existingOperation.conflictReason && !editingDuplicateConflict) {
      throw new Error("Najprv vyrieš konflikt tejto knihy so serverovou verziou.");
    }

    if (method === "PUT") {
      const input = parseBookPayload(options);
      const updatedBook = makeLocalBook(input, existingBook);
      const duplicate = findLocalDuplicate(updatedBook, updatedBook.id);
      // An edit (such as saving a reading) must not fail on a duplicate that was already in the library; only a new one is blocked.
      if (duplicate && duplicate !== findLocalDuplicate(existingBook, existingBook.id)) throw new Error(`Kniha „${duplicate.title}“ už v knižnici existuje.`);
      responseBook = updatedBook;
      nextBooks[index] = updatedBook;
      if (existingOperation && existingOperation.method === "POST") {
        operation = { ...existingOperation, book: updatedBook };
      } else {
        operation = {
          key: `${email}:${bookId}`,
          email,
          bookId,
          method: "PUT",
          book: updatedBook,
          baseBook: existingOperation ? existingOperation.baseBook : existingBook,
          queuedAt: existingOperation ? existingOperation.queuedAt : Date.now()
        };
      }
    } else if (method === "DELETE") {
      nextBooks.splice(index, 1);
      if (existingOperation && existingOperation.method === "POST") {
        await offlineStore.completeMutation(email, nextBooks, existingOperation.key);
        setLocalBooks(nextBooks);
        await updateSyncStatus();
        return null;
      }
      operation = {
        key: `${email}:${bookId}`,
        email,
        bookId,
        method: "DELETE",
        book: null,
        baseBook: existingOperation ? existingOperation.baseBook : existingBook,
        queuedAt: existingOperation ? existingOperation.queuedAt : Date.now()
      };
    } else {
      throw new Error("Tento typ zmeny nie je podporovaný offline.");
    }
  }

  clearOperationConflict(operation);
  await offlineStore.saveMutation(email, nextBooks, operation);
  setLocalBooks(nextBooks);
  if (navigator.onLine) {
    await syncPendingChanges(email);
    const remainingOperation = await offlineStore.getOutboxItem(operation.key);
    if (remainingOperation && remainingOperation.error) throw new Error(remainingOperation.error);
  }
  else await updateSyncStatus();
  return responseBook;
}

export function replaceBookInList(list, book) {
  const index = list.findIndex((item) => item.id === book.id);
  if (index < 0) return [book, ...list];
  const next = [...list];
  next[index] = book;
  return next;
}

export async function syncPendingChanges(email = currentAccount && currentAccount.email) {
  if (!offlineStorageAvailable || !email || !navigator.onLine) return;
  if (syncRunning) {
    await syncCompletion;
    return syncPendingChanges(email);
  }
  setSyncRunning(true);
  let completeSync;
  setSyncCompletion(new Promise((resolve) => { completeSync = resolve; }));
  setSyncConnectionError(false);
  setSyncLastError("");
  try {
    const pending = (await getPendingChanges(email)).sort((left, right) => left.queuedAt - right.queuedAt);
    for (const original of pending) {
      if (original.conflictReason || original.error) continue;
      const operation = { ...original };
      const url = operation.method === "POST" ? "/api/books" :
        `/api/books/${encodeURIComponent(operation.bookId)}`;
      const headers = {};
      const request = { method: operation.method, headers, credentials: "same-origin" };
      if (operation.method !== "POST" && operation.baseBook && operation.baseBook.updatedAt) {
        headers["If-Match"] = operation.baseBook.updatedAt;
      } else if (operation.method !== "POST" && operation.baseBook) {
        headers["If-Match"] = "__missing__";
      }
      if (operation.method !== "DELETE") {
        headers["Content-Type"] = "application/json";
        request.body = JSON.stringify(operation.book);
      }

      let response;
      try {
        response = await fetch(url, request);
      } catch {
        setSyncConnectionError(true);
        break;
      }

      const result = response.status === 204 ? null : await response.json().catch(() => ({}));
      if (response.status === 409) {
        operation.conflictReason = result.duplicateBook ? "duplicate" :
          result.currentBook ? "changed" : "deleted";
        operation.conflictBook = result.duplicateBook || result.currentBook || null;
        if (result.duplicateBook && result.currentBook) operation.serverBook = result.currentBook;
        operation.error = "";
        await offlineStore.putOutbox(operation);
        continue;
      }
      if (response.status === 404 && operation.method !== "POST") {
        operation.conflictBook = null;
        operation.conflictReason = "deleted";
        operation.error = "";
        await offlineStore.putOutbox(operation);
        continue;
      }
      if (!response.ok) {
        operation.error = result.error || `Synchronizácia zlyhala (${response.status}).`;
        await offlineStore.putOutbox(operation);
        setSyncLastError(operation.error);
        break;
      }

      let nextBooks = await readOfflineBooks(email) || books;
      if (operation.method === "DELETE") {
        nextBooks = nextBooks.filter((book) => book.id !== operation.bookId);
      } else {
        nextBooks = replaceBookInList(nextBooks, result);
      }
      await offlineStore.completeMutation(email, nextBooks, operation.key);
      if (currentAccount && currentAccount.email === email) setLocalBooks(nextBooks);
    }
  } finally {
    setSyncRunning(false);
    try {
      await updateSyncStatus();
    } finally {
      completeSync();
    }
  }
}

export async function registerServiceWorker() {
  if (!window.isSecureContext || !("serviceWorker" in navigator)) {
    setServiceWorkerReady(false);
    await updateSyncStatus();
    return;
  }
  try {
    await navigator.serviceWorker.register("/service-worker.js");
    setServiceWorkerReady(true);
  } catch (error) {
    console.error("Offline app cache could not be registered:", error);
    setServiceWorkerReady(false);
  }
  await updateSyncStatus();
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupOfflineQueue() {
  $("#sync-retry").addEventListener("click", async () => {
    if (driveMode) {
      setDriveStatus("");
      await driveSync();
      return;
    }
    try {
      const pending = await getPendingChanges();
      if (pending.some((item) => item.error && /prihlás|session|reláci/i.test(item.error))) {
        window.location.href = "/auth/google";
        return;
      }
      for (const item of pending) {
        if (item.error) {
          delete item.error;
          await offlineStore.putOutbox(item);
        }
      }
      setSyncLastError("");
      await syncPendingChanges();
      await loadBooks();
    } catch (error) {
      showToast(`Synchronizáciu sa nepodarilo spustiť: ${error.message}`);
    }
  });

  window.addEventListener("offline", () => { void updateSyncStatus(); });
}
