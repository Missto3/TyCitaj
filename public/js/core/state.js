// Shared application state: books, account, timer, filters, scanner.
// Classic script: top-level names are shared by all files in js/. See docs/ARCHITECTURE.md.

const offlineStore = window.TyCitajOffline;

const offlineStoreMethods = [
  "getCache", "putCache", "deleteCache", "getOutbox", "getOutboxItem",
  "putOutbox", "deleteOutbox", "saveMutation", "completeMutation", "clearAccount"
];

const offlineStoreCompatible = Boolean(offlineStore &&
  offlineStoreMethods.every((method) => typeof offlineStore[method] === "function"));

// V ukážke sa nič neukladá do offline úložiska, aby nezmiešala dáta s ozajstným účtom.
let offlineStorageAvailable = Boolean(window.indexedDB && offlineStoreCompatible);

let demoMode = false;

let books = [];

let currentAccount = null;

let syncRunning = false;

let syncCompletion = Promise.resolve();

let syncConnectionError = false;

let syncLastError = "";

let offlineStorageError = "";

let serviceWorkerReady = false;

let editingId = null;

let coverData = "";

let timer = { bookId: "", elapsed: 0, startedAt: null };

let pendingTimerBookId = "";

let pendingImportFormat = "";

let pendingImportPayload = null;

let pendingImportShelves = null;

let editingSession = null;

let showAllReadingHistory = false;

let statsPeriod = "month";

let statsAnchor = { year: new Date().getFullYear(), month: new Date().getMonth() };

let calendarMonth = { ...statsAnchor };

let readingHistoryVisible = 5;

let selectedBookId = "";

// Polička ukazuje vždy jednu poličku: stav ("status:Čítam"), požičané ("loan"), vlastnú ("shelf:<id>")
// alebo štítok bez uloženej poličky ("tag:<názov>").
let shelfKey = localStorage.getItem("tycitaj-shelf") || "status:Čítam";

let customShelves = [];

let shelvesLoaded = false;

let editingShelfId = "";

// Knihy zaškrtnuté v okne poličky (ručná polička); uložia sa spolu s poličkou.
let shelfSelection = new Set();

let recoveringBooks = false;

const filterDefinitions = [
  { key: "status", label: "Stav", description: "stav čítania" },
  { key: "ownership", label: "Vlastníctvo", description: "vlastníctvo" },
  { key: "format", label: "Formát", description: "formát" }
];

let toastTimeout;

let scannerStream = null;

let scannerFrame = 0;

let scannerOcrTimer = 0;

let scannerOcrBusy = false;

let scannerActive = false;

let barcodePurpose = "add";
