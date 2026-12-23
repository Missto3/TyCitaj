// Shared application state: books, account, timer, filters, scanner.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

export let offlineStore;

const offlineStoreMethods = [
  "getCache", "putCache", "deleteCache", "getOutbox", "getOutboxItem",
  "putOutbox", "deleteOutbox", "saveMutation", "completeMutation", "clearAccount"
];

let offlineStoreCompatible;

// The demo stores nothing in the offline store, so that it does not mix data with a real account.
export let offlineStorageAvailable;

export let demoMode = false;

export let books = [];

export let currentAccount = null;

export let syncRunning = false;

export let syncCompletion;

export let syncConnectionError = false;

export let syncLastError = "";

export let offlineStorageError = "";

export let serviceWorkerReady = false;

export let editingId = null;

export let coverData = "";

export let timer = { bookId: "", elapsed: 0, startedAt: null };

export let pendingTimerBookId = "";

export let pendingImportFormat = "";

export let pendingImportPayload = null;

export let pendingImportShelves = null;

export let editingSession = null;

export let statsPeriod = "month";

export let statsAnchor;

export let calendarMonth;

export let readingHistoryVisible = 5;

export let selectedBookId = "";

// The shelf tab always shows one shelf: a status ("status:Čítam"), borrowed ("loan"), a custom one ("shelf:<id>")
// or a tag without a saved shelf ("tag:<name>").
export let shelfKey;

export let customShelves = [];

export let shelvesLoaded = false;

export let editingShelfId = "";

// Books ticked in the shelf dialog (hand-picked shelf); they are saved together with the shelf.
export let shelfSelection = new Set();

export let recoveringBooks = false;

export let toastTimeout;

export let scannerStream = null;

export let scannerFrame = 0;

export let scannerOcrTimer = 0;

export let scannerOcrBusy = false;

export let scannerActive = false;

export let barcodePurpose = "add";

// An imported variable is read-only: other files change these through the functions below.
export function setToastTimeout(value) {
  toastTimeout = value;
}

export function setOfflineStorageError(value) {
  offlineStorageError = value;
}

export function setBooks(value) {
  books = value;
}

export function setSyncRunning(value) {
  syncRunning = value;
}

export function setSyncCompletion(value) {
  syncCompletion = value;
}

export function setSyncConnectionError(value) {
  syncConnectionError = value;
}

export function setSyncLastError(value) {
  syncLastError = value;
}

export function setServiceWorkerReady(value) {
  serviceWorkerReady = value;
}

export function setCustomShelves(value) {
  customShelves = value;
}

export function setShelvesLoaded(value) {
  shelvesLoaded = value;
}

export function setCurrentAccount(value) {
  currentAccount = value;
}

export function setRecoveringBooks(value) {
  recoveringBooks = value;
}

export function setSelectedBookId(value) {
  selectedBookId = value;
}

export function setShelfKey(value) {
  shelfKey = value;
}

export function setEditingShelfId(value) {
  editingShelfId = value;
}

export function setShelfSelection(value) {
  shelfSelection = value;
}

export function setCalendarMonth(value) {
  calendarMonth = value;
}

export function setStatsPeriod(value) {
  statsPeriod = value;
}

export function setStatsAnchor(value) {
  statsAnchor = value;
}

export function setPendingTimerBookId(value) {
  pendingTimerBookId = value;
}

export function setTimer(value) {
  timer = value;
}

export function setEditingSession(value) {
  editingSession = value;
}

export function setReadingHistoryVisible(value) {
  readingHistoryVisible = value;
}

export function setCoverData(value) {
  coverData = value;
}

export function setEditingId(value) {
  editingId = value;
}

export function setScannerActive(value) {
  scannerActive = value;
}

export function setScannerFrame(value) {
  scannerFrame = value;
}

export function setScannerOcrTimer(value) {
  scannerOcrTimer = value;
}

export function setScannerOcrBusy(value) {
  scannerOcrBusy = value;
}

export function setScannerStream(value) {
  scannerStream = value;
}

export function setBarcodePurpose(value) {
  barcodePurpose = value;
}

export function setPendingImportFormat(value) {
  pendingImportFormat = value;
}

export function setPendingImportPayload(value) {
  pendingImportPayload = value;
}

export function setPendingImportShelves(value) {
  pendingImportShelves = value;
}

export function setDemoMode(value) {
  demoMode = value;
}

export function setOfflineStorageAvailable(value) {
  offlineStorageAvailable = value;
}

export let featuredBookId = "";

// An imported variable is read-only: other files change these through the functions below.
export function setFeaturedBookId(value) {
  featuredBookId = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupState() {
  offlineStore = window.TyCitajOffline;
  offlineStoreCompatible = Boolean(offlineStore &&
    offlineStoreMethods.every((method) => typeof offlineStore[method] === "function"));
  offlineStorageAvailable = Boolean(window.indexedDB && offlineStoreCompatible);
  syncCompletion = Promise.resolve();
  statsAnchor = { year: new Date().getFullYear(), month: new Date().getMonth() };
  calendarMonth = { ...statsAnchor };
  shelfKey = localStorage.getItem("tycitaj-shelf") || "status:Čítam";
}
