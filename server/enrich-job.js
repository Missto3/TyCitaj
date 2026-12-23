// Background job that fills in missing book data and ratings (/api/martinus-sync).
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const { canUseBrandSources } = require("./config");
const { isbn13 } = require("./text");
const { serializedWrite } = require("./storage");
const { booksFromRequest, normalizeBook } = require("./book-model");
const { readLibrary, writeLibrary } = require("./library");
const {
  extractMartinusBook, fetchMartinusPage, findMartinusBookByIsbn, findMartinusBookByTitle, findSiteRating,
  parseMartinusUrl
} = require("./scrapers");
const { findCatalogBook } = require("./open-catalogs");
const { findSeries } = require("./series");

// Dopĺňanie údajov o knihách beží na serveri, takže pokračuje aj pri zamknutom telefóne.
// Zdroje v poradí: Martinus (odkaz, ISBN, názov), potom Google Books a Open Library.
const martinusJobs = new Map();
const dataCheckVersion = 3;

function bookMissingData(book) {
  return !book.cover || !(Array.isArray(book.genres) && book.genres.length) || !book.description ||
    !(Number(book.totalPages) > 0) || !book.martinusUrl || book.martinusRating === undefined || book.ratings === undefined;
}

// Stránky s hodnoteniami, z ktorých vieme načítať číslo a odkaz (majú údaje o knihe priamo v stránke).
const ratingSites = new Set(["goodreads", "databazeknih"]);

function bookNeedsSiteRating(book, site) {
  if (!ratingSites.has(site) || !book.title) return false;
  if (book.ratings && book.ratings[site]) return false;
  if (Array.isArray(book.ratingsChecked) && book.ratingsChecked.includes(site)) return false;
  return site !== "goodreads" || Boolean(isbn13(book.isbn));
}

function bookNeedsBaseData(book) {
  return book.dataChecked !== dataCheckVersion && Boolean(book.title) && bookMissingData(book);
}

function martinusJobCandidate(book, site) {
  return bookNeedsBaseData(book) || bookNeedsSiteRating(book, site);
}

function martinusJobStatus(job) {
  if (!job) return { running: false, total: 0, done: 0, matched: 0, missing: 0, missingBooks: [], current: "", message: "", finishedAt: "" };
  const { running, total, done, matched, missing, missingBooks, current, message, finishedAt } = job;
  return { running, total, done, matched, missing, missingBooks: missingBooks || [], current, message, finishedAt };
}

// Zmena knihy z dopĺňania: pri knihách z appky sa len zapíše do zoznamu zmien, ktoré si appka stiahne.
async function applyMartinusJobUpdate(email, job, bookId, build) {
  if (job.books) {
    const current = job.books.get(bookId);
    if (!current) return;
    const update = build(current);
    const next = normalizeBook(update, current);
    job.books.set(bookId, next);
    job.updates.push({ id: bookId, update: Object.fromEntries(Object.keys(update).map((key) => [key, next[key]])) });
    return;
  }
  await serializedWrite(async () => {
    const data = await readLibrary(email);
    const index = data.books.findIndex((item) => item.id === bookId);
    if (index < 0) return;
    data.books[index] = normalizeBook(build(data.books[index]), data.books[index]);
    await writeLibrary(data, email);
  });
}

