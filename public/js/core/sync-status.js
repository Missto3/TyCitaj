// What the reader sees about syncing: the banner and the Google Drive row in the profile.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "./dom.js";
import { driveError, driveMode, driveStatus, driveSyncRunning, localLibrary } from "./drive-state.js";
import { uiLocale } from "./i18n.js";
import {
  currentAccount, demoMode, offlineStorageAvailable, offlineStorageError, offlineStore, recoveringBooks,
  serviceWorkerReady, setOfflineStorageError, syncConnectionError, syncLastError
} from "./state.js";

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
