// TyCitaj's own catalogue of books by ISBN (catalog.json), filled from saved books and lookups.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { brandCoverPattern, canUseBrandSources, dataDir, dataFile } = require("./config");
const { isbn13 } = require("./text");
const { readLibraryFile } = require("./storage");
const { localCover } = require("./covers");

// Spoločný katalóg: appka posiela len bibliografické údaje kníh (ISBN, názov, autor, strany, obálka, žánre).
function addCatalogBooks(req, res) {
  const list = Array.isArray(req.body && req.body.books) ? req.body.books.slice(0, 3000) : [];
  rememberCatalogBooks(list.filter((book) => book && typeof book === "object" && !Array.isArray(book)));
  res.json({ ok: true });
}

// Spoločný katalóg kníh TyCitaj: bibliografické údaje podľa ISBN (názov, autor, strany, obálka, žánre).
// Napĺňa sa z kníh, ktoré používatelia uložia, a z odpovedí Google Books, aby sa tá istá kniha
// nemusela hľadať na webe znova. Neobsahuje nič osobné: stav čítania, poznámky, hodnotenia ani výpožičky.
const catalogFile = path.join(dataDir, "catalog.json");
let catalogBooks = new Map();
let catalogSaveTimer = null;

function catalogEntryFromBook(book) {
  const isbn = isbn13(book && book.isbn);
  const title = String((book && book.title) || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!isbn || !title) return null;
  const cover = typeof book.cover === "string" && /^https:\/\//.test(book.cover) && book.cover.length <= 1000 ? book.cover : "";
  const genres = (Array.isArray(book.genres) ? book.genres : String(book.genres || "").split(","))
    .map((genre) => String(genre).trim()).filter((genre) => genre && genre.length <= 40).slice(0, 5);
  return {
    isbn,
    title,
    author: String(book.author || "").replace(/\s+/g, " ").trim().slice(0, 300),
    totalPages: Number(book.totalPages) > 0 && Number(book.totalPages) < 20000 ? Math.round(Number(book.totalPages)) : 0,
    cover,
    genres
  };
}

function rememberCatalogBooks(list) {
  let changed = false;
  for (const book of Array.isArray(list) ? list : []) {
    const entry = catalogEntryFromBook(book);
    if (!entry) continue;
    const existing = catalogBooks.get(entry.isbn);
    if (!existing) {
      catalogBooks.set(entry.isbn, { ...entry, updatedAt: new Date().toISOString() });
      changed = true;
      continue;
    }
    // Doplní len to, čo v katalógu chýba; prvý záznam sa neprepisuje.
    const merged = { ...existing };
    for (const key of ["author", "totalPages", "cover"]) if (!merged[key] && entry[key]) merged[key] = entry[key];
    if (!merged.genres.length && entry.genres.length) merged.genres = entry.genres;
    if (JSON.stringify(merged) !== JSON.stringify(existing)) {
      merged.updatedAt = new Date().toISOString();
      catalogBooks.set(entry.isbn, merged);
      changed = true;
    }
  }
  if (changed) scheduleCatalogSave();
}

function scheduleCatalogSave() {
  clearTimeout(catalogSaveTimer);
  catalogSaveTimer = setTimeout(async () => {
    const temporaryFile = `${catalogFile}.${randomUUID()}.tmp`;
    try {
      await fs.mkdir(path.dirname(catalogFile), { recursive: true });
      const books = Object.fromEntries([...catalogBooks.entries()].sort(([left], [right]) => left.localeCompare(right)));
      await fs.writeFile(temporaryFile, `${JSON.stringify({ version: 1, books }, null, 2)}\n`, "utf8");
      await fs.rename(temporaryFile, catalogFile);
    } catch (error) {
      await fs.rm(temporaryFile, { force: true }).catch(() => {});
      console.error("Katalóg kníh sa nepodarilo uložiť:", error.message);
    }
  }, 2000);
}

// Pri štarte načíta katalóg a doplní ho knihami, ktoré už sú v knižniciach používateľov.
async function loadCatalog() {
  try {
    const data = JSON.parse(await fs.readFile(catalogFile, "utf8"));
    for (const [isbn, entry] of Object.entries((data && data.books) || {})) {
      if (isbn13(isbn) === isbn && entry && entry.title) catalogBooks.set(isbn, { ...entry, isbn, genres: Array.isArray(entry.genres) ? entry.genres : [] });
    }
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Katalóg kníh sa nepodarilo načítať:", error.message);
  }
  const before = catalogBooks.size;
  const files = [dataFile];
  try {
    for (const userId of await fs.readdir(path.join(dataDir, "users"))) files.push(path.join(dataDir, "users", userId, "library.json"));
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Priečinok používateľov sa nepodarilo prečítať:", error.message);
  }
  for (const file of files) {
    try {
      rememberCatalogBooks((await readLibraryFile(file)).books);
    } catch (error) {
      if (error.code !== "ENOENT") console.error(`Knižnicu ${path.basename(path.dirname(file))} sa nepodarilo pridať do katalógu:`, error.message);
    }
  }
  console.log(`Katalóg kníh: ${catalogBooks.size} ISBN (${catalogBooks.size - before} nových z knižníc).`);
}

function rememberGoogleBooksItem(query, data) {
  const isbn = isbn13(String(query).replace(/^isbn:/i, ""));
  if (!/^isbn:/i.test(query) || !isbn) return;
  const info = data && Array.isArray(data.items) && data.items[0] && data.items[0].volumeInfo;
  if (!info || !info.title) return;
  const identifiers = Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers.map((entry) => isbn13(entry.identifier)) : [];
  if (!identifiers.includes(isbn)) return;
  const image = info.imageLinks && (info.imageLinks.thumbnail || info.imageLinks.smallThumbnail);
  rememberCatalogBooks([{
    isbn,
    title: info.subtitle ? `${info.title}: ${info.subtitle}` : info.title,
    author: Array.isArray(info.authors) ? info.authors.join(", ") : "",
    totalPages: info.pageCount,
    cover: image ? String(image).replace(/^http:/, "https:").replace("&edge=curl", "") : "",
    genres: info.categories
  }]);
}

async function sendCatalogBook(req, res) {
  const isbn = isbn13(req.params.isbn);
  if (!isbn) return res.status(400).json({ error: "Neplatné ISBN." });
  const entry = catalogBooks.get(isbn);
  if (!entry) return res.status(404).json({ error: "Kniha v katalógu TyCitaj nie je." });
  // Obálka z cudzieho zdroja sa pri prvom dopyte stiahne k nám a katalóg si zapamätá našu kópiu.
  let cover = entry.cover;
  if (brandCoverPattern.test(String(cover || ""))) {
    const local = await localCover(isbn, cover);
    if (local) {
      cover = local;
      if (/^https:\/\//.test(local)) {
        entry.cover = local;
        scheduleCatalogSave();
      }
    } else if (!canUseBrandSources(req.user.email)) {
      cover = "";
    }
  }
  res.json({ isbn: entry.isbn, title: entry.title, author: entry.author, totalPages: entry.totalPages, cover, genres: entry.genres });
}

module.exports = { addCatalogBooks, loadCatalog, rememberCatalogBooks, rememberGoogleBooksItem, sendCatalogBook };
