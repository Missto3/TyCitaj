// Google Books and Open Library: lookup by volume, ISBN or title.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const { safeRemoteImage } = require("../bookmory");
const { authorsMatch, decodeHtmlText, isbn13, titlesMatch } = require("./text");
const { normalizeCatalogRatings } = require("./book-model");
const { fetchCatalogJson } = require("./outbound");

// Odkaz z Google Books (books.google.*, google.com/books/edition, play.google.com/store/books) → ID zväzku.
function googleBooksVolumeId(value) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const isBooks = /^books\.google\.[a-z.]+$/.test(host) ||
    (/^google\.[a-z.]+$/.test(host) && url.pathname.startsWith("/books")) ||
    (host === "play.google.com" && url.pathname.startsWith("/store/books")) ||
    (host === "googleapis.com" && url.pathname.startsWith("/books/v1/volumes/"));
  if (!isBooks) return "";
  const id = url.searchParams.get("id") ||
    (url.pathname.match(/\/books\/edition\/[^/]*\/([\w-]+)/) || [])[1] ||
    (url.pathname.match(/\/books\/v1\/volumes\/([\w-]+)/) || [])[1] || "";
  return /^[\w-]{8,24}$/.test(id) ? id : "";
}

// Údaje o knihe z verejného Google Books API (JSON v UTF-8, takže diakritika ostane správna).
async function lookupGoogleBooksVolume(id) {
  const data = await fetchCatalogJson(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(id)}`);
  const info = (data && data.volumeInfo) || {};
  if (!info.title) return null;
  const identifiers = Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers : [];
  const identifier = identifiers.find((entry) => entry.type === "ISBN_13") || identifiers.find((entry) => entry.type === "ISBN_10");
  const images = info.imageLinks || {};
  const image = images.large || images.medium || images.small || images.thumbnail || images.smallThumbnail || "";
  const pages = Number(info.pageCount) > 0 ? Number(info.pageCount) : Number(info.printedPageCount) || 0;
  return {
    title: decodeHtmlText(info.subtitle ? `${info.title}: ${info.subtitle}` : info.title).slice(0, 300),
    author: decodeHtmlText((Array.isArray(info.authors) ? info.authors : []).join(", ")).slice(0, 300),
    isbn: identifier ? String(identifier.identifier).replace(/[^0-9Xx]/g, "") : "",
    totalPages: Math.max(0, Math.round(pages)),
    format: data.saleInfo && data.saleInfo.isEbook && !pages ? "E-kniha" : "",
    description: decodeHtmlText(String(info.description || "").replace(/<[^>]*>/g, " ")).slice(0, 1500),
    cover: image ? safeRemoteImage(String(image).replace(/^http:/, "https:").replace("&edge=curl", "")) || "" : "",
    rating: null,
    publisher: decodeHtmlText(info.publisher || "").slice(0, 200),
    genres: [...new Set((Array.isArray(info.categories) ? info.categories : []).flatMap((category) => String(category).split("/"))
      .map((genre) => decodeHtmlText(genre)).filter(Boolean))].slice(0, 3),
    martinusUrl: String(info.canonicalVolumeLink || info.infoLink || `https://books.google.com/books?id=${id}`).replace(/^http:/, "https:")
  };
}

// Čo zdroj nemal (strany, žánre, anotácia, obálka), sa doplní z Google Books a Open Library podľa ISBN alebo názvu.
async function completeFromCatalogs(book) {
  if (!book || (Number(book.totalPages) > 0 && book.genres && book.genres.length && book.description && (book.cover || book.coverUrl))) return book;
  const found = await findCatalogBook(book);
  if (!found) return book;
  if (!(Number(book.totalPages) > 0) && found.totalPages) book.totalPages = found.totalPages;
  if (!(Array.isArray(book.genres) && book.genres.length) && found.genres.length) book.genres = found.genres;
  if (!book.description && found.description) book.description = found.description.slice(0, 1500);
  if (!book.cover && !book.coverUrl && found.cover) book.cover = found.cover;
  return book;
}

