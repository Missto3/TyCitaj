// Opening the library from Google Drive, and the one-time move of an old library from the server.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { refreshShelfLook, render } from "../core/actions.js";
import { api } from "../core/api.js";
import { bookTime } from "../core/book-model.js";
import { localLibrary, setLocalLibrary } from "../core/drive-state.js";
import { driveSync, emptyLocalLibrary, readLocalLibrary, saveLocalLibrary, uniqueBookIds } from "../core/drive-sync.js";
import { offlineCacheKey } from "../core/offline-cache.js";
import { setLocalBooks, syncPendingChanges } from "../core/offline-queue.js";
import { currentAccount, offlineStore, setCustomShelves, setShelvesLoaded } from "../core/state.js";
import { getPendingChanges } from "../core/sync-status.js";
import { applySyncedSettings } from "../core/synced-settings.js";
import { mergeDuplicateBooks, recoverLostBooks, repairCompletionDates, sameBookIdentity } from "./library-repair.js";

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

export async function finishLegacyMigration() {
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
  if (!localLibrary || localLibrary.email !== email) setLocalLibrary({ ...(await readLocalLibrary(email) || emptyLocalLibrary()), email });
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
  if (applySyncedSettings()) refreshShelfLook();
  render();
  // New device: wait for the library from Drive. Otherwise show it at once and sync in the background.
  const syncing = driveSync();
  if (!localLibrary.books.length || !localLibrary.driveVersion) await syncing;
  // After the sync, check once whether books went missing through older bugs (backup on the server, history on Drive).
  Promise.resolve(syncing).then(() => recoverLostBooks()).then(() => mergeDuplicateBooks()).then(() => repairCompletionDates())
    .catch((error) => console.warn("Kontrola chýbajúcich alebo duplicitných kníh zlyhala.", error));
}
