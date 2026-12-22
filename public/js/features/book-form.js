// Add and edit book form, lookup by title, ISBN or link.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { translateUi } from "../core/i18n.js";
import { dialog, form } from "../core/elements.js";
import { books, coverData, editingId, setCoverData, setEditingId } from "../core/state.js";
import { dateFieldValue } from "../core/format.js";
import { showToast } from "../core/toast.js";
import { askConfirm } from "../core/dialogs.js";
import {
  bookDescription, bookGenres, bookNotes, bookTags, completedDateFromInput, completedDateInputValue
} from "../core/book-model.js";
import { isbnAs13 } from "../core/offline-queue.js";
import { api } from "../core/api.js";
import { brandSources, shopLookup } from "./ratings.js";
import { renderTagSuggestions } from "./shelves.js";
import { openBookDetails } from "./book-details.js";
import {
  nativeOcrAvailable, openBarcodeScanner, scanSeries, setLookupStatus, setScanSeries, startShelfScan
} from "./isbn-scanner.js";
import { loadBooks } from "../app/render.js";

export function setAddMethod(method) {
  form.dataset.method = method;
  document.querySelectorAll("[data-add-method]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.addMethod === method));
  });
}

export function openAddBookWithIsbn(isbn) {
  openBook();
  setAddMethod("isbn");
  $("#isbn").value = isbn;
  void lookupBooks(`isbn:${isbn}`, $("#lookup-isbn"));
}

export async function searchTitleOnMartinus() {
  const typedTitle = $("#title").value.trim();
  const typedAuthor = $("#author").value.trim();
  const query = [typedTitle, typedAuthor].filter(Boolean).join(" ");
  if (/^https:\/\//i.test(typedTitle)) return importFromMartinus(typedTitle);
  if (query.length < 2) {
    setLookupStatus("title-catalog-status", "Zadaj názov knihy alebo meno autora.", "is-error");
    return;
  }
  const button = $("#lookup-title");
  const idleLabel = button.textContent;
  const resultsBox = $("#title-results");
  resultsBox.hidden = true;
  button.disabled = true;
  button.textContent = "Hľadám…";
  button.setAttribute("aria-busy", "true");
  setLookupStatus("title-catalog-status", brandSources ? "Hľadám na Martinuse, v Google Books a Open Library…" : "Hľadám v Google Books a Open Library…", "is-loading");
  const json = (response) => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`));
  const googleQuery = [typedTitle ? `intitle:${typedTitle}` : "", typedAuthor ? `inauthor:${typedAuthor}` : ""].filter(Boolean).join(" ");
  const openLibraryParams = new URLSearchParams({ limit: "5", fields: "title,author_name,isbn,number_of_pages_median,cover_i" });
  if (typedTitle) openLibraryParams.set("title", typedTitle);
  if (typedAuthor) openLibraryParams.set("author", typedAuthor);
  const [martinus, google, openLibrary] = await Promise.allSettled([
    brandSources || shopLookup ? fetch("/api/lookup/martinus-search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q: query })
    }).then(json) : Promise.resolve({ results: [] }),
    fetch(`/api/lookup/google-books?q=${encodeURIComponent(googleQuery)}`).then(json),
    fetch(`https://openlibrary.org/search.json?${openLibraryParams}`).then(json)
  ]);
  button.disabled = false;
  button.textContent = idleLabel;
  button.removeAttribute("aria-busy");

  const results = [];
  if (martinus.status === "fulfilled") {
    for (const item of martinus.value.results || []) {
      results.push({ source: brandSources ? "Martinus" : "Katalóg", title: item.title, author: item.author, cover: item.cover, note: item.format, url: item.martinusUrl });
    }
  }
  if (google.status === "fulfilled") {
    for (const item of google.value.items || []) {
      const info = item.volumeInfo || {};
      if (!info.title) continue;
      const identifiers = info.industryIdentifiers || [];
      const identifier = identifiers.find((entry) => entry.type === "ISBN_13") || identifiers.find((entry) => entry.type === "ISBN_10");
      const thumbnail = info.imageLinks && (info.imageLinks.thumbnail || info.imageLinks.smallThumbnail);
      results.push({
        source: "Google Books",
        title: info.title,
        author: (info.authors || []).join(", "),
        cover: thumbnail ? thumbnail.replace(/^http:/, "https:") : "",
        note: info.publishedDate ? String(info.publishedDate).slice(0, 4) : "",
        isbn: identifier ? identifier.identifier : "",
        totalPages: Number(info.pageCount) || 0,
        description: info.description || ""
      });
    }
  }
  if (openLibrary.status === "fulfilled") {
    for (const item of openLibrary.value.docs || []) {
      if (!item.title) continue;
      results.push({
        source: "Open Library",
        title: item.title,
        author: (item.author_name || []).join(", "),
        cover: item.cover_i ? `https://covers.openlibrary.org/b/id/${item.cover_i}-L.jpg` : "",
        note: "",
        isbn: (item.isbn || []).find((isbn) => /^97[89]\d{10}$/.test(isbn)) || (item.isbn || [])[0] || "",
        totalPages: Number(item.number_of_pages_median) || 0,
        description: ""
      });
    }
  }
  const martinusDown = martinus.status === "rejected" && brandSources ? " Martinus teraz neodpovedá, výsledky sú len z katalógov." : "";
  if (!results.length) {
    setLookupStatus("title-catalog-status", `Nenašlo sa nič.${martinusDown} Skús iný názov, ISBN alebo vyplň údaje manuálne.`, "is-error");
    return;
  }
  resultsBox.innerHTML = results.map((result, index) =>
    `<button class="title-result" type="button" data-title-result="${index}"><span class="title-result-cover">${result.cover ? `<img src="${escapeHtml(result.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}</span><span class="title-result-copy"><strong>${escapeHtml(result.title)}</strong><small>${escapeHtml([result.author || "Neznámy autor", result.note].filter(Boolean).join(" · "))}</small></span><em class="title-result-source" data-source="${escapeHtml(result.source)}">${escapeHtml(result.source)}</em></button>`
  ).join("");
  resultsBox.titleResults = results;
  resultsBox.hidden = false;
  setLookupStatus("title-catalog-status", `Našlo sa ${results.length} výsledkov. Vyber správne vydanie.${martinusDown}`, "");
}

