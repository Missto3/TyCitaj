// Book data read from pages: Martinus, Databáze knih, Goodreads and any page with schema.org or Open Graph.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const { authorsMatch, decodeHtmlText, isbn13, titlesMatch } = require("./text");
const { normalizeGenres } = require("./book-model");
const { fetchPublicResource, scrapeSlot } = require("./outbound");

const allowedMartinusHosts = new Set(["martinus.sk", "www.martinus.sk"]);

function parseMartinusUrl(value) {
  if (typeof value !== "string" || value.length > 2048) {
    throw new Error("Vlož platný odkaz na knihu z Martinus.sk.");
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Vlož platný odkaz na knihu z Martinus.sk.");
  }
  if (url.protocol !== "https:" || !allowedMartinusHosts.has(url.hostname) || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Načítanie údajov je povolené len z bezpečného odkazu na Martinus.sk.");
  }
  return url;
}

async function fetchMartinusPage(startUrl) {
  await scrapeSlot();
  let url = startUrl;
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    const response = await fetch(url, {
      headers: {
        Accept: "text/html",
        "User-Agent": "TyCitaj/1.0 (+local book library)"
      },
      redirect: "manual",
      signal: AbortSignal.timeout(10000)
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Martinus presmeroval na neplatnú adresu.");
      await response.body?.cancel();
      const redirectedUrl = parseMartinusUrl(new URL(location, url).toString());
      if (redirects === 5) throw new Error("Martinus presmeroval príliš veľakrát.");
      url = redirectedUrl;
      continue;
    }
    if (!response.ok) throw new Error(`Martinus vrátil chybu HTTP ${response.status}.`);
    if (!response.headers.get("content-type")?.includes("text/html")) {
      throw new Error("Odkaz nevedie na HTML stránku knihy.");
    }
    return { html: await response.text(), url };
  }
  throw new Error("Stránku Martinusu sa nepodarilo načítať.");
}

function findBookSchema(value) {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const match = findBookSchema(entry);
      if (match) return match;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const type = Array.isArray(value["@type"]) ? value["@type"] : [value["@type"]];
  if (type.includes("Book") && value.name) return value;
  for (const entry of Object.values(value)) {
    const match = findBookSchema(entry);
    if (match) return match;
  }
  return null;
}

function extractMartinusBook(html, url) {
  const scripts = html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const script of scripts) {
    try {
      const schema = findBookSchema(JSON.parse(script[1]));
      if (!schema) continue;
      const authors = Array.isArray(schema.author) ? schema.author : [schema.author];
      const author = authors
        .map((entry) => typeof entry === "string" ? entry : entry && entry.name)
        .filter(Boolean)
        .join(", ");
      const schemaFormat = String(schema.bookFormat || "");
      const isEbook = /ebook|e-book|e-kniha/i.test(`${schemaFormat} ${url.pathname}`);
      const cover = Array.isArray(schema.image) ? schema.image[0] : schema.image;
      const ratingValue = Number(schema.aggregateRating && schema.aggregateRating.ratingValue);
      const ratingCount = Number(schema.aggregateRating && schema.aggregateRating.ratingCount);
      const rating = Number.isFinite(ratingValue) && ratingValue > 0 && ratingValue <= 5
        ? { value: Math.round(ratingValue * 10) / 10, count: Number.isFinite(ratingCount) && ratingCount > 0 ? Math.round(ratingCount) : 0 }
        : null;
      const publisher = schema.publisher && typeof schema.publisher.name === "string" ? schema.publisher.name.trim().slice(0, 200) : "";
      const description = typeof schema.description === "string"
        ? schema.description.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1500)
        : "";
      return {
        rating,
        publisher,
        description,
        genres: extractMartinusGenres(html),
        title: String(schema.name).trim(),
        author,
        isbn: String(schema.isbn || "").trim(),
        totalPages: Math.max(0, Number.parseInt(schema.numberOfPages, 10) || 0),
        format: isEbook ? "E-kniha" : /hardcover/i.test(schemaFormat) ? "Pevná väzba" : /paperback/i.test(schemaFormat) ? "Mäkká väzba" : "",
        cover: typeof cover === "string" && cover.startsWith("https://mrtns.sk/") ? cover : "",
        // Názov série z údajov o knihe; číslo dielu stránka neuvádza, dopĺňa sa ručne.
        series: decodeHtmlText((html.match(/<dt[^>]*>\s*Séria\s*<\/dt>\s*<dd>\s*<a[^>]*>([^<]+)<\/a>/) || [])[1] || "").slice(0, 120),
        martinusUrl: url.toString()
      };
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
  }
  return null;
}

