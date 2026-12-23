// Values kept in the device for offline use.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { offlineStorageAvailable, offlineStore, setOfflineStorageError } from "./state.js";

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