async function chooseTitleResult(result) {
  setLookupStatus("title-catalog-status", `Načítavam „${result.title}“…`, "is-loading");
  try {
    let book;
    if (result.url) {
      book = await api("/api/lookup/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: result.url })
      });
    } else {
      book = { title: result.title, author: result.author, isbn: result.isbn, totalPages: result.totalPages, cover: result.cover, description: result.description, format: "" };
      const isbn = String(result.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
      if ((brandSources || shopLookup) && /^(97[89]\d{10}|\d{9}[\dX])$/.test(isbn) && navigator.onLine) {
        try {
          const response = await fetch("/api/lookup/martinus-isbn", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ isbn })
          });
          if (response.ok) book = await response.json();
        } catch (error) {
          console.warn("Doplnenie z Martinusu zlyhalo.", error);
        }
      }
    }
    $("#title").value = "";
    $("#author").value = "";
    setCoverData("");
    applyMartinusBook(book);
    $("#title-results").hidden = true;
    await completeBookFromCatalogs();
    setLookupStatus("title-catalog-status", book.martinusUrl || result.url ?
      "Údaje načítané. Skontroluj ich a ulož knihu." :
      "Údaje načítané z katalógu. Odkaz a žánre sa nenašli, doplň ich podľa potreby.", "is-success");
  } catch (error) {
    setLookupStatus("title-catalog-status", error.message, "is-error");
  }
}

let pendingBookMeta = null;

let reopenDetailsId = "";

let savingBookForm = false;

