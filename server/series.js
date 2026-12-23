// Series of a book: its name, the number of the volume and the list of all volumes (/api/lookup/series).
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const { decodeHtmlText, isbn13, normalizeDuplicateText, titlesMatch, authorsMatch } = require("./text");
const { cachedIsbnLookup, fetchCatalogJson, fetchPublicResource, rememberIsbnLookup, scrapeAllowed, scrapeSlot } = require("./outbound");
const { findDatabazeKnihBook } = require("./scrapers");

const maxVolumes = 60;

const volumeNumber = (value) => {
  const number = Number(String(value || "").replace(",", "."));
  return Number.isFinite(number) && number > 0 && number <= 999 ? number : 0;
};

const cleanTitle = (value) => decodeHtmlText(value).slice(0, 300);

// Titles from catalogues often carry the series: "Dokonalé stopy (Dokonalý detektív Callanach, #1)".
function seriesFromTitle(title) {
  const match = String(title || "").match(/\(([^()]{2,120}?),?\s*(?:#|č\.\s*|diel\s+|book\s+)(\d{1,3}(?:[.,]\d)?)\)\s*$/i);
  return match ? { name: match[1].trim(), number: volumeNumber(match[2]) } : null;
}

// Every title once; special editions of the same volume are left out. A volume published in two parts keeps both, but
// Open Library mixes titles in several languages, so there a number counts once too.
function tidyVolumes(volumes, onePerNumber = false) {
  const seen = new Set();
  const result = [];
  for (const volume of volumes) {
    const title = volume.title.replace(/\s*\((?:[^()]*(?:vydan|vydán|edition|edice|edícia)[^()]*)\)\s*$/i, "").trim();
    const keys = [onePerNumber && volume.number ? `#${volume.number}` : "", normalizeDuplicateText(title)].filter(Boolean);
    if (!title || keys.some((key) => seen.has(key))) continue;
    keys.forEach((key) => seen.add(key));
    result.push({ number: volume.number, title, ...(volume.year ? { year: volume.year } : {}) });
  }
  return result.sort((left, right) => (left.number || 1e6) - (right.number || 1e6)).slice(0, maxVolumes);
}

// The page of a series on Databáze knih.
function extractSeriesVolumes(html) {
  return tidyVolumes(String(html).split('itemprop="hasPart"').slice(1).map((block) => ({
    title: cleanTitle((block.match(/<meta itemprop="name" content="([^"]*)"/) || [])[1]),
    number: volumeNumber((block.match(/>\s*(\d+(?:[.,]\d+)?)\.\s*v s[ée]rii/) || [])[1]),
    year: Number((block.match(/class="[^"]*pozn[^"]*"[^>]*>\s*(\d{4})/) || [])[1]) || 0
  })));
}

async function seriesFromDatabazeKnih(book) {
  const found = await findDatabazeKnihBook(book);
  if (!found || !found.seriesUrl) return null;
  await scrapeSlot();
  const page = await fetchPublicResource(found.seriesUrl, "text/html", 4 * 1024 * 1024);
  return { name: found.series, number: found.seriesNumber, volumes: extractSeriesVolumes(page.bytes.toString("utf8")) };
}

async function seriesFromOpenLibrary(book) {
  const isbn = isbn13(book.isbn);
  const fields = "title,author_name,series_key,series_name,series_position,first_publish_year";
  const search = async (query) => {
    const data = await fetchCatalogJson(`https://openlibrary.org/search.json?${new URLSearchParams({ ...query, fields, limit: "40" })}`);
    return Array.isArray(data.docs) ? data.docs : [];
  };
  const first = (value) => Array.isArray(value) ? value[0] : value;
  const matches = (doc) => first(doc.series_key) && titlesMatch(doc.title, book.title) && authorsMatch(book.author, (doc.author_name || []).join(" "));
  let hit = isbn ? (await search({ isbn })).find((doc) => first(doc.series_key)) : null;
  if (!hit && book.title && book.author) hit = (await search({ title: book.title, author: book.author })).find(matches);
  if (!hit || !first(hit.series_name)) return null;
  const key = String(first(hit.series_key));
  if (!/^OL\d+L$/.test(key)) return null;
  const members = await search({ q: `series_key:${key}` });
  const position = (doc) => volumeNumber((Array.isArray(doc.series_position) ? doc.series_position : [doc.series_position])[Math.max(0, [].concat(doc.series_key || []).indexOf(key))]);
  return {
    name: cleanTitle(first(hit.series_name)).slice(0, 120),
    number: position(hit),
    volumes: tidyVolumes(members.map((doc) => ({ title: cleanTitle(doc.title), number: position(doc), year: Number(doc.first_publish_year) || 0 })), true)
  };
}

// { name, number, volumes } or null. Only a sure answer is remembered: a source that did not reply is asked again.
async function findSeries(book, email) {
  const key = isbn13(book.isbn) || normalizeDuplicateText(`${book.title} ${book.author}`);
  const cached = cachedIsbnLookup("series", key);
  if (cached !== undefined) return cached;
  let found = null;
  let failed = 0;
  const sources = [...(scrapeAllowed(email) ? [seriesFromDatabazeKnih] : []), seriesFromOpenLibrary];
  for (const source of sources) {
    try {
      found = await source(book);
    } catch (error) {
      failed += 1;
      console.warn("Séria sa nedala zistiť:", error.message);
    }
    if (found) break;
  }
  const written = seriesFromTitle(book.title);
  if (!found && written) found = { ...written, volumes: [] };
  if (found && !found.number && written) found.number = written.number;
  if (!found && failed === sources.length) throw new Error("Zdroje neodpovedajú.");
  if (!failed) rememberIsbnLookup("series", key, found);
  return found;
}

async function lookupSeries(req, res) {
  const body = req.body || {};
  const book = {
    title: String(body.title || "").replace(/\s+/g, " ").trim().slice(0, 300),
    author: String(body.author || "").replace(/\s+/g, " ").trim().slice(0, 300),
    isbn: String(body.isbn || "").slice(0, 40)
  };
  if (!book.title) return res.status(400).json({ error: "Chýba názov knihy." });
  try {
    res.json(await findSeries(book, req.user.email) || {});
  } catch {
    res.status(502).json({ error: "Sériu sa teraz nepodarilo zistiť." });
  }
}

module.exports = { extractSeriesVolumes, findSeries, lookupSeries, seriesFromTitle };
