// References to the dialogs and forms that several features share.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "./dom.js";
import { translateUi } from "./i18n.js";

export const dialog = $("#book-dialog");

export const timerBookDialog = $("#timer-book-dialog");

export const timerChangeDialog = $("#timer-change-dialog");

export const timerEditDialog = $("#timer-edit-dialog");

export const statsDetailDialog = $("#stats-detail-dialog");

export let baseDocumentTitle;

export let statsDetailData = null;

export const confirmDialog = $("#confirm-dialog");

export const readingScreen = $("#reading-screen");

export const profileDialog = $("#profile-dialog");

export const bookDetailsDialog = $("#book-details-dialog");

export const readingSessionDialog = $("#reading-session-dialog");

export const dnfDialog = $("#dnf-dialog");

export const importConfirmDialog = $("#import-confirm-dialog");

export const syncConflictDialog = $("#sync-conflict-dialog");

export const readingSessionForm = $("#reading-session-form");

export const barcodeDialog = $("#barcode-dialog");

export const form = $("#book-form");

// An imported variable is read-only: other files change these through the functions below.
export function setStatsDetailData(value) {
  statsDetailData = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupElements() {
  baseDocumentTitle = translateUi(document.title);

  document.title = baseDocumentTitle;
}
