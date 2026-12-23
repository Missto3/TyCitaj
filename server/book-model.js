// The book record: allowed values, clean-up of a book, tags, shelves, duplicates.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const { randomUUID } = require("node:crypto");
const { safeRemoteImage } = require("../bookmory");
const { normalizeDuplicateText, normalizeIsbn, shareIdPattern } = require("./text");

const allowedOwnership = new Set(["Vlastním", "Nevlastním", "Požičané"]);
const allowedStatuses = new Set(["Čítam", "Chcem čítať", "Pozastavené", "Nedočítané", "Čaká na vydanie", "Prečítané"]);
const legacyStatuses = new Map([["V očakávaní", "Čaká na vydanie"]]);
const allowedFormats = new Set(["Pevná väzba", "Mäkká väzba", "E-kniha", "Audiokniha"]);
const legacyFormats = new Map([["Papierová", "Mäkká väzba"]]);

function booksFromRequest(list) {
  return (Array.isArray(list) ? list : []).slice(0, 5000).flatMap((book) => {
    try {
      return [normalizeBook(book, book)];
    } catch {
      return [];
    }
  });
}

function normalizeGenres(value) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const genres = [];
  for (const entry of list) {
    const genre = String(entry || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (genre && !genres.some((known) => known.toLowerCase() === genre.toLowerCase())) genres.push(genre);
    if (genres.length >= 10) break;
  }
  return genres;
}

function normalizeBook(input, existing = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Kniha musí byť objekt.");
  }
  const book = { ...existing, ...input };
  book.title = String(book.title || "").trim();
  if (!book.title) throw new Error("Názov knihy je povinný.");
  if (book.title.length > 300) throw new Error("Názov knihy je príliš dlhý.");
  book.id = existing.id || input.id || randomUUID();
  book.author = String(book.author || "").trim().slice(0, 300);
  book.ownership = allowedOwnership.has(book.ownership) ? book.ownership : "Nevlastním";
  if (legacyStatuses.has(book.status)) book.status = legacyStatuses.get(book.status);
  book.status = allowedStatuses.has(book.status) ? book.status : "Chcem čítať";
  if (legacyFormats.has(book.format)) book.format = legacyFormats.get(book.format);
  book.format = allowedFormats.has(book.format) ? book.format : "Mäkká väzba";
  if (book.rating !== undefined) {
    const rating = Math.round(Number(book.rating) * 4) / 4;
    book.rating = Number.isFinite(rating) && rating > 0 && rating <= 5 ? rating : 0;
  }
  if (book.martinusRating !== undefined) {
    const value = Number(book.martinusRating && book.martinusRating.value);
    const count = Number(book.martinusRating && book.martinusRating.count);
    book.martinusRating = Number.isFinite(value) && value > 0 && value <= 5
      ? { value: Math.round(value * 10) / 10, count: Number.isFinite(count) && count > 0 ? Math.round(count) : 0 }
      : null;
  }
  if (book.description !== undefined) book.description = String(book.description || "").slice(0, 5000);
  if (book.ratings !== undefined) book.ratings = normalizeCatalogRatings(book.ratings);
  if (book.ratingsChecked !== undefined) {
    book.ratingsChecked = (Array.isArray(book.ratingsChecked) ? book.ratingsChecked : [])
      .filter((site) => typeof site === "string" && site.length <= 30).slice(0, 20);
  }
  book.isbn = String(book.isbn || "").trim().slice(0, 40);
  book.martinusUrl = String(book.martinusUrl || "").trim().slice(0, 2000);
  book.notes = String(book.notes || "").slice(0, 20000);
  const isUploadedCover = typeof book.cover === "string" && book.cover.startsWith("data:image/");
  const isRemoteCover = Boolean(safeRemoteImage(book.cover));
  book.cover = isUploadedCover || isRemoteCover ? book.cover : "";
  book.totalPages = Math.max(0, Number.parseInt(book.totalPages, 10) || 0);
  book.currentPage = Math.max(0, Number.parseInt(book.currentPage, 10) || 0);
  book.sessions = Array.isArray(book.sessions) ? book.sessions : [];
  if (book.genres !== undefined) book.genres = normalizeGenres(book.genres);
  if (book.tags !== undefined) book.tags = normalizeTags(book.tags);
  // Požičanie: "Požičané" = kniha od niekoho, lentOut = vlastná kniha je u niekoho.
  const loanText = (value) => String(value || "").trim().slice(0, 120);
  const loanDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : "";
  const borrowed = book.ownership === "Požičané";
  if (borrowed || book.loanFrom !== undefined || book.loanDate !== undefined || book.loanDue !== undefined) {
    book.loanFrom = borrowed ? loanText(book.loanFrom) : "";
    book.loanDate = borrowed ? loanDay(book.loanDate) : "";
    book.loanDue = borrowed ? loanDay(book.loanDue) : "";
  }
  const lentOut = book.ownership === "Vlastním" && (book.lentOut === true || book.lentOut === "true");
  if (lentOut || book.lentOut !== undefined || book.lentTo !== undefined || book.lentDate !== undefined || book.lentDue !== undefined) {
    book.lentOut = lentOut;
    book.lentTo = lentOut ? loanText(book.lentTo) : "";
    book.lentDate = lentOut ? loanDay(book.lentDate) : "";
    book.lentDue = lentOut ? loanDay(book.lentDue) : "";
  }
  if (book.seriesVolumes !== undefined) {
    book.seriesVolumes = (Array.isArray(book.seriesVolumes) ? book.seriesVolumes : [])
      .filter((volume) => volume && typeof volume.title === "string" && volume.title.trim()).slice(0, 60)
      .map((volume) => ({ number: Math.max(0, Math.min(999, Number(volume.number) || 0)), title: volume.title.trim().slice(0, 300), ...(Number(volume.year) > 0 ? { year: Number(volume.year) } : {}) }));
  }
  if (book.loanHistory !== undefined) {
    book.loanHistory = (Array.isArray(book.loanHistory) ? book.loanHistory : [])
      .filter((entry) => entry && typeof entry === "object")
      .slice(-30)
      .map((entry) => ({
        kind: entry.kind === "lent" ? "lent" : "borrowed",
        who: loanText(entry.who),
        from: loanDay(entry.from),
        due: loanDay(entry.due),
        returned: loanDay(entry.returned)
      }));
  }
  if (book.dnfReasons !== undefined) {
    book.dnfReasons = (Array.isArray(book.dnfReasons) ? book.dnfReasons : [])
      .filter((reason) => typeof reason === "string" && reason.trim())
      .map((reason) => reason.trim().slice(0, 60)).slice(0, 12);
  }
  if (book.dnfNote !== undefined) book.dnfNote = String(book.dnfNote || "").slice(0, 500);
  if (book.dnfPage !== undefined) book.dnfPage = Math.max(0, Number.parseInt(book.dnfPage, 10) || 0);
  book.createdAt = existing.createdAt || input.createdAt || new Date().toISOString();
  const previousUpdate = Date.parse(existing.updatedAt);
  book.updatedAt = new Date(Number.isFinite(previousUpdate) ? Math.max(Date.now(), previousUpdate + 1) : Date.now()).toISOString();
  return book;
}

