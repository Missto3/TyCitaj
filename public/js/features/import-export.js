// Library export and import (JSON, CSV, Bookmory).
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { loadBooks } from "../core/actions.js";
import { api } from "../core/api.js";
import { $ } from "../core/dom.js";
import { driveMode } from "../core/drive-state.js";
import { importConfirmDialog } from "../core/elements.js";
import { translateUi } from "../core/i18n.js";
import { findLocalDuplicate } from "../core/local-book.js";
import {
  books, pendingImportFormat, pendingImportPayload, pendingImportShelves, setPendingImportFormat,
  setPendingImportPayload, setPendingImportShelves, setSelectedBookId, setTimer
} from "../core/state.js";
import { getPendingChanges } from "../core/sync-status.js";
import { showToast } from "../core/toast.js";
import { sameBookIdentity } from "./library-repair.js";
import { persistTimer } from "./timer-sync.js";

// Android app: the WebView does not download a blob link, the native "Save as" window saves the file.
// Returns true when it is saved; an older APK without this function falls back to a plain download.
async function saveFileNatively(blob, filename) {
  const android = window.TycitajAndroid;
  if (!android || typeof android.saveFile !== "function") return false;
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  let result;
  try {
    result = await android.saveFile({ filename, mimeType: blob.type || "application/octet-stream", data });
  } catch (error) {
    if (error && error.code === "UNIMPLEMENTED") return false;
    throw error;
  }
  return Boolean(result && result.saved) || "cancelled";
}

// A browser with a "Save as" window (Chrome, Edge on a computer): we know whether the user really saved the file.
async function saveFileWithPicker(blob, filename) {
  if (typeof window.showSaveFilePicker !== "function" || window.self !== window.top) return false;
  const extension = filename.slice(filename.lastIndexOf("."));
  let handle;
  try {
    handle = await window.showSaveFilePicker({
      suggestedName: filename,
      types: [{ description: extension.slice(1).toUpperCase(), accept: { [blob.type || "application/octet-stream"]: [extension] } }]
    });
  } catch (error) {
    if (error && error.name === "AbortError") return "cancelled";
    return false;
  }
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
  return true;
}

