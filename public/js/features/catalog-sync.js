// Background refresh of book data and ratings from shop catalogues.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { loadBooks, openBookDetails } from "../core/actions.js";
import { bookDescription, bookGenres, isMartinusUrl, martinusIsbn, sameName } from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { driveMode, localLibrary } from "../core/drive-state.js";
import { commitLocalLibrary } from "../core/drive-sync.js";
import { books } from "../core/state.js";
import { showToast } from "../core/toast.js";
import { brandSources, RATING_SOURCES, ratingSource } from "./ratings.js";

let martinusSync = { running: false, stopRequested: false };

// Data filled in by the lookup (Martinus, catalogues): the book's own data is not overwritten.
async function applyMartinusUpdates(updates) {
  if (!driveMode || !localLibrary || !Array.isArray(updates) || !updates.length) return;
  const keep = ["cover", "description", "genres", "totalPages", "isbn", "martinusUrl", "series", "seriesNumber", "seriesVolumes"];
  const now = new Date().toISOString();
  let changed = false;
  for (const { id, update } of updates) {
    const index = localLibrary.books.findIndex((book) => book.id === id);
    if (index < 0 || !update || typeof update !== "object") continue;
    const current = localLibrary.books[index];
    const next = { ...current, ...update, updatedAt: now };
    for (const key of keep) {
      const value = current[key];
      if (Array.isArray(value) ? value.length : key === "totalPages" ? Number(value) > 0 : value) next[key] = value;
    }
    // The reader wrote another series: the volumes and the number found do not belong to it.
    if (update.series && current.series && !sameName(update.series, current.series)) {
      next.seriesNumber = current.seriesNumber || 0;
      next.seriesVolumes = current.seriesVolumes || [];
    }
    localLibrary.books[index] = next;
    changed = true;
  }
  if (changed) await commitLocalLibrary();
}

// Same rule as on the server: the book is missing something and has not been looked up yet,
// or it has no rating from the chosen site yet (Goodreads only with an ISBN).
const FETCHABLE_RATING_SITES = ["goodreads", "databazeknih"];

function bookNeedsSiteRating(book) {
  const site = ratingSource();
  return FETCHABLE_RATING_SITES.includes(site) && Boolean(book.title) && !(book.ratings && book.ratings[site]) &&
    !(Array.isArray(book.ratingsChecked) && book.ratingsChecked.includes(site)) && (site !== "goodreads" || Boolean(martinusIsbn(book)));
}

function martinusSyncCandidates() {
  return books.filter((book) => bookNeedsSiteRating(book) || (book.dataChecked !== 3 && book.title &&
    (book.ratings === undefined || !book.cover || !bookGenres(book).length || !book.description || !(Number(book.totalPages) > 0) || !book.martinusUrl || book.martinusRating === undefined)));
}

export function updateMartinusSyncIdleStatus() {
  if (martinusSync.running) return;
  const withoutCover = books.filter((book) => !book.cover).length;
  const withoutGenres = books.filter((book) => !bookGenres(book).length).length;
  const withoutDescription = books.filter((book) => !bookDescription(book)).length;
  const candidates = martinusSyncCandidates().length;
  $("#martinus-sync-start").disabled = !candidates;
  $("#martinus-sync-start").textContent = "Načítať údaje";
  $("#martinus-sync-progress").hidden = true;
  const gaps = `Bez obálky: ${withoutCover}, bez žánrov: ${withoutGenres}, bez anotácie: ${withoutDescription}.`;
  $("#martinus-sync-status").textContent = candidates ?
    `${gaps} Kníh na dohľadanie: ${candidates}. Údaje sa hľadajú ${brandSources ? "na Martinuse, v Google Books a Open Library" : "v Google Books a Open Library"}${FETCHABLE_RATING_SITES.includes(ratingSource()) ? `, hodnotenie a odkaz aj na stránke ${RATING_SOURCES[ratingSource()].name}` : ""}.` :
    withoutCover || withoutGenres || withoutDescription ? `${gaps} Tieto knihy sa už hľadali a zdroje ich nemajú.` :
      "Všetky knihy majú obálku, žánre aj anotáciu.";
}

// The lookup runs on the server, so it goes on with the phone locked; here only the state is shown.
let martinusPollTimer = 0;

