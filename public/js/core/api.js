// api(): one entry point for server and local library requests.
// Classic script: top-level names are shared by all files in js/. See docs/ARCHITECTURE.md.

async function api(url, options = {}) {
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