async function exportLibrary() {
  const button = $("#export-library");
  const format = $("#export-format").value;
  button.disabled = true;
  try {
    let blob;
    let filename;
    let count = books.length;
    if (format === "zip" || format === "csv") {
      const response = driveMode ? await fetch("/api/files/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, books })
      }) : await fetch(`/api/export?format=${format}`);
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || `Požiadavka zlyhala (${response.status}).`);
      }
      blob = await response.blob();
      filename = `tycitaj-zaloha-${new Date().toISOString().slice(0, 10)}.${format}`;
    } else {
      const data = await api("/api/export");
      count = Array.isArray(data.books) ? data.books.length : 0;
      blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      filename = `tycitaj-zaloha-${new Date().toISOString().slice(0, 10)}.json`;
    }
    const saved = await saveFileNatively(blob, filename) || await saveFileWithPicker(blob, filename);
    if (saved === "cancelled") {
      showToast("Uloženie bolo zrušené.");
      return;
    }
    if (saved) {
      showToast(`Export ${format.toUpperCase()} uložený · ${count} kníh.`, "ok");
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    // With a plain download the browser does not say whether the user cancelled it: the message does not claim it.
    showToast(`Export ${format.toUpperCase()} pripravený · ${count} kníh. Ak si sťahovanie potvrdil, nájdeš ho v stiahnutých súboroch.`);
  } catch (error) {
    showToast(`Zálohu sa nepodarilo vytvoriť: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

// CSV by RFC 4180: quotes, commas and new lines inside a field, BOM at the start.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

// Books from a CSV export of TyCitaj, Goodreads or StoryGraph. A book that is already in the library
// (same ISBN or title and author) keeps its reading entries, cover and other data.
function booksFromCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("CSV súbor neobsahuje žiadne knihy.");
  const header = rows[0].map((name) => name.trim().toLowerCase());
  const column = (...names) => names.map((name) => header.indexOf(name.toLowerCase())).find((index) => index >= 0);
  const titleColumn = column("Title");
  if (titleColumn === undefined) throw new Error("CSV súbor nemá stĺpec „Title“.");
  const at = (cells, ...names) => {
    const index = column(...names);
    // Goodreads writes the ISBN as ="9788…" so that Excel does not shorten it.
    return index === undefined ? "" : String(cells[index] || "").trim().replace(/^="?(.*?)"?$/, "$1").trim();
  };
  const toIso = (value) => {
    const match = String(value || "").match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12).toISOString() : "";
  };
  const shelfStatus = { "read": "Prečítané", "currently-reading": "Čítam", "paused": "Pozastavené", "did-not-finish": "Nedočítané", "to-read": "Chcem čítať" };
  const binding = (value) => {
    const text = value.toLowerCase();
    if (!text) return "";
    if (/hard/.test(text)) return "Pevná väzba";
    if (/audio/.test(text)) return "Audiokniha";
    if (/e-?book|kindle|digital|electronic/.test(text)) return "E-kniha";
    return "Mäkká väzba";
  };
  const key = (title, author) => `${String(title || "").toLocaleLowerCase("sk").trim()}|${String(author || "").toLocaleLowerCase("sk").trim()}`;
  const cleanIsbn = (value) => String(value || "").toUpperCase().replace(/[^0-9X]/g, "");
  const byIsbn = new Map();
  const byTitle = new Map();
  books.forEach((book) => {
    if (cleanIsbn(book.isbn)) byIsbn.set(cleanIsbn(book.isbn), book);
    byTitle.set(key(book.title, book.author), book);
  });
  const tycitajColumns = column("Stav") !== undefined;
  const usedIds = new Set();
  let matched = 0;
  const imported = rows.slice(1).map((cells) => {
    const title = String(cells[titleColumn] || "").trim();
    if (!title) return null;
    const author = at(cells, "Author", "Authors");
    const isbn = at(cells, "ISBN13", "ISBN/UID") || at(cells, "ISBN");
    const statusText = at(cells, "Stav");
    const shelf = at(cells, "Exclusive Shelf", "Read Status").toLowerCase();
    const status = statusText || shelfStatus[shelf] || "Chcem čítať";
    const book = { title, author, isbn, status };
    const rating = Number(at(cells, "My Rating", "Star Rating").replace(",", "."));
    if (rating > 0) book.rating = rating;
    const format = binding(at(cells, "Binding", "Format"));
    if (format) book.format = format;
    const pages = Number.parseInt(at(cells, "Number of Pages"), 10);
    if (pages > 0) book.totalPages = pages;
    const completedAt = toIso(at(cells, "Date Read", "Last Date Read"));
    if (status === "Prečítané") book.completedAt = completedAt || new Date().toISOString();
    const createdAt = toIso(at(cells, "Date Added"));
    if (createdAt) book.createdAt = createdAt;
    const reviewColumn = column("My Review", "Review");
    const review = reviewColumn === undefined ? "" : String(cells[reviewColumn] || "");
    if (review.trim()) book.notes = review;
    // In Goodreads "Bookshelves" holds the user's shelves; genres are only in the TyCitaj export.
    const genres = tycitajColumns ? at(cells, "Bookshelves") : at(cells, "Tags");
    if (genres) book.genres = genres.split(",").map((genre) => genre.trim()).filter(Boolean).slice(0, 10);
    const tags = at(cells, "Štítky");
    if (tags) book.tags = tags.split(",").map((tag) => tag.trim()).filter(Boolean).slice(0, 30);
    const page = Number.parseInt(at(cells, "Aktuálna strana"), 10);
    if (page > 0) book.currentPage = page;
    const ownership = at(cells, "Vlastníctvo");
    const owned = at(cells, "Owned?").toLowerCase();
    if (ownership) book.ownership = ownership;
    else if (owned === "yes") book.ownership = "Vlastním";
    const link = at(cells, "Odkaz");
    if (/^https?:\/\//i.test(link)) book.martinusUrl = link;
    // First title and author, then ISBN; one book from the library is matched at most once.
    const candidates = [byTitle.get(key(title, author)), cleanIsbn(isbn) && byIsbn.get(cleanIsbn(isbn))];
    const existing = candidates.find((candidate) => candidate && !usedIds.has(candidate.id));
    if (!existing) return book;
    usedIds.add(existing.id);
    matched += 1;
    return { ...existing, ...book, id: existing.id, createdAt: existing.createdAt || book.createdAt };
  }).filter(Boolean);
  if (!imported.length) throw new Error("CSV súbor neobsahuje žiadne knihy.");
  return { books: imported, matched };
}

async function prepareLibraryImport(file) {
  if (!file) return;
  // The file type is decided by content: a Bookmory backup is a ZIP archive whatever its extension.
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isBookmory = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  const maxSize = (isBookmory ? 8 : 12) * 1024 * 1024;
  if (!file.size || file.size > maxSize) {
    $("#library-import-file").value = "";
    return showToast(isBookmory
      ? "Záloha z Bookmory je príliš veľká. Maximálna veľkosť je 8 MB."
      : "Súbor je prázdny alebo väčší ako 12 MB.");
  }
  try {
    let importedCount;
    let csvNote = "";
    if (isBookmory) {
      setPendingImportFormat("bookmory");
      setPendingImportPayload(await fileToBase64(file));
      const result = await api("/api/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: pendingImportFormat, file: pendingImportPayload })
      });
      importedCount = result.imported;
    } else {
      const text = (await file.text()).replace(/^﻿/, "");
      let parsed;
      if (/^\s*[[{]/.test(text)) {
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new Error("Súbor nie je JSON záloha TyCitaj, CSV ani záloha z Bookmory.");
        }
      } else if (/^[^\r\n]*title/i.test(text) && /^[^\r\n]*,/.test(text)) {
        const csv = booksFromCsv(text);
        parsed = csv.books;
        const fresh = csv.books.length - csv.matched;
        // CSV carries no reading entries; for books already in the library they are kept.
        csvNote = fresh ? ` ${translateUi(`CSV neobsahuje záznamy čítania: ${csv.matched} kníh z knižnice si ich ponechá, ${fresh} nových bude bez nich.`)}` :
          ` ${translateUi("Záznamy čítania pri knihách z knižnice zostanú zachované.")}`;
      } else {
        throw new Error("Súbor nie je JSON záloha TyCitaj, CSV ani záloha z Bookmory.");
      }
      const importedBooks = Array.isArray(parsed) ? parsed : parsed && parsed.books;
      setPendingImportShelves(parsed && !Array.isArray(parsed) && Array.isArray(parsed.shelves) ? parsed.shelves : null);
      if (!Array.isArray(importedBooks)) throw new Error("Súbor musí obsahovať zoznam kníh v poli „books“.");
      if (importedBooks.some((book) => !book || typeof book !== "object" || Array.isArray(book))) {
        throw new Error("Zoznam obsahuje neplatný záznam knihy.");
      }
      setPendingImportFormat("json");
      setPendingImportPayload(importedBooks);
      importedCount = importedBooks.length;
    }
    const importedLabel = importedCount === 1 ? "1 knihu" :
      importedCount > 1 && importedCount < 5 ? `${importedCount} knihy` : `${importedCount} kníh`;
    const currentLabel = books.length === 1 ? "1 kniha" :
      books.length > 1 && books.length < 5 ? `${books.length} knihy` : `${books.length} kníh`;
    $("#import-confirm-message").textContent = `${translateUi(`Súbor „${file.name}“ obsahuje ${importedLabel}. V knižnici je teraz ${currentLabel}.`)}${csvNote}`;
    importConfirmDialog.showModal();
  } catch (error) {
    setPendingImportFormat("");
    setPendingImportPayload(null);
    $("#library-import-file").value = "";
    showToast(`Súbor sa nepodarilo načítať: ${error.message}`);
  }
}

// Import without deleting: only books that are not in the library yet are added (by ISBN or title and author).
async function importNewBooksOnly() {
  const button = $("#import-merge");
  if (button.disabled) return;
  if (!pendingImportFormat || pendingImportPayload === null) {
    return showToast("Najprv vyber platnú JSON, CSV alebo Bookmory zálohu.");
  }
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    let incoming = pendingImportPayload;
    if (pendingImportFormat === "bookmory") {
      incoming = (await api("/api/files/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "bookmory", file: pendingImportPayload })
      })).books || [];
    }
    const accepted = [];
    let added = 0;
    let skipped = 0;
    let failed = 0;
    for (const input of incoming) {
      if (!input || typeof input !== "object" || !String(input.title || "").trim()) continue;
      if (findLocalDuplicate(input) || accepted.some((book) => sameBookIdentity(book, input))) {
        skipped += 1;
        continue;
      }
      const { id, ...book } = input;
      try {
        await api("/api/books", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(book) });
        accepted.push(book);
        added += 1;
      } catch (error) {
        if (/už v knižnici existuje/.test(error.message)) skipped += 1;
        else failed += 1;
      }
    }
    importConfirmDialog.close();
    await loadBooks();
    showToast(`Pridané nové knihy: ${added}. Už v knižnici: ${skipped}.${failed ? ` Nepodarilo sa pridať: ${failed}.` : ""}`, failed ? "warn" : "ok");
  } catch (error) {
    showToast(`Import sa nepodarilo dokončiť: ${error.message}`);
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

async function importLibrary() {
  const button = $("#import-confirm-accept");
  // A double tap must not start the import twice.
  if (button.disabled) return;
  if (!pendingImportFormat || pendingImportPayload === null) {
    return showToast("Najprv vyber platnú JSON, CSV alebo Bookmory zálohu.");
  }
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  const pendingChanges = await getPendingChanges().catch(() => []);
  if (pendingChanges.length) {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    return showToast("Pred importom najprv zosynchronizuj alebo vyrieš čakajúce zmeny.");
  }
  const importFormat = pendingImportFormat;
  let importPayload = pendingImportPayload;
  try {
    // Library on Drive: the server only unpacks Bookmory, the books are stored in the device.
    if (driveMode && importFormat === "bookmory") {
      const parsed = await api("/api/files/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "bookmory", file: importPayload })
      });
      importPayload = parsed.books;
    }
    const result = await api("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(importFormat === "bookmory" && !driveMode
        ? { format: importFormat, file: importPayload }
        : { books: importPayload, ...(pendingImportShelves ? { shelves: pendingImportShelves } : {}) })
    });
    setTimer({ bookId: "", elapsed: 0, startedAt: null });
    setSelectedBookId("");
    $("#timer-page").value = "";
    persistTimer();
    importConfirmDialog.close();
    await loadBooks();
    showToast(result.duplicates
      ? `Import hotový · ${result.imported} kníh. Duplicitné záznamy v súbore (${result.duplicates}) sa vyriešili automaticky.`
      : `Import hotový · ${result.imported} kníh.`, "ok");
  } catch (error) {
    showToast(`Import sa nepodarilo dokončiť: ${error.message}`);
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupImportExport() {
  $("#export-library").addEventListener("click", exportLibrary);

  $("#import-library").addEventListener("click", () => $("#library-import-file").click());

  $("#library-import-file").addEventListener("change", (event) => {
    const file = event.target.files[0];
    void prepareLibraryImport(file);
  });

  $("#import-confirm-close").addEventListener("click", () => importConfirmDialog.close());

  $("#import-confirm-cancel").addEventListener("click", () => importConfirmDialog.close());

  importConfirmDialog.addEventListener("close", () => {
    setPendingImportFormat("");
    setPendingImportPayload(null);
    $("#library-import-file").value = "";
  });

  $("#import-confirm-accept").addEventListener("click", importLibrary);

  $("#export-format-switch").addEventListener("click", (event) => {
    const option = event.target.closest("[data-export-format]");
    if (!option) return;
    $("#export-format").value = option.dataset.exportFormat;
    $("#export-format-hint").textContent = {
      json: "JSON: úplná záloha TyCitaj vrátane čítacích záznamov.",
      csv: "CSV: tabuľka pre Excel; stĺpce poznajú aj Goodreads a StoryGraph.",
      zip: "ZIP: archív s databázou a obálkami pre mobilné čitateľské aplikácie."
    }[option.dataset.exportFormat];
    document.querySelectorAll("[data-export-format]").forEach((button) => {
      button.setAttribute("aria-checked", String(button === option));
    });
  });

  $("#import-merge").addEventListener("click", () => { void importNewBooksOnly(); });
}