// Žánre z omrvinkovej navigácie produktu, napr. Knihy › Beletria › Romantika.
function extractMartinusGenres(html) {
  const scripts = html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const script of scripts) {
    try {
      const schema = JSON.parse(script[1]);
      const types = Array.isArray(schema["@type"]) ? schema["@type"] : [schema["@type"]];
      if (!types.includes("BreadcrumbList") || !Array.isArray(schema.itemListElement)) continue;
      const names = schema.itemListElement
        .map((entry) => entry && (entry.name || (entry.item && entry.item.name)))
        .filter((name) => typeof name === "string")
        .map((name) => name.trim())
        .filter((name) => name && !/^(knihy|e-knihy|eknihy|audioknihy|martinus|domov)$/i.test(name));
      if (names.length) return normalizeGenres(names);
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
  }
  return [];
}

function extractMartinusSearchResults(html) {
  const results = [];
  for (const block of html.split('<div class="mj-product listing__item').slice(1)) {
    const link = block.match(/class="product-cover[^"]*"\s+href="(\/[^"?#]+)"/);
    const title = block.match(/listing__item__title[^>]*>\s*<a[^>]*>([^<]+)<\/a>/);
    if (!link || !title) continue;
    if (!/\/(kniha|ekniha|audiokniha)$/.test(link[1])) continue;
    const author = block.match(/list-inline--delimited"\s+title="([^"]*)"/);
    const image = block.match(/<img\s+src="(\/\/mrtns\.sk\/[^"]+)"/);
    const format = /\/ekniha(\/|$)/.test(link[1]) ? "E-kniha" : /\/audiokniha(\/|$)/.test(link[1]) ? "Audiokniha" : "Kniha";
    results.push({
      title: decodeHtmlText(title[1]).slice(0, 300),
      author: decodeHtmlText(author ? author[1] : "").slice(0, 300),
      cover: image ? `https:${image[1]}` : "",
      format,
      martinusUrl: new URL(link[1], "https://www.martinus.sk").toString()
    });
    if (results.length >= 8) break;
  }
  return results;
}

// Vyhľadá knihu na Martinuse podľa ISBN a vráti ju len vtedy, keď ISBN produktu presne sedí.
async function findMartinusBookByIsbn(isbn) {
  const searchUrl = new URL("https://www.martinus.sk/search");
  searchUrl.searchParams.set("q", isbn);
  const search = await fetchMartinusPage(searchUrl);
  const direct = extractMartinusBook(search.html, search.url);
  if (direct && isbn13(direct.isbn) === isbn) return direct;

  const links = [];
  for (const match of search.html.matchAll(/class="product-cover[^"]*"\s+href="(\/[^"?#]+)"/g)) {
    if (!links.includes(match[1])) links.push(match[1]);
    if (links.length >= 3) break;
  }
  for (const link of links) {
    const page = await fetchMartinusPage(parseMartinusUrl(new URL(link, "https://www.martinus.sk").toString()));
    const book = extractMartinusBook(page.html, page.url);
    if (book && isbn13(book.isbn) === isbn) return book;
  }
  return null;
}

function metaContent(html, names) {
  for (const name of names) {
    const pattern = new RegExp(`<meta\\b[^>]*(?:property|name)=["']${name}["'][^>]*>`, "i");
    const tag = html.match(pattern);
    const content = tag && tag[0].match(/content=["']([^"']*)["']/i);
    if (content && content[1].trim()) return decodeHtmlText(content[1]);
  }
  return "";
}

// Údaje o knihe z ľubovoľnej stránky: schema.org Book, inak Open Graph značky.
function extractGenericBook(html) {
  let schema = null;
  for (const script of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      schema = findBookSchema(JSON.parse(script[1]));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (schema) break;
  }
  const schemaAuthors = schema ? (Array.isArray(schema.author) ? schema.author : [schema.author]) : [];
  const schemaImage = schema ? (Array.isArray(schema.image) ? schema.image[0] : schema.image) : "";
  const schemaFormat = String((schema && schema.bookFormat) || "");
  const title = decodeHtmlText((schema && schema.name) || metaContent(html, ["og:title", "twitter:title"])).slice(0, 300);
  if (!title) return null;
  const pages = Number.parseInt(schema && schema.numberOfPages, 10) || Number.parseInt(metaContent(html, ["books:page_count"]), 10) || 0;
  const description = decodeHtmlText(String((schema && schema.description) || metaContent(html, ["og:description", "description"])).replace(/<[^>]*>/g, " ")).slice(0, 1500);
  return {
    title,
    author: decodeHtmlText(schemaAuthors.map((entry) => typeof entry === "string" ? entry : entry && entry.name).filter(Boolean).join(", ") ||
      metaContent(html, ["books:author", "book:author", "author"])).slice(0, 300),
    isbn: String((schema && schema.isbn) || metaContent(html, ["books:isbn", "book:isbn"])).replace(/[^0-9Xx-]/g, "").slice(0, 40),
    totalPages: Math.max(0, pages),
    format: /ebook/i.test(schemaFormat) ? "E-kniha" : /hardcover/i.test(schemaFormat) ? "Pevná väzba" : /paperback/i.test(schemaFormat) ? "Mäkká väzba" : "",
    description,
    coverUrl: typeof schemaImage === "string" && schemaImage ? schemaImage : metaContent(html, ["og:image", "twitter:image"]),
    rating: null,
    publisher: "",
    genres: []
  };
}

// The series on the page of a book on Databáze knih: name, number of the volume and the address of the whole series.
function extractDatabazeSeries(html) {
  const block = (String(html).match(/book_detail_serie_info[\s\S]{0,1500}/) || [])[0] || "";
  const link = block.match(/href=['"](\/serie\/[a-z0-9-]+)[^'"]*['"][^>]*>([^<]+)<\/a>/i);
  if (!link) return {};
  const number = Number(((block.match(/>\s*(\d+(?:[.,]\d+)?)\.\s*d[íi][le]/i) || [])[1] || "").replace(",", ".")) || 0;
  return { series: decodeHtmlText(link[2]).slice(0, 120), seriesNumber: number, seriesUrl: `https://www.databazeknih.cz${link[1]}?lang=sk` };
}

// Kniha z Databáze knih (JSON-LD na stránke knihy): podľa ISBN, inak podľa názvu so zhodou autora.
async function findDatabazeKnihBook(book) {
  const isbn = isbn13(book.isbn);
  const load = async (url) => {
    await scrapeSlot();
    const page = await fetchPublicResource(url, "text/html", 4 * 1024 * 1024);
    return { html: page.bytes.toString("utf8"), url: page.url.toString() };
  };
  const authorsOf = (schema) => [].concat(schema.author || []).map((author) => author && author.name || author || "").filter(Boolean).join(", ");
  const toBook = (schema, page) => {
    const url = page.url;
    const image = Array.isArray(schema.image) ? schema.image[0] : schema.image;
    return {
      title: String(schema.name || "").trim(),
      author: authorsOf(schema),
      isbn: isbn13(schema.isbn) || isbn || "",
      cover: typeof image === "string" && /^https:\/\/www\.databazeknih\.cz\/img\//.test(image) ? image : "",
      genres: [].concat(schema.genre || []).map((genre) => String(genre).trim()).filter(Boolean).slice(0, 5),
      description: typeof schema.description === "string" ? schema.description.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1500) : "",
      ...extractDatabazeSeries(page.html),
      databazeknihUrl: url.split("?")[0],
      ratings: { databazeknih: siteRatingFromSchema(schema, url.split("?")[0]) }
    };
  };
  if (isbn) {
    const page = await load(`https://www.databazeknih.cz/search?q=${isbn}`);
    const schema = bookSchemasFromHtml(page.html)[0];
    if (schema && /\/prehled-knihy\//.test(page.url) && (!schema.isbn || isbn13(schema.isbn) === isbn)) return toBook(schema, page);
  }
  if (!book.title) return null;
  const search = await load(`https://www.databazeknih.cz/search?q=${encodeURIComponent([book.title, book.author].filter(Boolean).join(" "))}`);
  const direct = bookSchemasFromHtml(search.html)[0];
  const candidates = direct && /\/prehled-knihy\//.test(search.url) ? [{ schema: direct, page: search }] : [];
  if (!candidates.length) {
    const links = [...new Set([...search.html.matchAll(/href="(\/prehled-knihy\/[a-z0-9-]+)"/g)].map((match) => match[1]))].slice(0, 3);
    for (const link of links) {
      const page = await load(`https://www.databazeknih.cz${link}`);
      const schema = bookSchemasFromHtml(page.html)[0];
      if (schema) candidates.push({ schema, page });
    }
  }
  const hit = candidates.find(({ schema }) => titlesMatch(schema.name, book.title) && authorsMatch(book.author, authorsOf(schema)));
  return hit ? toBook(hit.schema, hit.page) : null;
}

function bookSchemasFromHtml(html) {
  const schemas = [];
  for (const match of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const schema = findBookSchema(JSON.parse(match[1]));
      if (schema) schemas.push(schema);
    } catch { /* poškodený blok údajov */ }
  }
  return schemas;
}

function siteRatingFromSchema(schema, url) {
  const rating = schema.aggregateRating || {};
  const best = Number(String(rating.bestRating || 5).replace(",", ".")) || 5;
  const value = Number(String(rating.ratingValue || "").replace(",", "."));
  return {
    value: Number.isFinite(value) && value > 0 ? Math.min(5, (value / best) * 5) : 0,
    count: Number(rating.ratingCount || rating.reviewCount) || 0,
    url
  };
}

// Hodnotenie a odkaz zo zvolenej stránky. Goodreads sa dá nájsť len podľa ISBN,
// Databáze knih podľa ISBN aj podľa názvu s kontrolou autora.
async function findSiteRating(site, book) {
  const isbn = isbn13(book.isbn);
  const load = async (url) => {
    await scrapeSlot();
    const page = await fetchPublicResource(url, "text/html", 4 * 1024 * 1024);
    return { html: page.bytes.toString("utf8"), url: page.url.toString() };
  };
  const schemaAuthors = (schema) => [].concat(schema.author || []).map((author) => author && author.name || author || "").join(" ");
  const matches = (schema, byIsbn) => (byIsbn && (!schema.isbn || isbn13(schema.isbn) === isbn)) ||
    (titlesMatch(schema.name, book.title) && authorsMatch(book.author, schemaAuthors(schema)));
  if (site === "goodreads") {
    if (!isbn) return null;
    const page = await load(`https://www.goodreads.com/book/isbn/${isbn}`);
    if (!/\/book\/show\//.test(page.url)) return null;
    const schema = bookSchemasFromHtml(page.html)[0];
    return schema ? siteRatingFromSchema(schema, page.url.split("?")[0]) : null;
  }
  if (site === "databazeknih") {
    const queries = [isbn, book.title].filter(Boolean);
    for (const query of queries) {
      const search = await load(`https://www.databazeknih.cz/search?q=${encodeURIComponent(query)}`);
      const direct = bookSchemasFromHtml(search.html)[0];
      if (direct && /\/prehled-knihy\//.test(search.url)) {
        if (matches(direct, query === isbn)) return siteRatingFromSchema(direct, search.url.split("?")[0]);
        continue;
      }
      if (query === isbn) continue;
      const links = [...new Set([...search.html.matchAll(/href="(\/prehled-knihy\/[a-z0-9-]+)"/g)].map((match) => match[1]))].slice(0, 3);
      for (const link of links) {
        const page = await load(`https://www.databazeknih.cz${link}`);
        const schema = bookSchemasFromHtml(page.html)[0];
        if (schema && matches(schema, false)) return siteRatingFromSchema(schema, page.url.split("?")[0]);
      }
    }
  }
  return null;
}

// Kniha bez ISBN: na Martinuse sa prijme len výsledok s rovnakým názvom a zhodným autorom.
async function findMartinusBookByTitle(book) {
  const searchUrl = new URL("https://www.martinus.sk/search");
  searchUrl.searchParams.set("q", [book.title, book.author].filter(Boolean).join(" "));
  const search = await fetchMartinusPage(searchUrl);
  const results = extractMartinusSearchResults(search.html)
    .filter((result) => titlesMatch(result.title, book.title) && authorsMatch(book.author, result.author));
  const hit = results.find((result) => result.format === "Kniha") || results[0];
  if (!hit) return null;
  const page = await fetchMartinusPage(parseMartinusUrl(hit.martinusUrl));
  const found = extractMartinusBook(page.html, page.url);
  return found && titlesMatch(found.title, book.title) ? found : null;
}

module.exports = {
  extractDatabazeSeries, extractGenericBook, extractMartinusBook, extractMartinusSearchResults, fetchMartinusPage,
  findDatabazeKnihBook, findMartinusBookByIsbn, findMartinusBookByTitle, findSiteRating, parseMartinusUrl
};