let martinusReloadedAt = 0;

let martinusUpdateCursor = 0;

// List of titles the sources did not find; it stays saved across a server restart.
function renderSyncMissing(job) {
  const box = $("#martinus-sync-missing");
  let list = [];
  try {
    if (job.running || job.finishedAt) {
      list = Array.isArray(job.missingBooks) ? job.missingBooks : [];
      localStorage.setItem("tycitaj-sync-missing", JSON.stringify(list.slice(0, 500)));
    } else {
      list = JSON.parse(localStorage.getItem("tycitaj-sync-missing") || "[]");
    }
  } catch {
    list = [];
  }
  list = (Array.isArray(list) ? list : []).filter((item) => item && item.id && item.title);
  if (books.length) {
    const known = new Set(books.map((book) => book.id));
    list = list.filter((item) => known.has(item.id));
  }
  box.hidden = !list.length;
  const html = list.length ? `<summary>Nenájdené knihy (${list.length})</summary><p>Zdroje tieto tituly nepoznajú. Otvor knihu a doplň ISBN, odkaz alebo údaje ručne.</p><ul class="sync-missing-list">${list.map((item) =>
        `<li><button type="button" data-missing-book="${escapeHtml(item.id)}"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.author || "Neznámy autor")}</small></button></li>`).join("")}</ul>` : "";
  if (box.renderedHtml !== html) {
    const wasOpen = Boolean(box.querySelector("details[open]"));
    box.renderedHtml = html;
    box.innerHTML = html ? `<details${wasOpen ? " open" : ""}>${html}</details>` : "";
  }
}

function renderMartinusJob(job) {
  martinusSync = { running: Boolean(job.running), stopRequested: false };
  renderSyncMissing(job);
  if (!job.running) {
    updateMartinusSyncIdleStatus();
    if (job.message) {
      const status = $("#martinus-sync-status");
      status.textContent = `${job.message} Doplnené: ${job.matched}, nenájdené: ${job.missing}.`;
    }
    return;
  }
  $("#martinus-sync-start").disabled = false;
  $("#martinus-sync-start").textContent = "Zastaviť";
  $("#martinus-sync-progress").hidden = false;
  $("#martinus-sync-progress").firstElementChild.style.width = `${job.total ? Math.round((job.done / job.total) * 100) : 0}%`;
  $("#martinus-sync-status").textContent =
    `Načítavam ${job.done} / ${job.total}${job.current ? ` · ${job.current}` : ""} · doplnené ${job.matched} · nenájdené ${job.missing}. Beží na serveri, telefón môžeš pokojne zamknúť.`;
}

export async function pollMartinusJob() {
  clearTimeout(martinusPollTimer);
  if (!navigator.onLine) return;
  try {
    const response = await fetch(`/api/martinus-sync?since=${martinusUpdateCursor}`);
    if (!response.ok) return;
    const job = await response.json();
    const wasRunning = martinusSync.running;
    if (driveMode && Array.isArray(job.updates) && job.updates.length) {
      martinusUpdateCursor = Number(job.updateCount) || martinusUpdateCursor + job.updates.length;
      await applyMartinusUpdates(job.updates);
    }
    if (job.running) {
      if (!driveMode && Date.now() - martinusReloadedAt > 15000) {
        martinusReloadedAt = Date.now();
        await loadBooks();
      }
      renderMartinusJob(job);
      martinusPollTimer = setTimeout(pollMartinusJob, 4000);
    } else {
      martinusSync = { running: false, stopRequested: false };
      if (wasRunning) {
        await loadBooks();
        showToast(job.missing ? `Údaje načítané: doplnené ${job.matched}, nenájdené ${job.missing}. Zoznam nenájdených je v profile.` :
          `Údaje načítané: doplnené ${job.matched}, nenájdené ${job.missing}.`, "ok");
      }
      renderMartinusJob(job);
    }
  } catch (error) {
    console.warn("Stav dopĺňania z Martinusu sa nepodarilo zistiť.", error);
    if (martinusSync.running) martinusPollTimer = setTimeout(pollMartinusJob, 8000);
  }
}