// Google Books a Open Library: obálka, počet strán, anotácia a žánre pre knihy, ktoré Martinus nemá.
async function findCatalogBook(book) {
  const isbn = isbn13(book.isbn);
  const found = { cover: "", totalPages: 0, description: "", genres: [], ratings: {} };
  const googleQuery = isbn ? `isbn:${isbn}` : `intitle:"${book.title}"${book.author ? ` inauthor:"${book.author}"` : ""}`;
  try {
    const data = await fetchCatalogJson(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(googleQuery)}&maxResults=5`);
    const item = (Array.isArray(data.items) ? data.items : []).map((entry) => entry.volumeInfo || {}).find((info) =>
      isbn ? (info.industryIdentifiers || []).some((id) => isbn13(id.identifier) === isbn)
        : titlesMatch(info.title, book.title) && authorsMatch(book.author, (info.authors || []).join(" ")));
    if (item) {
      const image = item.imageLinks && (item.imageLinks.thumbnail || item.imageLinks.smallThumbnail);
      if (image) found.cover = safeRemoteImage(String(image).replace(/^http:/, "https:").replace("&edge=curl", ""));
      found.totalPages = Number(item.pageCount) > 0 ? Math.round(Number(item.pageCount)) : 0;
      found.description = typeof item.description === "string" ? item.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "";
      found.genres = (Array.isArray(item.categories) ? item.categories : []).flatMap((category) => String(category).split("/"))
        .map((genre) => genre.trim()).filter(Boolean).slice(0, 3);
      found.ratings.google = { value: item.averageRating, count: item.ratingsCount, url: String(item.infoLink || item.canonicalVolumeLink || "").replace(/^http:/, "https:") };
    }
  } catch (error) {
    console.warn("Google Books neodpovedá:", error.message);
  }
  {
    try {
      const params = new URLSearchParams({ fields: "key,title,author_name,cover_i,number_of_pages_median,ratings_average,ratings_count,subject", limit: "5" });
      if (isbn) params.set("isbn", isbn);
      else {
        params.set("title", book.title);
        if (book.author) params.set("author", book.author);
      }
      const data = await fetchCatalogJson(`https://openlibrary.org/search.json?${params}`);
      const item = (Array.isArray(data.docs) ? data.docs : []).find((doc) =>
        isbn || (titlesMatch(doc.title, book.title) && authorsMatch(book.author, (doc.author_name || []).join(" "))));
      if (item) {
        // Obálka z Open Library je väčšia než náhľad z Google Books.
        if (item.cover_i) found.cover = `https://covers.openlibrary.org/b/id/${Number(item.cover_i)}-L.jpg`;
        if (!found.totalPages && Number(item.number_of_pages_median) > 0) found.totalPages = Math.round(Number(item.number_of_pages_median));
        // Žánre z Open Library len vtedy, keď ich Google Books nemá; témy bývajú dlhé, berú sa krátke.
        if (!found.genres.length && Array.isArray(item.subject)) {
          found.genres = item.subject.map((subject) => String(subject).trim())
            .filter((subject) => subject && subject.length <= 30 && !/[,:=]/.test(subject)).slice(0, 3);
        }
        found.ratings.openlibrary = { value: item.ratings_average, count: item.ratings_count, url: /^\/works\/\w+$/.test(String(item.key)) ? `https://openlibrary.org${item.key}` : "" };
      }
    } catch (error) {
      console.warn("Open Library neodpovedá:", error.message);
    }
  }
  found.ratings = normalizeCatalogRatings(found.ratings);
  return found.cover || found.totalPages || found.description || found.genres.length || Object.keys(found.ratings).length ? found : null;
}

module.exports = { completeFromCatalogs, findCatalogBook, googleBooksVolumeId, lookupGoogleBooksVolume };
