// Requests to other sites: public addresses only, one scrape at a time, daily limit, catalogue JSON.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const dns = require("node:dns/promises");
const net = require("node:net");
const { canUseBrandSources } = require("./config");

let scrapeChain = Promise.resolve();
let lastScrapeAt = 0;
function scrapeSlot() {
  const turn = scrapeChain.then(async () => {
    const wait = lastScrapeAt + 1200 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastScrapeAt = Date.now();
  });
  scrapeChain = turn.catch(() => {});
  return turn;
}

const scrapeUse = new Map();
const scrapeDailyLimit = 150;
function scrapeAllowed(email) {
  if (canUseBrandSources(email)) return true;
  const day = new Date().toISOString().slice(0, 10);
  const use = scrapeUse.get(email);
  if (!use || use.day !== day) {
    scrapeUse.set(email, { day, count: 1 });
    return true;
  }
  use.count += 1;
  return use.count <= scrapeDailyLimit;
}

// Výsledok hľadania podľa ISBN sa pamätá: nájdená kniha deň, nenájdená tri dni.
const isbnLookups = new Map();
function cachedIsbnLookup(source, isbn) {
  const hit = isbnLookups.get(`${source}:${isbn}`);
  if (!hit) return undefined;
  if (Date.now() - hit.at > (hit.book ? 24 : 72) * 60 * 60 * 1000) return undefined;
  return hit.book;
}
function rememberIsbnLookup(source, isbn, book) {
  if (isbnLookups.size > 5000) isbnLookups.clear();
  isbnLookups.set(`${source}:${isbn}`, { at: Date.now(), book: book || null });
}

function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19));
  }
  const lower = address.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  // Verejné IPv6 adresy sú len v rozsahu 2000::/3.
  return !/^[23][0-9a-f]{3}:/.test(lower);
}

// Povolené sú len verejné HTTPS stránky; adresy vo vnútornej sieti sa odmietnu.
async function assertPublicUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Vlož platný odkaz na stránku knihy.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || String(value).length > 2048 ||
      net.isIP(host) || !host.includes(".") || /(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/i.test(host)) {
    throw new Error("Načítať sa dá len verejná stránka s adresou https://.");
  }
  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error("Stránku na tejto adrese sa nepodarilo nájsť.");
  }
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error("Načítať sa dá len verejná stránka s adresou https://.");
  }
  return url;
}

async function fetchPublicResource(startUrl, accept, maxBytes) {
  let url = await assertPublicUrl(String(startUrl));
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    const response = await fetch(url, {
      headers: { Accept: accept, "User-Agent": "TyCitaj/1.0 (+local book library)" },
      redirect: "manual",
      signal: AbortSignal.timeout(10000)
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || redirects === 4) throw new Error("Stránka presmerovala príliš veľakrát.");
      url = await assertPublicUrl(new URL(location, url).toString());
      continue;
    }
    if (!response.ok) throw new Error(`Stránka vrátila chybu HTTP ${response.status}.`);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) throw new Error("Stránka je príliš veľká.");
      chunks.push(chunk);
    }
    const contentType = response.headers.get("content-type") || "";
    return {
      bytes: Buffer.concat(chunks),
      type: contentType.split(";")[0].trim().toLowerCase(),
      charset: (contentType.match(/charset=["']?([\w-]+)/i) || [])[1] || "",
      url
    };
  }
  throw new Error("Stránku sa nepodarilo načítať.");
}

// Google Books bez kľúča zdieľa denný limit so všetkými aplikáciami na svete a často vracia HTTP 429.
// S vlastným kľúčom (GOOGLE_BOOKS_API_KEY, zadarmo 1000 dopytov denne) má TyCitaj vlastný limit.
const googleBooksApiKey = String(process.env.GOOGLE_BOOKS_API_KEY || "").trim();

function withGoogleBooksKey(url) {
  if (!googleBooksApiKey) return url;
  const parsed = new URL(url);
  if (parsed.hostname !== "www.googleapis.com" || !parsed.pathname.startsWith("/books/")) return url;
  parsed.searchParams.set("key", googleBooksApiKey);
  return parsed.toString();
}

async function fetchCatalogJson(url, attempt = 0) {
  url = withGoogleBooksKey(url);
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "TyCitaj/1.0 (+local book library)" },
    signal: AbortSignal.timeout(10000)
  });
  // Krátke obmedzenie (HTTP 429) často po chvíli pustí: jeden ďalší pokus o 1,5 s.
  if (response.status === 429 && attempt === 0) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return fetchCatalogJson(url, 1);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

module.exports = { cachedIsbnLookup, fetchCatalogJson, fetchPublicResource, rememberIsbnLookup, scrapeAllowed, scrapeSlot };