// Štítky knihy: zároveň ručne skladané poličky (polička "Wishlist" = kniha so štítkom "Wishlist").
function normalizeTags(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(",");
  const seen = new Set();
  const tags = [];
  for (const item of list) {
    const tag = String(item || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const key = tag.toLocaleLowerCase("sk");
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 30) break;
  }
  return tags;
}

// Vlastné štítky používateľa; štítky, ktoré prišli z importu Bookmory (bookmoryTags), sa medzi ne nerátajú.
function userTags(book) {
  const imported = new Set((Array.isArray(book.bookmoryTags) ? book.bookmoryTags : []).map((tag) => String(tag).toLocaleLowerCase("sk")));
  return (Array.isArray(book.tags) ? book.tags : []).filter((tag) => typeof tag === "string" && tag && !imported.has(tag.toLocaleLowerCase("sk")));
}

const shelfFilterKeys = ["status", "ownership", "format", "genre", "tag"];

// Vlastné poličky: "tag" = ručne vybrané knihy (štítok), "filter" = knihy podľa uložených filtrov.
function normalizeShelves(value) {
  const seen = new Set();
  const shelves = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (!item || typeof item !== "object") continue;
    const name = String(item.name || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const key = name.toLocaleLowerCase("sk");
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const id = /^[\w-]{1,60}$/.test(String(item.id || "")) ? String(item.id) : randomUUID();
    const shelf = { id, name, kind: item.kind === "filter" ? "filter" : "tag" };
    // Polička prevzatá zo zdieľaného zoznamu: odkaz na zdroj, či odoberá zmeny, a knihy zdroja pri poslednej synchronizácii.
    if (shelf.kind === "tag" && shareIdPattern.test(String(item.shareId || ""))) {
      shelf.shareId = String(item.shareId);
      shelf.follow = item.follow === true;
      shelf.syncedKeys = (Array.isArray(item.syncedKeys) ? item.syncedKeys : [])
        .map((key) => String(key).slice(0, 200)).filter(Boolean).slice(0, 1000);
    }
    if (shelf.kind === "filter") {
      const source = item.filter && typeof item.filter === "object" ? item.filter : {};
      shelf.filter = {};
      for (const filterKey of shelfFilterKeys) {
        const filterValue = String(source[filterKey] || "").trim().slice(0, 60);
        if (filterValue) shelf.filter[filterKey] = filterValue;
      }
    }
    shelves.push(shelf);
    if (shelves.length >= 50) break;
  }
  return shelves;
}

