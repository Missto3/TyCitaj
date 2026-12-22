// Shelves shared by link (/s/<code>): stored list, public page and the routes of the owner.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const { brandCoverPattern, dataDir, rootDir } = require("./config");
const { isbn13, shareCodePattern, shareIdPattern } = require("./text");
const { serializedWrite } = require("./storage");
const { localizeCovers } = require("./covers");

// ---- Zdieľané zoznamy kníh: používateľ sám zverejní poličku ako odkaz /s/<id> ----
// Server ukladá len to, čo používateľ zdieľal (názov zoznamu, voliteľne krstné meno, knihy bez poznámok a čítania).
const sharesDir = path.join(dataDir, "shares");
// Nové zoznamy majú krátky kód (6 znakov bez zameniteľných 0/o/1/l/i), staré dlhé ID ostávajú platné.
const shareCodeAlphabet = "abcdefghjkmnpqrstuvwxyz23456789";

const escapeShareHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

// Súbor zoznamu tak, ako je uložený; pri starom dlhom ID to môže byť len odkaz { aliasOf } na nový kód.
async function readShareFile(id) {
  if (!shareIdPattern.test(String(id || ""))) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(sharesDir, `${id}.json`), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Zdieľaný zoznam sa nepodarilo načítať:", error.message);
    return null;
  }
}

async function readShare(id) {
  const share = await readShareFile(id);
  if (share && share.aliasOf) {
    const target = await readShareFile(share.aliasOf);
    return target && !target.aliasOf ? target : null;
  }
  return share;
}

// Odkaz môže byť /s/<kód>, /s/<nazov-poličky>-<kód> alebo starý /s/<dlhé ID>.
async function resolveShare(token) {
  const raw = String(token || "").slice(0, 200);
  const direct = await readShare(raw);
  if (direct) return direct;
  const match = raw.match(/-([a-hjkmnp-z2-9]{6})$/);
  return match ? readShare(match[1]) : null;
}

async function newShareCode() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const bytes = randomBytes(6);
    const code = [...bytes].map((byte) => shareCodeAlphabet[byte % shareCodeAlphabet.length]).join("");
    try {
      await fs.access(path.join(sharesDir, `${code}.json`));
    } catch {
      return code;
    }
  }
  throw new Error("Nepodarilo sa vytvoriť kód zdieľaného zoznamu.");
}

async function writeShareFile(id, data) {
  await fs.mkdir(sharesDir, { recursive: true });
  const target = path.join(sharesDir, `${id}.json`);
  const temporaryFile = `${target}.${randomUUID()}.tmp`;
  await fs.writeFile(temporaryFile, `${JSON.stringify(data)}\n`, "utf8");
  await fs.rename(temporaryFile, target);
}

// Starý zoznam s dlhým ID dostane krátky kód. Starý súbor ostane ako odkaz, aby fungovali
// už poslané odkazy aj poličky príjemcov, ktoré odoberajú zmeny.
async function migrateShareToCode(share) {
  if (shareCodePattern.test(share.id)) return share;
  const code = await newShareCode();
  const migrated = { ...share, id: code, previousIds: [...new Set([...(share.previousIds || []), share.id])] };
  await writeShareFile(code, migrated);
  await writeShareFile(share.id, { aliasOf: code });
  return migrated;
}

function publicShareBooks(list) {
  return (Array.isArray(list) ? list : []).slice(0, 1000).flatMap((book) => {
    if (!book || typeof book !== "object") return [];
    const title = String(book.title || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!title) return [];
    const cover = String(book.cover || "");
    return [{
      title,
      author: String(book.author || "").replace(/\s+/g, " ").trim().slice(0, 300),
      isbn: isbn13(book.isbn) || "",
      totalPages: Number(book.totalPages) > 0 ? Math.min(100000, Math.round(Number(book.totalPages))) : 0,
      genres: (Array.isArray(book.genres) ? book.genres : []).map((genre) => String(genre).trim().slice(0, 60)).filter(Boolean).slice(0, 5),
      // Verejne len obálky z voľných katalógov; obálky z Martinusu a nahrané fotky sa nezdieľajú.
      cover: /^https:\/\//.test(cover) && !brandCoverPattern.test(cover) ? cover.slice(0, 1000) : ""
    }];
  });
}

