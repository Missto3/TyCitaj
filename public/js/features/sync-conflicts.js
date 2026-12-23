// Dialog for conflicts between the device and the server.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { loadBooks } from "../core/actions.js";
import { $, escapeHtml } from "../core/dom.js";
import { syncConflictDialog } from "../core/elements.js";
import { readOfflineBooks } from "../core/offline-cache.js";
import { clearOperationConflict, replaceBookInList, setLocalBooks, syncPendingChanges } from "../core/offline-queue.js";
import { books, currentAccount, offlineStorageAvailable, offlineStore } from "../core/state.js";
import { getPendingChanges, updateSyncStatus } from "../core/sync-status.js";
import { showToast } from "../core/toast.js";

function syncConflictSummary(book) {
  if (!book) return "Táto kniha už na serveri neexistuje.";
  const state = [book.status, book.currentPage ? `strana ${book.currentPage}` : ""].filter(Boolean).join(" · ");
  return `${book.title}${book.author ? ` — ${book.author}` : ""}${state ? ` · ${state}` : ""}`;
}

async function openSyncConflicts() {
  const pending = (await getPendingChanges()).filter((item) => item.conflictReason);
  $("#sync-conflict-list").innerHTML = pending.length ? pending.map((item) => {
    const localBook = item.book || item.baseBook;
    const title = localBook && localBook.title || item.conflictBook && item.conflictBook.title || "Kniha";
    const explanation = item.conflictReason === "duplicate" ?
      "V knižnici servera už existuje podobná kniha. Ponechaj serverovú verziu, alebo zavri toto okno a uprav údaje v tomto zariadení." :
      "Kniha bola zmenená počas toho, ako toto zariadenie nemalo spojenie.";
    const localSummary = item.method === "DELETE" ? "Odstrániť knihu" : syncConflictSummary(item.book);
    const serverSummary = item.conflictReason === "duplicate" && item.serverBook ?
      `${syncConflictSummary(item.serverBook)} · podobná kniha: ${syncConflictSummary(item.conflictBook)}` :
      syncConflictSummary(item.conflictBook);
    const serverLabel = item.conflictReason === "duplicate" ? "Ponechať existujúcu knihu" :
      item.conflictReason === "deleted" ? "Ponechať odstránenie zo servera" : "Použiť serverovú verziu";
    const localLabel = item.conflictReason === "deleted" && item.method === "PUT" ?
      "Obnoviť moju verziu" : item.method === "DELETE" ? "Odstrániť aj zo servera" : "Použiť moju verziu";
    return `<article class="sync-conflict-item" data-conflict-item="${escapeHtml(item.bookId)}"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(explanation)}</p><p><strong>V tomto zariadení:</strong> ${escapeHtml(localSummary)}</p><p><strong>Na serveri:</strong> ${escapeHtml(serverSummary)}</p><div class="sync-conflict-actions"><button class="button" type="button" data-conflict-choice="server" data-conflict-book="${escapeHtml(item.bookId)}">${escapeHtml(serverLabel)}</button>${item.conflictReason !== "duplicate" ? `<button class="button primary" type="button" data-conflict-choice="local" data-conflict-book="${escapeHtml(item.bookId)}">${escapeHtml(localLabel)}</button>` : ""}</div></article>`;
  }).join("") : `<p class="sync-conflict-empty">Všetky konflikty sú vyriešené.</p>`;
  syncConflictDialog.showModal();
}

async function resolveSyncConflict(bookId, choice) {
  const email = currentAccount && currentAccount.email;
  if (!email || !offlineStorageAvailable) return;
  const key = `${email}:${bookId}`;
  const operation = await offlineStore.getOutboxItem(key);
  if (!operation || !operation.conflictReason) return;
  if (choice === "local" && operation.conflictReason === "duplicate") {
    return showToast("Uprav názov alebo autora novej knihy, aby sa neplietla s už uloženou.");
  }

  let nextBooks = await readOfflineBooks(email) || books;
  if (choice === "server") {
    if (operation.conflictReason === "duplicate" && operation.method === "PUT" && operation.serverBook) {
      nextBooks = replaceBookInList(nextBooks, operation.serverBook);
    } else if (operation.conflictBook) {
      nextBooks = replaceBookInList(nextBooks, operation.conflictBook);
    }
    if (operation.conflictReason === "deleted" ||
        operation.conflictReason === "duplicate" && operation.method === "POST" &&
        operation.conflictBook && operation.conflictBook.id !== operation.bookId) {
      nextBooks = nextBooks.filter((book) => book.id !== operation.bookId);
    }
    await offlineStore.completeMutation(email, nextBooks, key);
  } else {
    if (operation.conflictReason === "deleted" && operation.method === "DELETE") {
      await offlineStore.completeMutation(email, nextBooks, key);
    } else {
      if (operation.conflictReason === "deleted" && operation.method === "PUT") {
        operation.method = "POST";
        operation.baseBook = null;
      } else {
        operation.baseBook = operation.conflictBook;
      }
      clearOperationConflict(operation);
      await offlineStore.saveMutation(email, nextBooks, operation);
    }
  }

  setLocalBooks(nextBooks);
  await updateSyncStatus();
  const remainingConflicts = (await getPendingChanges(email)).some((item) => item.conflictReason);
  if (!remainingConflicts) syncConflictDialog.close();
  if (navigator.onLine) await syncPendingChanges(email);
  await loadBooks();
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupSyncConflicts() {
  $("#sync-conflicts").addEventListener("click", () => {
    openSyncConflicts().catch((error) => showToast(`Konflikty sa nepodarilo načítať: ${error.message}`));
  });

  $("#sync-conflict-close").addEventListener("click", () => syncConflictDialog.close());

  syncConflictDialog.addEventListener("click", (event) => {
    if (event.target === syncConflictDialog) syncConflictDialog.close();
  });

  $("#sync-conflict-list").addEventListener("click", (event) => {
    const choice = event.target.closest("[data-conflict-choice]");
    if (!choice) return;
    resolveSyncConflict(choice.dataset.conflictBook, choice.dataset.conflictChoice)
      .catch((error) => showToast(`Konflikt sa nepodarilo vyriešiť: ${error.message}`));
  });
}