function findDuplicateBook(books, candidate, excludedId = "") {
  const title = normalizeDuplicateText(candidate.title);
  const author = normalizeDuplicateText(candidate.author);
  const isbn = normalizeIsbn(candidate.isbn);

  return books.find((book) => {
    if (excludedId && book.id === excludedId) return false;
    const existingIsbn = normalizeIsbn(book.isbn);
    if (isbn && existingIsbn && isbn === existingIsbn) return true;
    return title === normalizeDuplicateText(book.title) &&
      author === normalizeDuplicateText(book.author);
  }) || null;
}

// Pri oprave sa nič nezlučuje (ani pri rovnakom ISBN), druhá kniha s rovnakým ID len dostane nové ID.
function withUniqueBookIds(list) {
  const seen = new Set();
  let duplicates = 0;
  const books = (Array.isArray(list) ? list : []).map((book) => {
    if (!book || !book.id || !seen.has(book.id)) {
      if (book && book.id) seen.add(book.id);
      return book;
    }
    duplicates += 1;
    const renamed = { ...book, id: randomUUID() };
    seen.add(renamed.id);
    return renamed;
  });
  return { books, duplicates };
}

function duplicateBookError(book) {
  return `Kniha „${book.title}“ už v knižnici existuje.`;
}

// Hodnotenia z katalógov: { google: { value, count, url }, openlibrary: { … } }.
function normalizeCatalogRatings(value) {
  const ratings = {};
  for (const source of ["google", "openlibrary", "goodreads", "databazeknih"]) {
    const entry = value && typeof value === "object" ? value[source] : null;
    if (!entry || typeof entry !== "object") continue;
    const score = Number(entry.value);
    const count = Number(entry.count);
    let url = "";
    try {
      const parsed = new URL(String(entry.url || ""));
      if (parsed.protocol === "https:") url = parsed.toString().slice(0, 500);
    } catch { /* bez odkazu */ }
    if (!url && !(score > 0)) continue;
    ratings[source] = {
      value: Number.isFinite(score) && score > 0 && score <= 5 ? Math.round(score * 10) / 10 : 0,
      count: Number.isFinite(count) && count > 0 ? Math.round(count) : 0,
      url
    };
  }
  return ratings;
}

// Rovnaké ID v importe: tá istá kniha sa zlúči (ostane novšia verzia, záznamy čítania sa spoja),
// iná kniha s tým istým ID dostane nové ID. Import kvôli tomu nezlyhá.
function resolveImportDuplicates(books) {
  const byId = new Map();
  const result = [];
  let duplicates = 0;
  for (const book of books) {
    const index = byId.get(book.id);
    if (index === undefined) {
      byId.set(book.id, result.length);
      result.push(book);
      continue;
    }
    duplicates += 1;
    const kept = result[index];
    if (findDuplicateBook([kept], book)) {
      const newer = (Date.parse(book.updatedAt) || 0) >= (Date.parse(kept.updatedAt) || 0) ? book : kept;
      const seen = new Set();
      const sessions = [...(kept.sessions || []), ...(book.sessions || [])].filter((session) => {
        const key = JSON.stringify(session);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      result[index] = { ...newer, sessions };
    } else {
      const renamed = { ...book, id: randomUUID() };
      byId.set(renamed.id, result.length);
      result.push(renamed);
    }
  }
  return { books: result, duplicates };
}

module.exports = {
  booksFromRequest, duplicateBookError, findDuplicateBook, legacyFormats, legacyStatuses, normalizeBook,
  normalizeCatalogRatings, normalizeGenres, normalizeShelves, resolveImportDuplicates, userTags,
  withUniqueBookIds
};
