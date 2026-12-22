// Export to JSON, CSV and Bookmory ZIP, import of backups.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const { BookmoryFormatError, exportBookmory, importBookmory } = require("../bookmory");
const { normalizeIsbn } = require("./text");
const { serializedWrite } = require("./storage");
const { booksFromRequest, normalizeBook, normalizeShelves, resolveImportDuplicates, userTags } = require("./book-model");
const { readLibrary, writeLibrary } = require("./library");

// Export do CSV a ZIP bez ukladania: appka pošle svoje knihy a dostane súbor.
async function exportFile(req, res, next) {
  try {
    const format = req.body && req.body.format;
    const list = booksFromRequest(req.body && req.body.books);
    if (format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.csv"');
      return res.send(exportCsv(list));
    }
    if (format === "zip") {
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.zip"');
      return res.send(await exportBookmory(list));
    }
    res.status(400).json({ error: "Vyber formát CSV alebo ZIP." });
  } catch (error) {
    next(error);
  }
}

// Záloha z Bookmory sa rozbalí na serveri a knihy sa vrátia appke; nič sa neukladá.
async function importFile(req, res, next) {
  try {
    if (!req.body || req.body.format !== "bookmory") return res.status(400).json({ error: "Podporovaný je iba súbor Bookmory." });
    const imported = await importBookmory(decodeBookmoryUpload(req.body.file));
    const { books: list, duplicates } = resolveImportDuplicates(imported.map((book) => normalizeBook(book, book)));
    res.json({ books: list, duplicates });
  } catch (error) {
    if (error instanceof BookmoryFormatError) return res.status(400).json({ error: error.message });
    next(error);
  }
}

// CSV v stĺpcoch, ktoré poznajú Goodreads a StoryGraph, doplnené o údaje TyCitaj.
function exportCsv(books) {
  const cell = (value) => {
    const text = value === undefined || value === null ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const day = (value) => {
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return "";
    const date = new Date(time);
    return `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`;
  };
  const shelves = { "Prečítané": "read", "Čítam": "currently-reading", "Pozastavené": "paused", "Nedočítané": "did-not-finish", "Chcem čítať": "to-read", "Čaká na vydanie": "to-read", "V očakávaní": "to-read" };
  const bindings = { "Pevná väzba": "Hardcover", "Mäkká väzba": "Paperback", "E-kniha": "ebook", "Audiokniha": "Audiobook", "Papierová": "Paperback" };
  const header = ["Title", "Author", "ISBN", "ISBN13", "My Rating", "Average Rating", "Binding", "Number of Pages", "Date Read", "Date Added",
    "Exclusive Shelf", "Bookshelves", "My Review", "Stav", "Aktuálna strana", "Minúty čítania", "Počet čítaní", "Vlastníctvo", "Odkaz", "Štítky"];
  const rows = books.map((book) => {
    const isbn = normalizeIsbn(book.isbn);
    const sessions = Array.isArray(book.sessions) ? book.sessions : [];
    const lastSession = sessions.reduce((latest, session) => {
      const time = Date.parse(session.date);
      return Number.isFinite(time) && time > latest ? time : latest;
    }, 0);
    const completed = book.status === "Prečítané" ? book.completedAt || (lastSession ? new Date(lastSession).toISOString() : "") : "";
    return [
      book.title, book.author, isbn.length === 10 ? isbn : "", isbn.length === 13 ? isbn : "",
      Number(book.rating) > 0 ? Math.round(Number(book.rating)) : "",
      book.martinusRating && book.martinusRating.value ? book.martinusRating.value : "",
      bindings[book.format] || "", book.totalPages || "", day(completed), day(book.createdAt),
      shelves[book.status] || "to-read", (Array.isArray(book.genres) ? book.genres : []).join(", "), book.notes || "",
      book.status, book.currentPage || "", sessions.reduce((total, session) => total + (Number(session.minutes) || 0), 0) || "",
      sessions.length || "", book.ownership, book.martinusUrl || "", userTags(book).join(", ")
    ].map(cell).join(",");
  });
  return `\ufeff${[header.map(cell).join(","), ...rows].join("\r\n")}\r\n`;
}

async function exportLibrary(req, res, next) {
  try {
    const data = await readLibrary(req.user.email);
    if (req.query.format === "zip" || req.query.format === "bookmory") {
      const archive = await exportBookmory(data.books);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.zip"');
      return res.send(archive);
    }
    if (req.query.format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.csv"');
      return res.send(exportCsv(data.books));
    }
    if (req.query.format && req.query.format !== "json") {
      return res.status(400).json({ error: "Vyber formát JSON, CSV alebo ZIP." });
    }
    res.setHeader("Content-Disposition", 'attachment; filename="tycitaj-export.json"');
    res.json({ ...data, exportedAt: new Date().toISOString() });
  } catch (error) {
    next(error);
  }
}

function decodeBookmoryUpload(value) {
  if (typeof value !== "string" || !value || value.length > 11_184_812 ||
      value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new BookmoryFormatError("Bookmory súbor sa nepodarilo načítať.");
  }
  const bytes = Buffer.from(value, "base64");
  if (!bytes.length || bytes.length > 8 * 1024 * 1024 || bytes.toString("base64") !== value) {
    throw new BookmoryFormatError("Bookmory súbor je neplatný alebo väčší ako 8 MB.");
  }
  return bytes;
}

async function previewImport(req, res, next) {
  try {
    if (!req.body || req.body.format !== "bookmory") {
      return res.status(400).json({ error: "Náhľad podporuje iba súbor Bookmory." });
    }
    const books = await importBookmory(decodeBookmoryUpload(req.body.file));
    res.json({ imported: books.length });
  } catch (error) {
    if (error instanceof BookmoryFormatError) return res.status(400).json({ error: error.message });
    next(error);
  }
}

async function importLibrary(req, res, next) {
  try {
    const importedBooks = req.body && req.body.format === "bookmory"
      ? await importBookmory(decodeBookmoryUpload(req.body.file))
      : null;
    const books = importedBooks || (Array.isArray(req.body) ? req.body : req.body && req.body.books);
    if (!Array.isArray(books)) return res.status(400).json({ error: "Import musí obsahovať zoznam kníh." });
    const { books: normalized, duplicates } = resolveImportDuplicates(books.map((book) => normalizeBook(book, book)));
    // Záloha TyCitaj nesie aj vlastné poličky; iný formát ich nemá, vtedy ostanú doterajšie.
    const importedShelves = !importedBooks && req.body && Array.isArray(req.body.shelves) ? normalizeShelves(req.body.shelves) : null;
    await serializedWrite(async () => {
      const shelves = importedShelves || normalizeShelves((await readLibrary(req.user.email)).shelves);
      await writeLibrary({ version: 1, books: normalized, shelves }, req.user.email);
    });
    res.json({ imported: normalized.length, duplicates });
  } catch (error) {
    if (error instanceof BookmoryFormatError) return res.status(400).json({ error: error.message });
    if (error.message.includes("povinný") || error.message.includes("príliš dlhý") || error.message.includes("objekt")) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
}

module.exports = { exportFile, exportLibrary, importFile, importLibrary, previewImport };
