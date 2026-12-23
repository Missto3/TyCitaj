// Start-up: first calls and intervals.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "../core/dom.js";
import { setupI18n } from "../core/i18n.js";
import { provideActions } from "../core/actions.js";
import { setupElements } from "../core/elements.js";
import { setupState } from "../core/state.js";
import { setupToast } from "../core/toast.js";
import { setupDialogs } from "../core/dialogs.js";
import { setupDropdown } from "../core/dropdown.js";
import { setupDatePicker } from "../core/date-picker.js";
import { setupRest } from "../core/rest.js";
import { applyAppearance, setupAppearance } from "../core/appearance.js";
import { registerServiceWorker, setupOfflineQueue } from "../core/offline-queue.js";
import { setupDriveSync } from "../core/drive-sync.js";
import { initializeAuth, setupAccount } from "../features/account.js";
import { setupLibraryRepair } from "../features/library-repair.js";
import { setupSyncConflicts } from "../features/sync-conflicts.js";
import { setupCatalogSync } from "../features/catalog-sync.js";
import { setupCoverColor } from "../features/cover-color.js";
import { setupLoans } from "../features/loans.js";
import { setupRatings } from "../features/ratings.js";
import { setupShelves } from "../features/shelves.js";
import { setupShelfDialog } from "../features/shelf-dialog.js";
import { setupShelfChips } from "../features/shelf-chips.js";
import { refreshShelfLook, setupShelf3d } from "../features/shelf-3d.js";
import { setupShelfDrag } from "../features/shelf-drag.js";
import { setupBook3d } from "../features/book-3d.js";
import { scheduleShareRefresh, setupShelfSharing } from "../features/shelf-sharing.js";
import { setupBookList } from "../features/book-list.js";
import { setupStats } from "../features/stats.js";
import { setupStatsDetails } from "../features/stats-details.js";
import { setupReaderLevel } from "../features/reader-level.js";
import { setupReadingGoal } from "../features/reading-goal.js";
import { applyReadingScreenColor, setupReadingScreen } from "../features/reading-screen.js";
import { chooseTimerBook, saveTimer, setupReadingTimer, tickTimer, updateTimerDisplay } from "../features/reading-timer.js";
import { adoptRemoteTimer, noteServerTime, setupTimerSync } from "../features/timer-sync.js";
import { setupEndPage } from "../features/end-page.js";
import { renderTimerBooks, setupTimerBookPicker } from "../features/timer-book-picker.js";
import { renderNowReading, setupNowReading } from "../features/now-reading.js";
import { setupReadingSessions } from "../features/reading-sessions.js";
import { setupReadingRewards } from "../features/reading-rewards.js";
import { setupDnf } from "../features/dnf.js";
import { setupCelebration } from "../features/celebration.js";
import { openBookDetails, setupBookDetails } from "../features/book-details.js";
import { setupSeries } from "../features/series.js";
import { openBook, setupBookForm } from "../features/book-form.js";
import { setupBookLookup } from "../features/book-lookup.js";
import { setupIsbnScanner } from "../features/isbn-scanner.js";
import { setupPassageOcr } from "../features/passage-ocr.js";
import { setupImportExport } from "../features/import-export.js";
import { checkAppUpdate, setupAppUpdate } from "../features/app-update.js";
import { startDemo } from "../features/demo.js";
import { resumeAfterReload, setupNavigation, showView } from "./navigation.js";
import { setupEvents } from "./events.js";
import { loadBooks, render, renderPendingView } from "./render.js";
import { syncSystemBars } from "../features/system-bars.js";
import { renderAccountName } from "../features/account-identity.js";
import { finishLegacyMigration } from "../features/open-library.js";
import { handleScannedIsbn } from "../features/scan-target.js";

// Who does the actions that lower modules may only ask for (core/actions.js).
provideActions({
  render, loadBooks, renderPendingView, showView, openBookDetails, openBook, updateTimerDisplay, saveTimer,
  chooseTimerBook, renderTimerBooks, renderNowReading, applyReadingScreenColor, syncSystemBars,
  scheduleShareRefresh, refreshShelfLook, adoptRemoteTimer, noteServerTime, renderAccountName,
  finishLegacyMigration, handleScannedIsbn
});

// Every file's setup, in the order the files used to load. One failing does not stop the others.
for (const setup of [
  setupI18n,
  setupElements,
  setupState,
  setupToast,
  setupDialogs,
  setupDropdown,
  setupDatePicker,
  setupRest,
  setupAppearance,
  setupOfflineQueue,
  setupDriveSync,
  setupAccount,
  setupLibraryRepair,
  setupSyncConflicts,
  setupCatalogSync,
  setupCoverColor,
  setupLoans,
  setupRatings,
  setupShelves,
  setupShelfDialog,
  setupShelfChips,
  setupShelf3d,
  setupShelfDrag,
  setupBook3d,
  setupShelfSharing,
  setupBookList,
  setupStats,
  setupStatsDetails,
  setupReaderLevel,
  setupReadingGoal,
  setupReadingScreen,
  setupReadingTimer,
  setupTimerSync,
  setupEndPage,
  setupTimerBookPicker,
  setupNowReading,
  setupReadingSessions,
  setupReadingRewards,
  setupDnf,
  setupCelebration,
  setupBookDetails,
  setupSeries,
  setupBookForm,
  setupBookLookup,
  setupIsbnScanner,
  setupPassageOcr,
  setupImportExport,
  setupAppUpdate,
  setupNavigation,
  setupEvents
]) {
  try {
    setup();
  } catch (error) {
    console.error(error);
  }
}

applyAppearance();

$("#demo-start").addEventListener("click", startDemo);

void registerServiceWorker();

setTimeout(() => { void checkAppUpdate(); }, 1500);

// A change of language reloads the page; the reader returns to the same place, the demo to the demo.
const resumed = resumeAfterReload();
if (resumed && resumed.demo) startDemo();
else initializeAuth();

setInterval(tickTimer, 1000);