async function runMartinusSync() {
  if (!navigator.onLine) return showToast("Načítanie údajov vyžaduje internet.");
  const button = $("#martinus-sync-start");
  button.disabled = true;
  try {
    const response = await fetch("/api/martinus-sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: martinusSync.running ? "stop" : "start",
        site: ratingSource(),
        // The library is on Drive: the server gets only the data needed for the lookup, no notes and no reading.
        ...(driveMode && !martinusSync.running ? {
          books: books.map((book) => ({
            id: book.id, title: book.title, author: book.author, isbn: book.isbn, martinusUrl: book.martinusUrl,
            cover: String(book.cover || "").startsWith("data:") ? "" : book.cover, hasCover: Boolean(book.cover),
            description: book.description ? "1" : "", totalPages: book.totalPages, genres: book.genres, format: book.format,
            status: book.status, ownership: book.ownership, ratings: book.ratings, ratingsChecked: book.ratingsChecked,
            dataChecked: book.dataChecked, martinusMissing: book.martinusMissing, martinusFormatChecked: book.martinusFormatChecked,
            martinusRating: book.martinusRating, seriesChecked: book.seriesChecked
          }))
        } : {})
      })
    });
    if (driveMode && !martinusSync.running) martinusUpdateCursor = 0;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const job = await response.json();
    martinusSync = { running: true, stopRequested: false };
    if (job.running) renderMartinusJob(job);
    martinusPollTimer = setTimeout(pollMartinusJob, 1500);
  } catch (error) {
    console.warn("Dopĺňanie z Martinusu sa nepodarilo spustiť.", error);
    button.disabled = false;
    showToast("Načítanie údajov sa nepodarilo spustiť. Skús to neskôr.");
  }
}

const MARTINUS_INFO_TTL = 7 * 24 * 60 * 60 * 1000;

export function readMartinusInfoCache() {
  try {
    const cache = JSON.parse(localStorage.getItem("tycitaj-martinus-info") || "{}");
    return cache && typeof cache === "object" && !Array.isArray(cache) ? cache : {};
  } catch {
    return {};
  }
}

// Rating, description and publisher from Martinus; the result is kept in the browser for a week.
export async function loadMartinusInfo(book) {
  const url = isMartinusUrl(book.martinusUrl) ? book.martinusUrl : "";
  const isbn = martinusIsbn(book);
  const key = url || (isbn ? `isbn:${isbn}` : "");
  if (!key) return null;
  const cache = readMartinusInfoCache();
  const hit = cache[key];
  if (hit && Date.now() - hit.at < MARTINUS_INFO_TTL) return hit.info;
  if (!navigator.onLine) return hit ? hit.info : null;
  const response = await fetch(url ? "/api/lookup/martinus" : "/api/lookup/martinus-isbn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(url ? { url } : { isbn })
  });
  let info = null;
  if (response.ok) {
    const found = await response.json();
    info = {
      rating: found.rating && Number(found.rating.value) > 0 ? { value: Number(found.rating.value), count: Number(found.rating.count) || 0 } : null,
      description: String(found.description || ""),
      publisher: String(found.publisher || ""),
      genres: Array.isArray(found.genres) ? found.genres.filter((genre) => typeof genre === "string").slice(0, 10) : [],
      url: String(found.martinusUrl || url)
    };
  } else if (response.status !== 404 && response.status !== 422) {
    return hit ? hit.info : null;
  }
  cache[key] = { at: Date.now(), info };
  const keys = Object.keys(cache);
  if (keys.length > 400) {
    keys.sort((left, right) => cache[left].at - cache[right].at).slice(0, keys.length - 400).forEach((old) => delete cache[old]);
  }
  try {
    localStorage.setItem("tycitaj-martinus-info", JSON.stringify(cache));
  } catch (error) {
    console.warn("Údaje z Martinusu sa nepodarilo uložiť do prehliadača.", error);
  }
  return info;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupCatalogSync() {
  $("#martinus-sync-start").addEventListener("click", () => { void runMartinusSync(); });

  $("#martinus-sync-missing").addEventListener("click", (event) => {
    const item = event.target.closest("[data-missing-book]");
    if (!item) return;
    const book = books.find((entry) => entry.id === item.dataset.missingBook);
    if (!book) return showToast("Táto kniha už nie je v knižnici.");
    openBookDetails(book);
  });
}