// Fills in a missing page count, genres, description and cover from Google Books and Open Library.
// Fallback when Google Books limits the server (HTTP 429): a request straight from the device has its own limit (another IP address).
async function googleBooksFromDevice(query) {
  const response = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=5`);
  if (!response.ok) throw new Error(`Katalóg neodpovedá (${response.status}).`);
  return response.json();
}

// Cover by ISBN from Open Library; the picture is used only when it really exists.
export function openLibraryCoverByIsbn(isbn) {
  return new Promise((resolve) => {
    const url = `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-L.jpg?default=false`;
    const image = new Image();
    const timer = setTimeout(() => resolve(""), 8000);
    image.onload = () => { clearTimeout(timer); resolve(image.naturalWidth > 10 ? url : ""); };
    image.onerror = () => { clearTimeout(timer); resolve(""); };
    image.src = url;
  });
}

// What the server did not fill in (cover, pages, genres, description) the device tries itself from Google Books and Open Library.
async function completeBookFromDevice() {
  const isbn = isbnAs13($("#isbn").value.trim());
  if (!isbn || !navigator.onLine) return;
  const needsData = !$("#totalPages").value || !$("#genres").value.trim() || !coverData || !(pendingBookMeta && pendingBookMeta.description);
  if (!needsData) return;
  try {
    const data = await googleBooksFromDevice(`isbn:${isbn}`);
    const info = (Array.isArray(data.items) ? data.items : []).map((item) => item.volumeInfo || {})
      .find((item) => (item.industryIdentifiers || []).some((entry) => isbnAs13(entry.identifier) === isbn));
    if (info) {
      const image = info.imageLinks && (info.imageLinks.thumbnail || info.imageLinks.smallThumbnail);
      applyMartinusBook({
        totalPages: Number(info.pageCount) > 0 ? Math.round(Number(info.pageCount)) : 0,
        genres: (Array.isArray(info.categories) ? info.categories : []).flatMap((category) => String(category).split("/")).map((genre) => genre.trim()).filter(Boolean).slice(0, 3),
        cover: image ? String(image).replace(/^http:/, "https:").replace("&edge=curl", "") : "",
        description: pendingBookMeta && pendingBookMeta.description ? "" :
          typeof info.description === "string" ? info.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : ""
      });
    }
  } catch (error) {
    console.warn("Google Books zo zariadenia neodpovedá.", error);
  }
  if (!coverData) {
    const cover = await openLibraryCoverByIsbn(isbn);
    if (cover && !coverData) applyMartinusBook({ cover });
  }
}

async function completeBookFromCatalogs() {
  const title = $("#title").value.trim();
  const isbn = $("#isbn").value.trim();
  const hasDescription = Boolean(pendingBookMeta && pendingBookMeta.description);
  const missing = !$("#totalPages").value || !$("#genres").value.trim() || !coverData || !hasDescription;
  if (!missing || (!title && !isbn) || !navigator.onLine) return;
  try {
    const found = await api("/api/lookup/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, author: $("#author").value.trim(), isbn })
    });
    if (found) {
      applyMartinusBook({
        totalPages: found.totalPages,
        genres: found.genres,
        cover: found.cover,
        description: hasDescription ? "" : found.description
      });
    }
  } catch (error) {
    console.warn("Doplnenie údajov z katalógov zlyhalo.", error);
  }
  await completeBookFromDevice();
}

function applyMartinusBook(book) {
  if (!$("#title").value.trim()) $("#title").value = book.title || "";
  if (!$("#author").value.trim()) $("#author").value = book.author || "";
  if (!$("#isbn").value.trim()) $("#isbn").value = book.isbn || "";
  if (!$("#totalPages").value && book.totalPages) $("#totalPages").value = book.totalPages;
  if (book.format) setChoiceValue("format", book.format);
  if (book.martinusUrl) $("#martinusUrl").value = book.martinusUrl;
  if (book.series && !$("#series").value.trim()) $("#series").value = book.series;
  if (book.cover && !coverData) setCoverData(book.cover);
  if (Array.isArray(book.genres) && book.genres.length && !$("#genres").value.trim()) $("#genres").value = book.genres.join(", ");
  pendingBookMeta = { ...(pendingBookMeta || {}) };
  if (book.rating && Number(book.rating.value) > 0) pendingBookMeta.martinusRating = book.rating;
  if (book.description) pendingBookMeta.description = String(book.description);
  if (book.description && !$("#description").value.trim()) $("#description").value = String(book.description);
  updateCoverPreview();
}

export function openBook(book) {
  setScanSeries(null);
  form.reset();
  form.dataset.stage = book ? "details" : "find";
  pendingBookMeta = null;
  reopenDetailsId = "";
  setAddMethod("isbn");
  $("#title-results").hidden = true;
  ["martinus-status", "title-catalog-status", "isbn-catalog-status"].forEach((id) => setLookupStatus(id, ""));
  setEditingId(book ? book.id : null);
  // form.reset() does not clear a hidden field: a new book would otherwise get the ID of the last edited book.
  form.elements.namedItem("id").value = book ? book.id : "";
  setCoverData(book ? book.cover || "" : "");
  $("#modal-title").textContent = book ? book.title : "Pridať knihu";
  $("#modal-eyebrow").textContent = book ? "Úprava knihy" : "Nová kniha";
  $("#delete-book").hidden = !book;
  for (const [key, value] of Object.entries(book || {})) {
    const field = form.elements.namedItem(key);
    if (field && field.type !== "file" && key !== "completedAt") field.value = value ?? "";
  }
  $("#completedAt").value = completedDateInputValue(book && book.completedAt);
  $("#genres").value = book ? bookGenres(book).join(", ") : "";
  $("#tags").value = book ? bookTags(book).join(", ") : "";
  renderTagSuggestions();
  $("#description").value = book ? bookDescription(book) : "";
  if (book) $("#notes").value = bookNotes(book);
  syncChoiceControls();
  updateCoverPreview();
  $("#lentOut").value = "true";
  $("#lentOut").checked = Boolean(book && book.lentOut === true);
  updateLoanFields();
  updateReleaseField();
  updateCompletionDateField();
  updatePageFields();
  dialog.showModal();
}

function updateCoverPreview() {
  $("#form-hero-cover").innerHTML = coverData ? `<img src="${escapeHtml(coverData)}" alt=""><span class="form-hero-cover-hint">Zmeniť</span>` : "<span>+ Pridať obálku</span>";
  $("#remove-cover").hidden = !coverData;
  const img = $("#cover-preview");
  img.hidden = !coverData;
  if (coverData) img.src = coverData;
  else img.removeAttribute("src");
}

// Loan fields by ownership: borrowed from someone, or an owned book lent to someone.
export function updateLoanFields(fillDates = false) {
  const ownership = $("#ownership").value;
  const lentOut = ownership === "Vlastním" && $("#lentOut").checked;
  $("#loan-borrowed-fields").hidden = ownership !== "Požičané";
  $("#loan-lent-fields").hidden = ownership !== "Vlastním";
  $("#loan-lent-grid").hidden = !lentOut;
  if (!fillDates) return;
  if (ownership === "Požičané" && !$("#loanDate").value) $("#loanDate").value = dateFieldValue("");
  if (lentOut && !$("#lentDate").value) $("#lentDate").value = dateFieldValue("");
}

function updateReleaseField() {
  $(".release-field").hidden = $("#status").value !== "Čaká na vydanie";
}

// A read book has no current page (it equals the page count), so the field is not offered.
function updatePageFields() {
  $("#currentPage-field").hidden = $("#status").value === "Prečítané";
  $("#currentPage").setCustomValidity("");
}

function updateCompletionDateField() {
  const completed = $("#status").value === "Prečítané";
  $(".completion-date-field").hidden = !completed;
  // Today's date is offered only when the book is being marked as read now. A book that is already read and has no
  // date (an import, for example) keeps no date; otherwise every edit would move it into this month's statistics.
  const existing = editingId ? books.find((book) => book.id === editingId) : null;
  const alreadyRead = Boolean(existing && existing.status === "Prečítané");
  if (completed && !$("#completedAt").value && !alreadyRead) {
    $("#completedAt").value = completedDateInputValue(new Date().toISOString());
  }
}

function syncChoiceGroup(name) {
  const source = $(`#${name}`);
  const group = form.querySelector(`[data-choice-group="${name}"]`);
  group.querySelectorAll(".choice-button").forEach((button) => {
    const selected = button.dataset.choiceValue === source.value;
    button.setAttribute("aria-checked", String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
}

function syncChoiceControls() {
  ["format", "ownership", "status"].forEach(syncChoiceGroup);
}

export function setChoiceValue(name, value) {
  const source = $(`#${name}`);
  if (!Array.from(source.options).some((option) => option.value === value)) return;
  source.value = value;
  source.dispatchEvent(new Event("change", { bubbles: true }));
}

export function isMartinusUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["martinus.sk", "www.martinus.sk"].includes(url.hostname);
  } catch {
    return false;
  }
}

export async function importFromMartinus(urlOverride = "") {
  const url = (urlOverride || $("#martinusUrl").value).trim();
  if (!url) {
    setLookupStatus("martinus-status", "Vlož odkaz na stránku knihy.", "is-error");
    $("#martinusUrl").focus();
    return;
  }
  if (urlOverride) $("#martinusUrl").value = url;
  const button = $("#martinus-import");
  const idleLabel = button.textContent;
  button.disabled = true;
  button.textContent = "Načítavam…";
  button.classList.add("is-loading");
  button.setAttribute("aria-busy", "true");
  setLookupStatus("martinus-status", "Načítavam údaje zo stránky. Môže to chvíľu trvať…", "is-loading");
  try {
    const book = await api("/api/lookup/link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url })
    });
    pendingBookMeta = { ...(pendingBookMeta || {}) };
    if (book.rating && Number(book.rating.value) > 0) pendingBookMeta.martinusRating = book.rating;
    if (book.description) pendingBookMeta.description = String(book.description);
    if (!$("#title").value.trim() || isMartinusUrl($("#title").value.trim())) $("#title").value = book.title || "";
    if (!$("#author").value.trim()) $("#author").value = book.author || "";
    if (!$("#isbn").value.trim()) $("#isbn").value = book.isbn || "";
    if (!$("#totalPages").value && book.totalPages) $("#totalPages").value = book.totalPages;
    if (book.format) setChoiceValue("format", book.format);
    $("#martinusUrl").value = book.martinusUrl || url;
    if (book.cover && !coverData) setCoverData(book.cover);
    if (Array.isArray(book.genres) && book.genres.length && !$("#genres").value.trim()) $("#genres").value = book.genres.join(", ");
    updateCoverPreview();
    setLookupStatus("martinus-status", "Údaje načítané. Skontroluj ich a potom ulož knihu.", "is-success");
  } catch (error) {
    setLookupStatus("martinus-status", error.message, "is-error");
  } finally {
    button.disabled = false;
    button.textContent = idleLabel;
    button.classList.remove("is-loading");
    button.removeAttribute("aria-busy");
  }
}

