// Routes of /api/lookup: by link, ISBN or title; what a regular account may see of the result.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const { brandCoverPattern, canUseBrandSources } = require("./config");
const { decodeHtmlBytes, isbn13 } = require("./text");
const { cachedIsbnLookup, fetchCatalogJson, fetchPublicResource, rememberIsbnLookup, scrapeAllowed } = require("./outbound");
const { localCover } = require("./covers");
const { rememberCatalogBooks, rememberGoogleBooksItem } = require("./shared-catalog");
const {
  extractGenericBook, extractMartinusBook, extractMartinusSearchResults, fetchMartinusPage,
  findDatabazeKnihBook, findMartinusBookByIsbn, parseMartinusUrl
} = require("./scrapers");
const { completeFromCatalogs, findCatalogBook, googleBooksVolumeId, lookupGoogleBooksVolume } = require("./open-catalogs");

// Čo dostane appka: obálka z nášho servera, kniha sa zapíše do katalógu TyCitaj
// a bežnému účtu sa neposiela nič, z čoho je vidno zdroj.
async function publicLookupBook(req, book) {
  const brand = canUseBrandSources(req.user.email);
  const result = { ...book };
  if (brandCoverPattern.test(String(result.cover || ""))) {
    const local = await localCover(result.isbn, result.cover);
    result.cover = local || (brand ? result.cover : "");
  }
  rememberCatalogBooks([result]);
  delete result.seriesUrl;
  if (!brand) for (const key of ["martinusUrl", "rating", "martinusRating", "databazeknihUrl", "ratings"]) delete result[key];
  return result;
}

// Hľadanie na cudzích stránkach smie každý účet, bežný účet len do denného limitu.
const scrapeRoutes = new Set(["/api/lookup/martinus", "/api/lookup/martinus-search", "/api/lookup/martinus-isbn", "/api/lookup/databazeknih-isbn"]);
function limitScraping(req, res, next) {
  if (scrapeRoutes.has(req.originalUrl.split("?")[0]) && !scrapeAllowed(req.user.email)) {
    return res.status(429).json({ error: "Dnes si už vyhľadal veľa kníh. Skús to zajtra alebo doplň údaje manuálne." });
  }
  next();
}

