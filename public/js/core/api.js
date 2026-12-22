// api(): one entry point for server and local library requests.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./drive-sync.js"; // load order, see docs/ARCHITECTURE.md
import { currentAccount, offlineStorageAvailable } from "./state.js";
import { queueBookMutation, readOfflineBooks } from "./offline-queue.js";
import { driveMode, isLocalLibraryRequest, localLibrary, localLibraryApi } from "./drive-sync.js";

export async function api(url, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  if (driveMode && localLibrary && isLocalLibraryRequest(url, method)) return localLibraryApi(url, method, options);
  if (url.startsWith("/api/import") && method !== "GET" && !navigator.onLine) {
    throw new Error("Importovanie zálohy vyžaduje internet. Po pripojení skús import znova.");
  }
  if (url.startsWith("/api/books") && method !== "GET" && method !== "HEAD") {
    return queueBookMutation(url, options);
  }

  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (url === "/api/export" && currentAccount && offlineStorageAvailable) {
      const cachedBooks = await readOfflineBooks(currentAccount.email);
      if (cachedBooks) return { version: 1, books: cachedBooks, exportedAt: new Date().toISOString() };
    }
    throw error;
  }
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || `Požiadavka zlyhala (${response.status}).`);
  }
  if (response.status === 204) return null;
  return response.json();
}