export async function lookupBooks(query, button) {
  const searchQuery = String(query || "").trim();
  const martinUrl = $("#martinusUrl").value.trim();
  const statusId = button.id === "lookup-title" ? "title-catalog-status" : "isbn-catalog-status";
  if (brandSources && isMartinusUrl(searchQuery)) return importFromMartinus(searchQuery);
  if (brandSources && !searchQuery && isMartinusUrl(martinUrl)) return importFromMartinus(martinUrl);
  if (!searchQuery) {
    setLookupStatus(statusId, brandSources ? "Zadaj názov alebo ISBN, prípadne vlož vyššie odkaz z Martinusu." : "Zadaj názov alebo ISBN.", "is-error");
    return;
  }
  const idleLabel = button.textContent;
  button.disabled = true;
  button.textContent = "Hľadám…";
  button.classList.add("is-loading");
  button.setAttribute("aria-busy", "true");
  setLookupStatus(statusId, "Hľadám v Google Books a Open Library…", "is-loading");
  try {
    const isbnQuery = /^isbn:/i.test(searchQuery) ? searchQuery.slice(5).toUpperCase().replace(/[^0-9X]/g, "") : "";
    if (/^(97[89]\d{10}|\d{9}[\dX])$/.test(isbnQuery)) {
      // 1. Own library: a book I already have need not be looked up on the web.
      const owned = !editingId && books.find((book) => isbnAs13(book.isbn) === isbnAs13(isbnQuery));
      if (owned) {
        dialog.close();
        openBookDetails(owned);
        showToast(`Túto knihu už máš v knižnici: „${owned.title}“.`);
        return;
      }
      // 2. Shared TyCitaj catalogue on the server: a book someone has already looked up.
      if (navigator.onLine) {
        try {
          const response = await fetch(`/api/catalog/isbn/${encodeURIComponent(isbnQuery)}`);
          if (response.ok) {
            applyMartinusBook(await response.json());
            await completeBookFromCatalogs();
            setLookupStatus(statusId, "Kniha sa našla v katalógu TyCitaj. Skontroluj údaje a ulož.", "is-success");
            return;
          }
        } catch (error) {
          console.warn("Katalóg TyCitaj neodpovedá, skúšam ďalšie zdroje.", error);
        }
      }
    }
    if ((brandSources || shopLookup) && /^(97[89]\d{10}|\d{9}[\dX])$/.test(isbnQuery) && navigator.onLine) {
      setLookupStatus(statusId, brandSources ? "Hľadám knihu na Martinuse podľa ISBN…" : "Hľadám knihu podľa ISBN…", "is-loading");
      try {
        const response = await fetch("/api/lookup/martinus-isbn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isbn: isbnQuery })
        });
        if (response.ok) {
          applyMartinusBook(await response.json());
          setLookupStatus(statusId, brandSources ? "Kniha sa našla na Martinuse. Skontroluj údaje a ulož." : "Kniha sa našla. Skontroluj údaje a ulož.", "is-success");
          return;
        }
      } catch (error) {
        console.warn("Vyhľadanie na Martinuse zlyhalo, skúšam katalógy.", error);
      }
      // Slovak and Czech books that Martinus does not return (or fails on) are often found by Databáze knih, cover included.
      setLookupStatus(statusId, brandSources ? "Na Martinuse sa nenašla, hľadám na Databáze knih…" : "Hľadám v ďalších zdrojoch…", "is-loading");
      try {
        const response = await fetch("/api/lookup/databazeknih-isbn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isbn: isbnQuery })
        });
        if (response.ok) {
          applyMartinusBook(await response.json());
          await completeBookFromCatalogs();
          setLookupStatus(statusId, brandSources ? "Kniha sa našla na Databáze knih. Skontroluj údaje (počet strán) a ulož." : "Kniha sa našla. Skontroluj údaje (počet strán) a ulož.", "is-success");
          return;
        }
      } catch (error) {
        console.warn("Vyhľadanie na Databáze knih zlyhalo, skúšam katalógy.", error);
      }
      setLookupStatus(statusId, "Hľadám v Google Books a Open Library…", "is-loading");
    }
    const googleUrl = `/api/lookup/google-books?q=${encodeURIComponent(searchQuery)}`;
    const openLibraryUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(searchQuery)}&limit=5&fields=title,author_name,isbn,number_of_pages_median`;
    const results = await Promise.allSettled([googleUrl, openLibraryUrl].map(async (url) => {
      const response = await fetch(url);
      if (!response.ok) {
        // The server has Google Books limited: try straight from the device.
        if (url === googleUrl) return googleBooksFromDevice(searchQuery);
        throw new Error(`Katalóg neodpovedá (${response.status}).`);
      }
      return response.json();
    }));
    const googleResult = results[0].status === "fulfilled" ? results[0].value : null;
    const openLibraryResult = results[1].status === "fulfilled" ? results[1].value : null;
    const googleInfo = googleResult && googleResult.items && googleResult.items[0] && googleResult.items[0].volumeInfo;
    const openLibraryInfo = openLibraryResult && openLibraryResult.docs && openLibraryResult.docs[0];
    if (!googleInfo && !openLibraryInfo) {
      const failures = results.filter((result) => result.status === "rejected");
      const rateLimitedCatalogs = results.flatMap((result, index) =>
        result.status === "rejected" && String(result.reason).includes("429") ?
          [index === 0 ? "Google Books" : "Open Library"] : []
      );
      // When one catalogue answered and does not have the book, it must not look as if only that limited one was searched.
      const message = rateLimitedCatalogs.length === 1 && failures.length === 1 ?
        (rateLimitedCatalogs[0] === "Google Books" ?
          "V Open Library sa kniha nenašla a Google Books momentálne obmedzuje vyhľadávanie (HTTP 429)." :
          "V Google Books sa kniha nenašla a Open Library momentálne obmedzuje vyhľadávanie (HTTP 429).") :
        rateLimitedCatalogs.length === 1 ?
        `${rateLimitedCatalogs[0]} momentálne obmedzuje vyhľadávanie (HTTP 429).` :
        rateLimitedCatalogs.length > 1 ? "Google Books a Open Library momentálne obmedzujú vyhľadávanie (HTTP 429)." :
        failures.length ? "Knižné katalógy momentálne neodpovedajú." : "V katalógoch sa kniha nenašla.";
      setLookupStatus(statusId, brandSources ? `${message} Skús to neskôr, vlož vyššie odkaz z Martinusu alebo doplň údaje manuálne.` : `${message} Skús to neskôr alebo doplň údaje manuálne.`, "is-error");
      return;
    }
    if (!$("#title").value.trim()) $("#title").value = (googleInfo && googleInfo.title) || (openLibraryInfo && openLibraryInfo.title) || "";
    if (!$("#author").value.trim()) {
      $("#author").value = (googleInfo && googleInfo.authors && googleInfo.authors.join(", ")) ||
        (openLibraryInfo && openLibraryInfo.author_name && openLibraryInfo.author_name.join(", ")) || "";
    }
    if (!$("#isbn").value.trim()) {
      const identifier = googleInfo && googleInfo.industryIdentifiers &&
        (googleInfo.industryIdentifiers.find((entry) => entry.type === "ISBN_13") || googleInfo.industryIdentifiers[0]);
      const isbn = (identifier && identifier.identifier) || (openLibraryInfo && openLibraryInfo.isbn && openLibraryInfo.isbn[0]);
      if (isbn) $("#isbn").value = isbn;
    }
    const pageCount = (googleInfo && googleInfo.pageCount) || (openLibraryInfo && openLibraryInfo.number_of_pages_median);
    if (!$("#totalPages").value && pageCount) $("#totalPages").value = pageCount;
    await completeBookFromCatalogs();
    const hasFailure = results.some((result) => result.status === "rejected");
    setLookupStatus(statusId, hasFailure ?
      "Údaje doplnené z dostupného katalógu. Skontroluj ich a ulož." :
      "Údaje načítané. Skontroluj ich a ulož.", "is-success");
  } catch (error) {
    setLookupStatus(statusId, brandSources ? `${error.message} Skús odkaz z Martinusu alebo doplň údaje manuálne.` : `${error.message} Doplň údaje manuálne.`, "is-error");
  } finally {
    button.disabled = false;
    button.textContent = idleLabel;
    button.classList.remove("is-loading");
    button.removeAttribute("aria-busy");
  }
}

// An imported variable is read-only: other files change these through the functions below.
export function setReopenDetailsId(value) {
  reopenDetailsId = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupBookForm() {
  $("#add-button").addEventListener("click", () => openBook());

  dialog.querySelector(".modal-close").addEventListener("click", () => dialog.close());

  $("#cancel-form").addEventListener("click", () => dialog.close());

  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });

  ["format", "ownership", "status"].forEach((name) => {
    $(`#${name}`).addEventListener("change", () => {
      syncChoiceGroup(name);
      if (name === "status") {
        updateReleaseField();
        updateCompletionDateField();
        updatePageFields();
      }
      if (name === "ownership") updateLoanFields(true);
    });
    const group = form.querySelector(`[data-choice-group="${name}"]`);
    group.addEventListener("click", (event) => {
      const option = event.target.closest(".choice-button");
      if (option) setChoiceValue(name, option.dataset.choiceValue);
    });
    group.addEventListener("keydown", (event) => {
      const options = [...group.querySelectorAll(".choice-button")];
      const current = options.indexOf(event.target.closest(".choice-button"));
      if (current < 0) return;
      let next = current;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (current + 1) % options.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (current - 1 + options.length) % options.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = options.length - 1;
      else return;
      event.preventDefault();
      const option = options[next];
      setChoiceValue(name, option.dataset.choiceValue);
      option.focus();
    });
  });

  $("#coverFile").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return showToast("Vyber obrázkový súbor.");
    if (file.size > 7 * 1024 * 1024) return showToast("Obálka musí mať najviac 7 MB.");
    const reader = new FileReader();
    reader.onload = () => { setCoverData(reader.result); updateCoverPreview(); };
    reader.onerror = () => showToast("Obrázok sa nepodarilo načítať.");
    reader.readAsDataURL(file);
  });

  $("#remove-cover").addEventListener("click", () => { setCoverData(""); $("#coverFile").value = ""; updateCoverPreview(); });

  $("#lookup-title").addEventListener("click", () => { void searchTitleOnMartinus(); });

  $("#lookup-isbn").addEventListener("click", () => lookupBooks($("#isbn").value ? `isbn:${$("#isbn").value}` : "", $("#lookup-isbn")));

  $("#martinus-import").addEventListener("click", () => importFromMartinus());

  $("#martinusUrl").addEventListener("input", () => setLookupStatus("martinus-status", ""));

  $("#martinusUrl").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      importFromMartinus();
    }
  });

  $("#title").addEventListener("input", () => setLookupStatus("title-catalog-status", ""));

  $("#isbn").addEventListener("input", () => setLookupStatus("isbn-catalog-status", ""));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    data.totalPages = Number(data.totalPages) || 0;
    data.currentPage = Number(data.currentPage) || 0;
    if (data.status === "Prečítané") {
      if (data.totalPages > 0) data.currentPage = data.totalPages;
    } else if (data.totalPages > 0 && data.currentPage > data.totalPages) {
      const pageMessage = "Aktuálna strana nemôže byť väčšia než počet strán.";
      showToast(pageMessage, "warn");
      $("#currentPage").setCustomValidity(translateUi(pageMessage));
      $("#currentPage").reportValidity();
      return;
    }
    data.cover = coverData;
    data.series = String(data.series || "").replace(/\s+/g, " ").trim().slice(0, 120);
    data.seriesNumber = data.series ? Math.max(0, Math.min(999, Number(data.seriesNumber) || 0)) : 0;
    data.genres = String(data.genres || "").split(",").map((genre) => genre.trim()).filter(Boolean).slice(0, 10);
    data.tags = String(data.tags || "").split(",").map((tag) => tag.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 30);
    if (pendingBookMeta) Object.assign(data, pendingBookMeta);
    // The description from the form wins over catalogue data (the user may have edited it).
    data.description = $("#description").value.trim();
    if (!editingId) delete data.id;
    const existing = books.find((book) => book.id === editingId);
    data.sessions = existing ? existing.sessions || [] : [];
    data.lentOut = data.ownership === "Vlastním" && $("#lentOut").checked;
    if (data.ownership !== "Požičané") data.loanFrom = data.loanDate = data.loanDue = "";
    if (!data.lentOut) data.lentTo = data.lentDate = data.lentDue = "";
    // A book in progress on its last page is finished.
    if (data.status === "Čítam" && data.totalPages > 0 && data.currentPage >= data.totalPages) data.status = "Prečítané";
    data.completedAt = data.status === "Prečítané" ?
      completedDateFromInput($("#completedAt").value) ||
        (existing && existing.status === "Prečítané" ? existing.completedAt || "" : new Date().toISOString()) : "";
    try {
      const endpoint = editingId ? `/api/books/${encodeURIComponent(editingId)}` : "/api/books";
      await api(endpoint, { method: editingId ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      // A return reminder needs notifications allowed; the app asks only with the first due date.
      if ((data.loanDue || data.lentDue) && window.TycitajAndroid && window.TycitajAndroid.isNative) {
        window.TycitajAndroid.requestNotificationPermission().catch(() => {});
      }
      savingBookForm = true;
      dialog.close();
      await loadBooks();
      savingBookForm = false;
      showToast(editingId ? "Kniha bola upravená." : "Kniha bola pridaná do knižnice.");
      const series = editingId ? null : scanSeries;
      setScanSeries(null);
      if (series) {
        const next = await askConfirm({
          title: "Naskenovať ďalšiu knihu?",
          message: translateUi(series.name ? `Kniha je na poličke „${series.name}“ v stave Chcem čítať.` : "Kniha je v stave Chcem čítať."),
          confirmLabel: "Skenovať ďalšiu",
          cancelLabel: "Hotovo",
          tone: "primary"
        });
        if (next) startShelfScan(series.name);
      }
      if (reopenDetailsId) {
        const updated = books.find((book) => book.id === reopenDetailsId);
        reopenDetailsId = "";
        if (updated) openBookDetails(updated);
      }
    } catch (error) { showToast(error.message); }
  });

  $("#fab-add").addEventListener("click", () => openBook());

  $("#form-hero-cover").addEventListener("click", () => $("#coverFile").click());

  dialog.addEventListener("close", () => {
    if (!reopenDetailsId || savingBookForm) return;
    const book = books.find((item) => item.id === reopenDetailsId);
    reopenDetailsId = "";
    if (book) openBookDetails(book);
  });

  ["totalPages", "currentPage"].forEach((id) => $("#" + id).addEventListener("input", () => $("#currentPage").setCustomValidity("")));

  $("#add-chooser").addEventListener("click", (event) => {
    const method = event.target.closest("[data-add-method]");
    if (!method) return;
    setAddMethod(method.dataset.addMethod);
    // ISBN or scanner: where the device can, the camera opens right away.
    const canScan = window.isSecureContext && (typeof window.BarcodeDetector === "function" || nativeOcrAvailable()) && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
    if (method.dataset.addMethod === "isbn" && canScan) return openBarcodeScanner("add");
    const focusTarget = { isbn: "#isbn", title: "#title", link: "#martinusUrl" }[method.dataset.addMethod];
    if (focusTarget) $(focusTarget).focus();
  });

  $("#add-manual").addEventListener("click", () => {
    form.dataset.stage = "details";
    $("#title").focus();
  });

  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || form.dataset.stage !== "find" || event.target.tagName !== "INPUT") return;
    event.preventDefault();
    const trigger = { isbn: "#lookup-isbn", title: "#lookup-title", link: "#martinus-import" }[form.dataset.method];
    if (trigger) $(trigger).click();
  });

  $("#title-results").addEventListener("click", (event) => {
    const option = event.target.closest("[data-title-result]");
    const results = $("#title-results").titleResults || [];
    const result = option && results[Number(option.dataset.titleResult)];
    if (result) void chooseTitleResult(result);
  });
}