async function lookupMartinusLink(req, res) {
  let url;
  try {
    url = parseMartinusUrl(req.body && req.body.url);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  try {
    const page = await fetchMartinusPage(url);
    const book = extractMartinusBook(page.html, page.url);
    if (!book) return res.status(422).json({ error: "Na stránke sa nenašli údaje o knihe. Skontroluj odkaz alebo údaje doplň ručne." });
    res.json(await publicLookupBook(req, book));
  } catch (error) {
    console.error("Nepodarilo sa načítať knihu z Martinusu:", error);
    res.status(502).json({ error: "Stránku Martinusu sa nepodarilo načítať. Skús to znova alebo údaje doplň ručne." });
  }
}

async function lookupBookLink(value) {
  const volumeId = googleBooksVolumeId(value);
  if (volumeId) {
    try {
      const volume = await lookupGoogleBooksVolume(volumeId);
      if (volume) return completeFromCatalogs(volume);
    } catch (error) {
      // Google Books API bez kľúča občas obmedzí požiadavky (HTTP 429); vtedy sa načíta samotná stránka knihy.
      console.warn("Google Books API neodpovedá, načítavam stránku:", error.message);
    }
  }
  let martinusUrl = null;
  try {
    martinusUrl = parseMartinusUrl(value);
  } catch {
    martinusUrl = null;
  }
  if (martinusUrl) {
    const page = await fetchMartinusPage(martinusUrl);
    return extractMartinusBook(page.html, page.url);
  }
  const page = await fetchPublicResource(value, "text/html", 3 * 1024 * 1024);
  if (!page.type.includes("html")) throw new Error("Odkaz nevedie na stránku knihy.");
  const html = decodeHtmlBytes(page.bytes, page.charset);
  const book = await completeFromCatalogs(extractGenericBook(html));
  if (!book) return null;
  book.martinusUrl = page.url.toString();
  book.cover = book.cover || "";
  if (book.coverUrl) {
    try {
      const image = await fetchPublicResource(new URL(book.coverUrl, page.url).toString(), "image/*", 1500 * 1024);
      if (/^image\/(jpeg|png|webp|gif)$/.test(image.type)) book.cover = `data:${image.type};base64,${image.bytes.toString("base64")}`;
    } catch (error) {
      console.warn("Obálku z odkazu sa nepodarilo načítať:", error.message);
    }
  }
  delete book.coverUrl;
  return book;
}

// Vyhľadávanie v Google Books ide cez server, aby sa použil kľúč TyCitaj. Rovnaký dopyt sa 6 hodín neopakuje.
const googleBooksSearchCache = new Map();
async function searchGoogleBooks(req, res) {
  const query = String(req.query.q || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (query.length < 2) return res.status(400).json({ error: "Zadaj názov, autora alebo ISBN." });
  const cached = googleBooksSearchCache.get(query);
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) return res.json(cached.data);
  try {
    const data = await fetchCatalogJson(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=5`);
    if (googleBooksSearchCache.size > 500) googleBooksSearchCache.clear();
    googleBooksSearchCache.set(query, { at: Date.now(), data });
    rememberGoogleBooksItem(query, data);
    res.json(data);
  } catch (error) {
    const status = Number((String(error.message).match(/HTTP (\d{3})/) || [])[1]);
    res.status(status === 429 ? 429 : 502).json({ error: status === 429 ? "Google Books momentálne obmedzuje vyhľadávanie." : "Google Books neodpovedá." });
  }
}

async function completeBookData(req, res) {
  const body = req.body || {};
  const book = {
    title: String(body.title || "").replace(/\s+/g, " ").trim().slice(0, 300),
    author: String(body.author || "").replace(/\s+/g, " ").trim().slice(0, 300),
    isbn: String(body.isbn || "").slice(0, 40)
  };
  if (!book.title && !isbn13(book.isbn)) return res.status(400).json({ error: "Chýba názov alebo ISBN knihy." });
  const found = await findCatalogBook(book);
  const result = found ? { totalPages: found.totalPages, genres: found.genres, description: found.description, cover: found.cover } : {};
  // Slovenské a české knihy často nemajú obálku vo voľných katalógoch; doplní sa z Databáze knih (do denného limitu).
  if (!result.cover && scrapeAllowed(req.user.email)) {
    try {
      const extra = await findDatabazeKnihBook(book);
      if (extra) {
        result.cover = await localCover(isbn13(book.isbn) || extra.isbn, extra.cover) || (canUseBrandSources(req.user.email) ? extra.cover : "");
        if (!result.description) result.description = extra.description;
        if (!(result.genres && result.genres.length)) result.genres = extra.genres;
      }
    } catch (error) {
      console.warn("Databáze knih neodpovedá:", error.message);
    }
  }
  res.json(result);
}

async function lookupDatabazeKnihIsbn(req, res) {
  const isbn = isbn13(req.body && req.body.isbn);
  if (!isbn) return res.status(400).json({ error: "Zadaj platné ISBN‑10 alebo ISBN‑13." });
  try {
    let book = cachedIsbnLookup("databazeknih", isbn);
    if (book === undefined) {
      book = await findDatabazeKnihBook({ isbn });
      rememberIsbnLookup("databazeknih", isbn, book);
    }
    if (!book) return res.status(404).json({ error: "Kniha s týmto ISBN sa na Databáze knih nenašla." });
    res.json(await publicLookupBook(req, book));
  } catch (error) {
    console.error("Nepodarilo sa vyhľadať knihu na Databáze knih:", error);
    res.status(502).json({ error: "Databáze knih sa nepodarilo prehľadať." });
  }
}

async function lookupLink(req, res) {
  const value = req.body && req.body.url;
  if (typeof value !== "string" || !value.trim()) return res.status(400).json({ error: "Vlož odkaz na stránku knihy." });
  // Výsledok hľadania (kníhkupectvo) smie otvoriť každý účet; ľubovoľnú inú stránku len účty so značkovými zdrojmi.
  let fromShop = false;
  try {
    fromShop = Boolean(parseMartinusUrl(value.trim()));
  } catch {
    fromShop = false;
  }
  if (!canUseBrandSources(req.user.email) && !googleBooksVolumeId(value) && !fromShop) {
    return res.status(403).json({ error: "Načítať sa dá odkaz z Google Books. Iné stránky nie sú pre tvoj účet dostupné." });
  }
  if (fromShop && !scrapeAllowed(req.user.email)) {
    return res.status(429).json({ error: "Dnes si už vyhľadal veľa kníh. Skús to zajtra alebo doplň údaje manuálne." });
  }
  try {
    const book = await lookupBookLink(value.trim());
    if (!book) return res.status(422).json({ error: "Na stránke sa nenašli údaje o knihe. Skús iný odkaz alebo údaje doplň manuálne." });
    res.json(fromShop ? await publicLookupBook(req, book) : book);
  } catch (error) {
    console.error("Nepodarilo sa načítať knihu z odkazu:", error);
    const known = /^(Vlož|Načítať|Stránk|Odkaz)/.test(error.message);
    res.status(known ? 400 : 502).json({ error: known ? error.message : "Stránku sa nepodarilo načítať. Skús to znova alebo údaje doplň manuálne." });
  }
}

async function searchMartinus(req, res) {
  const query = String((req.body && req.body.q) || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (query.length < 2) return res.status(400).json({ error: "Zadaj aspoň dva znaky názvu alebo autora." });
  try {
    const searchUrl = new URL("https://www.martinus.sk/search");
    searchUrl.searchParams.set("q", query);
    const page = await fetchMartinusPage(searchUrl);
    res.json({ results: extractMartinusSearchResults(page.html) });
  } catch (error) {
    console.error("Nepodarilo sa prehľadať Martinus:", error);
    res.status(502).json({ error: "Martinus sa nepodarilo prehľadať. Skús to znova neskôr." });
  }
}

async function lookupMartinusIsbn(req, res) {
  const isbn = isbn13(req.body && req.body.isbn);
  if (!isbn) return res.status(400).json({ error: "Zadaj platné ISBN‑10 alebo ISBN‑13." });
  try {
    let book = cachedIsbnLookup("martinus", isbn);
    if (book === undefined) {
      book = await findMartinusBookByIsbn(isbn);
      rememberIsbnLookup("martinus", isbn, book);
    }
    if (!book) return res.status(404).json({ error: "Kniha s týmto ISBN sa na Martinuse nenašla." });
    res.json(await publicLookupBook(req, book));
  } catch (error) {
    console.error("Nepodarilo sa vyhľadať knihu na Martinuse podľa ISBN:", error);
    res.status(502).json({ error: "Martinus sa nepodarilo prehľadať. Skús to znova neskôr." });
  }
}

module.exports = {
  completeBookData, limitScraping, lookupDatabazeKnihIsbn, lookupLink, lookupMartinusIsbn,
  lookupMartinusLink, searchGoogleBooks, searchMartinus
};
