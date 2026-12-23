// Queued changes and service worker registration.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { render, scheduleShareRefresh } from "./actions.js";
import { $ } from "./dom.js";
import { findLocalDuplicate, makeLocalBook, parseBookPayload } from "./local-book.js";
import { readOfflineBooks } from "./offline-cache.js";
import {
  books, currentAccount, offlineStorageAvailable, offlineStore, selectedBookId, setBooks, setServiceWorkerReady,
  setSyncCompletion, setSyncConnectionError, setSyncLastError, setSyncRunning, syncCompletion, syncRunning
} from "./state.js";
import { getPendingChanges, updateSyncStatus } from "./sync-status.js";

export function setLocalBooks(nextBooks) {
  setBooks(nextBooks.map((book) => book.format === "Papierová" ? { ...book, format: "Mäkká väzba" } : book));
  render();
  scheduleShareRefresh();
  const selectedBook = books.find((book) => book.id === selectedBookId);
  if (!$("#timer-page").value && selectedBook) $("#timer-page").value = selectedBook.currentPage || "";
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
  window.addEventListener("offline", () => { void updateSyncStatus(); });
}
