// References to the dialogs and forms that several features share.
// Classic script: top-level names are shared by all files in js/. See docs/ARCHITECTURE.md.

const dialog = $("#book-dialog");

const timerBookDialog = $("#timer-book-dialog");

const timerChangeDialog = $("#timer-change-dialog");

const timerEditDialog = $("#timer-edit-dialog");

const statsDetailDialog = $("#stats-detail-dialog");

const baseDocumentTitle = translateUi(document.title);

document.title = baseDocumentTitle;

let statsDetailData = null;

const confirmDialog = $("#confirm-dialog");

const readingScreen = $("#reading-screen");

const profileDialog = $("#profile-dialog");

const bookDetailsDialog = $("#book-details-dialog");

const readingSessionDialog = $("#reading-session-dialog");

const dnfDialog = $("#dnf-dialog");

const importConfirmDialog = $("#import-confirm-dialog");

const syncConflictDialog = $("#sync-conflict-dialog");

const readingSessionForm = $("#reading-session-form");

const barcodeDialog = $("#barcode-dialog");

const form = $("#book-form");