async function runMartinusJob(email, job) {
  let failures = 0;
  const brand = canUseBrandSources(email);
  try {
    // Knihy poslala appka (knižnica na Drive) alebo, pri starej appke, knižnica na serveri.
    const source = job.books ? [...job.books.values()] : (await readLibrary(email)).books;
    const queue = source.filter((book) => martinusJobCandidate(book, job.site)).map((book) => book.id);
    job.total = queue.length;
    for (const bookId of queue) {
      if (job.stopRequested) { job.message = "Zastavené."; break; }
      const book = job.books ? job.books.get(bookId) : (await readLibrary(email)).books.find((item) => item.id === bookId);
      job.done += 1;
      if (!book) continue;
      job.current = book.title;
      try {
        const needsBase = bookNeedsBaseData(book);
        const needsSite = bookNeedsSiteRating(book, job.site);
        let martinus = null;
        let catalog = null;
        if (needsBase) {
          let linked = null;
          try { linked = brand && book.martinusUrl ? parseMartinusUrl(book.martinusUrl) : null; } catch { linked = null; }
          if (linked) {
            const page = await fetchMartinusPage(linked);
            martinus = extractMartinusBook(page.html, page.url);
          } else if (brand && isbn13(book.isbn)) {
            martinus = await findMartinusBookByIsbn(isbn13(book.isbn));
          }
          if (brand && !martinus && !linked) martinus = await findMartinusBookByTitle(book);
          const merged = { ...book, ...(martinus ? {
            cover: book.cover || martinus.cover || "",
            description: book.description || martinus.description || "",
            totalPages: Number(book.totalPages) > 0 ? book.totalPages : martinus.totalPages || 0,
            genres: Array.isArray(book.genres) && book.genres.length ? book.genres : martinus.genres || []
          } : {}) };
          const stillMissing = !merged.cover || !merged.description || !(Number(merged.totalPages) > 0) || !(merged.genres || []).length;
          catalog = stillMissing || book.ratings === undefined ? await findCatalogBook(book) : null;
        }
        // undefined = not looked for or the sources did not reply, null = the book is in no series.
        let series;
        if (needsBase && !book.seriesChecked) {
          try {
            series = await findSeries(book, email);
          } catch { /* the app asks again when the book is opened */ }
        }
        let siteRating = null;
        if (needsSite) {
          try {
            siteRating = await findSiteRating(job.site, book);
          } catch (error) {
            console.warn(`Hodnotenie zo stránky ${job.site} sa nepodarilo načítať:`, error.message);
          }
        }
        await applyMartinusJobUpdate(email, job, bookId, (current) => {
          const update = {};
          const ratings = { ...(current.ratings || {}) };
          if (needsBase) {
            const hasGenres = Array.isArray(current.genres) && current.genres.length;
            const sources = [martinus, catalog].filter(Boolean);
            const pick = (field) => sources.map((source) => source[field]).find((value) => Array.isArray(value) ? value.length : value);
            Object.assign(update, {
              dataChecked: dataCheckVersion,
              cover: current.cover || pick("cover") || "",
              description: current.description || pick("description") || "",
              totalPages: Number(current.totalPages) > 0 ? current.totalPages : pick("totalPages") || 0,
              genres: hasGenres ? current.genres : pick("genres") || []
            });
            if (series !== undefined) Object.assign(update, { seriesChecked: true }, series ? { series: series.name, seriesNumber: series.number, seriesVolumes: series.volumes } : {});
            if (catalog) Object.assign(ratings, catalog.ratings);
            if (martinus) {
              Object.assign(update, {
                martinusUrl: current.martinusUrl || martinus.martinusUrl,
                martinusRating: martinus.rating || null,
                format: martinus.format || current.format,
                martinusFormatChecked: true,
                isbn: current.isbn || martinus.isbn || ""
              });
            } else if (brand) {
              update.martinusMissing = true;
            }
          }
          if (needsSite) {
            if (siteRating) ratings[job.site] = siteRating;
            update.ratingsChecked = [...new Set([...(Array.isArray(current.ratingsChecked) ? current.ratingsChecked : []), job.site])];
          }
          update.ratings = ratings;
          return update;
        });
        if (martinus || catalog || siteRating || series) {
          job.matched += 1;
        } else {
          job.missing += 1;
          // Zoznam nenájdených titulov, aby bolo jasné, ktoré knihy treba doplniť ručne.
          if (job.missingBooks.length < 500) job.missingBooks.push({ id: book.id, title: book.title, author: book.author || "" });
        }
        failures = 0;
      } catch (error) {
        failures += 1;
        console.warn("Údaje o knihe sa nepodarilo doplniť:", error.message);
        if (failures >= 3) { job.message = "Zdroje neodpovedajú, načítanie sa prerušilo. Skús to neskôr."; break; }
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (!job.message) job.message = "Hotovo.";
  } catch (error) {
    console.error("Načítanie údajov o knihách zlyhalo:", error);
    job.message = "Načítanie údajov zlyhalo. Skús to neskôr.";
  } finally {
    job.running = false;
    job.current = "";
    job.finishedAt = new Date().toISOString();
  }
}

function sendEnrichStatus(req, res) {
  const job = martinusJobs.get(req.user.email);
  const since = Math.max(0, Number.parseInt(req.query.since, 10) || 0);
  res.json({ ...martinusJobStatus(job), updates: job && job.updates ? job.updates.slice(since) : [], updateCount: job && job.updates ? job.updates.length : 0 });
}

function startEnrichJob(req, res) {
  const existing = martinusJobs.get(req.user.email);
  if (req.body && req.body.action === "stop") {
    if (existing && existing.running) existing.stopRequested = true;
    return res.json(martinusJobStatus(existing));
  }
  if (existing && existing.running) return res.json(martinusJobStatus(existing));
  const requestedSite = typeof (req.body && req.body.site) === "string" ? req.body.site.slice(0, 30) : "";
  // Goodreads a Databáze knih sa čítajú zo stránok, preto len pre účty so značkovými zdrojmi.
  const site = ratingSites.has(requestedSite) && !canUseBrandSources(req.user.email) ? "" : requestedSite;
  const job = { running: true, stopRequested: false, site, total: 0, done: 0, matched: 0, missing: 0, missingBooks: [], current: "", message: "", finishedAt: "" };
  if (req.body && Array.isArray(req.body.books)) {
    job.books = new Map(booksFromRequest(req.body.books).map((book) => [book.id, book]));
    job.updates = [];
  }
  martinusJobs.set(req.user.email, job);
  runMartinusJob(req.user.email, job);
  res.status(202).json(martinusJobStatus(job));
}

module.exports = { sendEnrichStatus, startEnrichJob };