// Názov poličky v odkaze (/s/<nazov>-<kód>) je len pre čitateľnosť, zoznam sa hľadá podľa kódu na konci.
function shareSlug(title) {
  return String(title || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "");
}

function shareUrl(share) {
  const slug = shareSlug(share.title);
  if (!shareCodePattern.test(share.id)) return `/s/${share.id}${slug ? `/${slug}` : ""}`;
  return `/s/${slug ? `${slug}-` : ""}${share.id}`;
}

async function sendSharePage(req, res, next) {
  try {
    const share = await resolveShare(req.params.id);
    const template = await fs.readFile(path.join(rootDir, "legal", "share.html"), "utf8");
    if (!share) {
      // Aj neexistujúci odkaz dostane stránku vo vzhľade appky s cestou späť, nie holý text.
      res.set("Cache-Control", "no-store");
      return res.status(404).type("html").send(template
        .replace(/<a class="share-button"[^>]*>[^<]*<\/a>/, () => '<a class="share-button" href="/">Otvoriť TyCitaj</a>')
        .replace(/<p class="muted">[^<]*<\/p>/, "")
        .replaceAll("{{TITLE}}", "Zoznam sa nenašiel")
        .replaceAll("{{OWNER}}", "Zdieľaný zoznam neexistuje alebo ho autor prestal zdieľať.")
        .replaceAll("{{ID}}", encodeURIComponent(req.params.id))
        .replace("{{BOOKS}}", ""));
    }
    // Knihy ako na poličke v appke: obálky v mriežke, bez obálky farebná obálka s názvom.
    const booksHtml = share.books.length ? `<ul class="share-grid">${share.books.map((book, index) => {
      const cover = book.cover
        ? `<img src="${escapeShareHtml(book.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
        : `<span class="share-cover-text"><b>${escapeShareHtml(book.title)}</b>${book.author ? `<i>${escapeShareHtml(book.author)}</i>` : ""}</span>`;
      const meta = [book.author, book.totalPages ? `${book.totalPages} strán` : ""].filter(Boolean).join(" · ");
      return `<li class="share-book"><span class="share-cover${book.cover ? "" : ` is-blank tone-${index % 4}`}">${cover}</span><strong>${escapeShareHtml(book.title)}</strong>${meta ? `<small>${escapeShareHtml(meta)}</small>` : ""}</li>`;
    }).join("")}</ul>` : '<p class="share-empty">Zoznam je zatiaľ prázdny.</p>';
    const count = share.books.length;
    const owner = share.ownerName ? `Zdieľa ${share.ownerName} · ${count} ${count === 1 ? "kniha" : count >= 2 && count <= 4 ? "knihy" : "kníh"}` : `${count} ${count === 1 ? "kniha" : count >= 2 && count <= 4 ? "knihy" : "kníh"}`;
    res.set("Cache-Control", "no-store");
    res.type("html").send(template
      .replaceAll("{{TITLE}}", escapeShareHtml(share.title))
      .replaceAll("{{OWNER}}", escapeShareHtml(owner))
      .replaceAll("{{ID}}", encodeURIComponent(share.id))
      .replace("{{BOOKS}}", () => booksHtml));
  } catch (error) {
    next(error);
  }
}

function shareOwner(email) {
  return createHash("sha256").update(`tycitaj-share:${String(email).trim().toLowerCase()}`).digest("hex");
}

async function listOwnShares(email) {
  const owner = shareOwner(email);
  let files = [];
  try {
    files = await fs.readdir(sharesDir);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const shares = await Promise.all(files.filter((file) => file.endsWith(".json")).map((file) => readShareFile(file.slice(0, -5))));
  return shares.filter((share) => share && !share.aliasOf && share.owner === owner);
}

const shareSummary = (share) => ({ id: share.id, shelfKey: share.shelfKey, title: share.title, count: share.books.length, showName: Boolean(share.ownerName), updatedAt: share.updatedAt, url: shareUrl(share) });

async function listShares(req, res, next) {
  try {
    // Staré zoznamy s dlhým ID sa pri prvom otvorení prevedú na krátky odkaz.
    const shares = await serializedWrite(async () => {
      const own = await listOwnShares(req.user.email);
      const result = [];
      for (const share of own) result.push(await migrateShareToCode(share));
      return result;
    });
    res.json({ shares: shares.map(shareSummary) });
  } catch (error) {
    next(error);
  }
}

// Vytvorí alebo aktualizuje zdieľanie jednej poličky (jedna polička = jeden odkaz).
async function saveShare(req, res, next) {
  try {
    const body = req.body || {};
    const shelfKey = String(body.shelfKey || "").slice(0, 120);
    const title = String(body.title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!shelfKey || !title) return res.status(400).json({ error: "Chýba názov zdieľaného zoznamu." });
    // Obálky z cudzieho zdroja sa do zdieľaného zoznamu dostanú ako naše kópie.
    await localizeCovers(body.books);
    const result = await serializedWrite(async () => {
      const own = await listOwnShares(req.user.email);
      // shareId: existujúci zdieľaný zoznam sa prepojí s inou poličkou (obnovená polička) a odkaz ostane rovnaký.
      const existing = body.shareId ? own.find((share) => share.id === String(body.shareId)) : own.find((share) => share.shelfKey === shelfKey);
      if (!existing && own.length >= 100) return { error: "Zdieľať môžeš najviac 100 zoznamov." };
      const now = new Date().toISOString();
      const firstName = String(req.user.name || "").trim().split(/\s+/)[0];
      // Prezývka z profilu v aplikácii; bez nej krstné meno z Google účtu.
      const chosenName = String(body.ownerName || "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
      const base = existing ? await migrateShareToCode(existing) : null;
      const share = {
        id: base ? base.id : await newShareCode(),
        ...(base && base.previousIds ? { previousIds: base.previousIds } : {}),
        owner: shareOwner(req.user.email),
        shelfKey,
        title,
        ownerName: !body.showName ? "" : chosenName || (firstName && !firstName.includes("@") ? firstName.slice(0, 40) : ""),
        books: publicShareBooks(body.books),
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now
      };
      await writeShareFile(share.id, share);
      return { share };
    });
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(shareSummary(result.share));
  } catch (error) {
    next(error);
  }
}

async function deleteShare(req, res, next) {
  try {
    const share = await readShare(req.params.id);
    if (!share || share.owner !== shareOwner(req.user.email)) return res.status(404).json({ error: "Zdieľaný zoznam sa nenašiel." });
    for (const id of [share.id, ...(share.previousIds || [])]) {
      if (shareIdPattern.test(String(id))) await fs.rm(path.join(sharesDir, `${id}.json`), { force: true });
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
}

// Prihlásený používateľ si otvorí cudzí zdieľaný zoznam a môže si knihy pridať.
async function sendShare(req, res, next) {
  try {
    const share = await resolveShare(req.params.id);
    if (!share) return res.status(404).json({ error: "Zdieľaný zoznam neexistuje alebo ho autor prestal zdieľať." });
    const mine = share.owner === shareOwner(req.user.email);
    res.json({
      id: share.id,
      previousIds: share.previousIds || [],
      title: share.title,
      ownerName: share.ownerName,
      books: share.books,
      mine,
      ...(mine ? { shelfKey: share.shelfKey, showName: Boolean(share.ownerName) } : {})
    });
  } catch (error) {
    next(error);
  }
}

module.exports = { deleteShare, listShares, saveShare, sendShare, sendSharePage };
