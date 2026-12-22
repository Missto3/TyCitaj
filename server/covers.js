// Covers downloaded from the bookshop sites and served from this server.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { brandCoverPattern, dataDir, googleAuthConfig } = require("./config");
const { isbn13 } = require("./text");
const { fetchPublicResource } = require("./outbound");

// ---- Vyhľadávanie kníh pre všetky účty (rozhodnutie 21. 12. 2026) ----
// Knihu smie vyhľadať každý prihlásený účet. Názov zdroja, odkaz naň a jeho hodnotenie vidia ďalej len
// účty v BRAND_SOURCES_EMAIL. Aby sa cudzí web nezaťažoval: dopyty idú po jednom s pauzou, výsledok sa
// pamätá, bežný účet má denný limit a obálka sa stiahne raz a potom ju dáva náš server.
const coversDir = path.join(dataDir, "covers");
const coverFiles = new Map();
const coverFailures = new Map();
const coverTypes = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

async function localCover(isbn, remoteUrl) {
  const remote = String(remoteUrl || "");
  if (!brandCoverPattern.test(remote) || !googleAuthConfig) return "";
  const key = isbn13(isbn) || createHash("sha1").update(remote).digest("hex").slice(0, 20);
  const publicUrl = (name) => `${googleAuthConfig.baseUrl}/covers/${name}`;
  if (coverFiles.has(key)) return publicUrl(coverFiles.get(key));
  for (const extension of Object.values(coverTypes)) {
    try {
      await fs.access(path.join(coversDir, `${key}.${extension}`));
      coverFiles.set(key, `${key}.${extension}`);
      return publicUrl(coverFiles.get(key));
    } catch { /* súbor ešte nie je stiahnutý */ }
  }
  if (Date.now() - (coverFailures.get(remote) || 0) < 6 * 60 * 60 * 1000) return "";
  try {
    const image = await fetchPublicResource(remote, "image/*", 1500 * 1024);
    const extension = coverTypes[image.type];
    if (!extension) throw new Error(`nepodporovaný typ ${image.type}`);
    await fs.mkdir(coversDir, { recursive: true });
    await fs.writeFile(path.join(coversDir, `${key}.${extension}`), image.bytes);
    coverFiles.set(key, `${key}.${extension}`);
    return publicUrl(coverFiles.get(key));
  } catch (error) {
    if (coverFailures.size > 5000) coverFailures.clear();
    coverFailures.set(remote, Date.now());
    console.warn("Obálku sa nepodarilo stiahnuť:", error.message);
    return "";
  }
}

// Obálky z cudzieho zdroja v zozname kníh nahradí našimi kópiami (najviac 6 sťahovaní naraz).
async function localizeCovers(list) {
  const queue = (Array.isArray(list) ? list : []).filter((book) => book && typeof book === "object" && brandCoverPattern.test(String(book.cover || "")));
  const worker = async () => {
    while (queue.length) {
      const book = queue.pop();
      const local = await localCover(book.isbn, book.cover);
      if (local) book.cover = local;
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

// Obálky stiahnuté serverom; názov súboru je ISBN alebo odtlačok adresy, nič iné sa nevydá.
function sendCover(req, res) {
  const name = String(req.params.name || "");
  if (!/^[0-9a-f]{13,20}\.(jpg|png|webp)$/.test(name)) return res.status(404).end();
  res.set("Cache-Control", "public, max-age=2592000, immutable");
  res.set("Access-Control-Allow-Origin", "*");
  res.sendFile(path.join(coversDir, name), (error) => {
    if (error && !res.headersSent) res.status(404).end();
  });
}

// Farba chrbta knihy sa číta z obálky; cudzí server to prehliadaču nedovolí, preto appka dostane našu kópiu obálky.
async function redirectToLocalCover(req, res) {
  const remote = String(req.query.url || "");
  if (!brandCoverPattern.test(remote)) return res.status(400).json({ error: "Neplatná adresa obálky." });
  const local = await localCover("", remote);
  if (!local) return res.status(404).json({ error: "Obálku sa nepodarilo načítať." });
  res.set("Cache-Control", "private, max-age=86400");
  res.redirect(302, new URL(local).pathname);
}

module.exports = { localCover, localizeCovers, redirectToLocalCover, sendCover };
