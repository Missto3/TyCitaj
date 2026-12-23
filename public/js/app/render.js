// render() and loadBooks(): redraw of the whole app after a data change.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { renderTimerBooks, updateTimerDisplay } from "../core/actions.js";
import { api } from "../core/api.js";
import {
  bookActivityTime, bookCompletedTime, bookStatusClass, daysUntil, foldText, formatCompletedDate, ownershipText,
  progress, statusBadge
} from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { driveMode, localLibrary } from "../core/drive-state.js";
import { syncDropdown } from "../core/dropdown.js";
import { profileDialog } from "../core/elements.js";
import { cacheOfflineValue, offlineCacheKey, readOfflineBooks } from "../core/offline-cache.js";
import { setLocalBooks } from "../core/offline-queue.js";
import { books, currentAccount, offlineStorageAvailable, shelvesLoaded } from "../core/state.js";
import { getPendingChanges, renderSyncBanner, updateSyncStatus } from "../core/sync-status.js";
import { shelfSpineView } from "../core/synced-settings.js";
import { filteredListBooks, listSelect, renderListFilterOptions, renderListSelectBar } from "../features/book-list.js";
import { readMartinusInfoCache, updateMartinusSyncIdleStatus } from "../features/catalog-sync.js";
import { syncHomeWidget } from "../features/home-widget.js";
import { loanShortLabel, loanTag, renderLoanBanner, syncLoanReminders } from "../features/loans.js";
import { cardRatingMarkup, ratingSourceButton } from "../features/ratings.js";
import { checkRewards, renderReaderLevel } from "../features/reader-level.js";
import { renderSpineShelf, shelfOrder, shelfOrders, sortShelfBooks } from "../features/shelf-3d.js";
import { updateShelfFilterControls } from "../features/shelf-chips.js";
import { loadShelves } from "../features/shelf-model.js";
import { renderReadingStats } from "../features/stats.js";

// A tab that is not on screen is not redrawn: with a large library one redraw of everything took hundreds of
// milliseconds and made every tap stutter. The tab is marked and drawn when it is opened (renderPendingView).
const pendingViews = new Set(["shelf", "list", "stats"]);

const viewRenderers = { shelf: renderShelfView, list: renderListView, stats: renderStatsView };

function viewOnScreen(view) {
  // The profile dialog shows the reading history and totals that the statistics redraw fills in.
  return $(`#${view}-view`).classList.contains("active") || (view === "stats" && profileDialog.open);
}

// Draws a tab that changed while it was hidden. Called when the tab (or the profile dialog) opens.
export function renderPendingView(view) {
  if (pendingViews.delete(view)) viewRenderers[view]();
}

export function render() {
  renderLoanBanner();
  void syncLoanReminders();
  document.querySelectorAll("[data-chip-count]").forEach((badge) => {
    const chipStatus = badge.dataset.chipCount;
    badge.textContent = String(chipStatus ? books.filter((book) => book.status === chipStatus).length : books.length);
  });
  for (const view of Object.keys(viewRenderers)) {
    if (viewOnScreen(view)) {
      pendingViews.delete(view);
      viewRenderers[view]();
    } else {
      pendingViews.add(view);
    }
  }
  syncHomeWidget();
  checkRewards();
  renderTimerBooks();
  updateTimerDisplay();
  updateMartinusSyncIdleStatus();
}

// The row above the books: the order of this shelf and the button for picking more books.
function renderShelfTools(shown) {
  const select = $("#shelf-sort");
  const html = shelfOrders().map(([id, name]) => `<option value="${id}">${escapeHtml(name)}</option>`).join("");
  if (select.renderedHtml !== html) {
    select.renderedHtml = html;
    select.innerHTML = html;
  }
  select.value = shelfOrder();
  syncDropdown(select);
  $("#shelf-tools").hidden = !shown.length;
  if ($("#shelf-view").classList.contains("active")) renderListSelectBar(shown);
}

function renderShelfView() {
  const search = foldText($("#search").value.trim());
  const searchIsbn = search.replace(/\D/g, "");
  const shelf = updateShelfFilterControls();
  const filtered = books.filter((book) => {
    const text = foldText(`${book.title} ${book.author || ""} ${book.isbn || ""}`);
    const isbn = String(book.isbn || "").replace(/\D/g, "");
    const matchesSearch = !search || text.includes(search) || (searchIsbn.length >= 10 && isbn.includes(searchIsbn));
    // A search looks in the whole library: the field says so, and a book on another shelf used to look missing.
    return matchesSearch && (search ? true : shelf.matches(book));
  });
  filtered.sort((left, right) => bookActivityTime(right) - bookActivityTime(left));
  const shown = sortShelfBooks(filtered);
  renderShelfTools(shown);
  const infoCache = readMartinusInfoCache();
  $("#result-count").textContent = `${filtered.length} ${filtered.length === 1 ? "kniha" : filtered.length > 1 && filtered.length < 5 ? "knihy" : "kníh"}`;
  $("#shelf-view").classList.toggle("is-searching", Boolean(search));
  $("#search-scope").hidden = !search;
  $("#book-grid").innerHTML = shown.length ? shown.map((book) => {
    const cover = book.cover ? `<img src="${book.cover}" alt="Obálka knihy ${escapeHtml(book.title)}" loading="lazy" decoding="async">` :
      `<div class="cover-placeholder"><span>${escapeHtml(book.title)}</span><small>${escapeHtml(book.author || "TyCitaj")}</small></div>`;
    const extra = book.status === "Čaká na vydanie" ? daysUntil(book.releaseDate) : loanShortLabel(book) || ownershipText(book);
    const pc = progress(book);
    const statusClass = bookStatusClass(book.status);
    const completed = book.status === "Prečítané";
    const completedTime = completed ? bookCompletedTime(book) : 0;
    const completedDate = completedTime ? formatCompletedDate(new Date(completedTime).toISOString()) : "";
    const progressLabel = completed ?
      (completedDate ? `<small class="card-progress-label">Dočítané ${escapeHtml(completedDate)}</small>` : "") :
      book.status === "Čítam" && Number(book.totalPages) > 0 ?
        `<small class="card-progress-label">Strana ${escapeHtml(book.currentPage || 0)} z ${escapeHtml(book.totalPages)} (${pc} %)</small>` : "";
    const open = listSelect ?
      `<button class="book-card-open" type="button" data-select-book="${escapeHtml(book.id)}" aria-pressed="${listSelect.has(book.id)}" aria-label="${escapeHtml(`Označiť knihu ${book.title}`)}"></button><span class="book-list-check" aria-hidden="true"></span>` :
      `<button class="book-card-open" type="button" data-book-details="${escapeHtml(book.id)}" aria-label="Zobraziť podrobnosti knihy ${escapeHtml(book.title)}" aria-haspopup="dialog"></button>`;
    return `<article class="book-card${statusClass ? ` book-card-${statusClass}` : ""}${listSelect && listSelect.has(book.id) ? " is-selected" : ""}">
          <div class="cover">
            ${cover}
            <span class="badge">${escapeHtml(book.format || "Mäkká väzba")}</span>
            <div class="card-actions">
              <button class="edit-action" type="button" data-edit="${escapeHtml(book.id)}" title="Upraviť knihu" aria-label="Upraviť knihu ${escapeHtml(book.title)}">✎</button>
              ${ratingSourceButton(book, infoCache)}
            </div>
          </div>
          <div class="card-body">
            <div class="card-heading"><h3 class="book-title" title="${escapeHtml(book.title)}">${escapeHtml(book.title)}</h3></div>
            <div class="book-author">${escapeHtml(book.author || "Neznámy autor")}</div>
            <div class="card-meta">${statusBadge(book.status)}<span>${escapeHtml(extra || "")}</span></div>
            ${cardRatingMarkup(book, infoCache)}
            <div class="card-progress${completed ? " is-complete" : ""}" role="progressbar" aria-label="Pokrok v čítaní: ${escapeHtml(book.title)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pc}"><span style="width:${pc}%"></span></div>
            ${progressLabel}
          </div>
          ${open}
        </article>`;
  }).join("") : shelf.shelf && shelf.shelf.kind === "tag" && !search ? `<div class="empty shelf-empty"><strong>Polička je zatiaľ prázdna</strong><span>Vyber knihy, ktoré už máš, alebo pridaj novú cez odkaz či ISBN.</span><div class="shelf-empty-actions"><button class="button primary" type="button" data-empty-pick>Vybrať z mojich kníh</button><button class="button" type="button" data-empty-link>Pridať cez odkaz alebo ISBN</button></div></div>` : `<div class="empty"><strong>${books.length ? "Nenašli sa žiadne knihy." : "Tvoja polička čaká na prvú knihu."}</strong>${books.length ? "Skús upraviť filtre alebo hľadaný výraz." : "Pridaj knihu a začni si budovať svoju knižnicu."}</div>`;
  // Books are picked by their covers; the 3D shelf comes back when the picking ends.
  const spineView = shelfSpineView() && !listSelect;
  $("#book-grid").classList.toggle("is-selecting", Boolean(listSelect));
  $("#book-grid").classList.toggle("is-spines", spineView && shown.length > 0);
  if (spineView && shown.length) $("#book-grid").innerHTML = renderSpineShelf(shown);
}

function renderListView() {
  const read = books.filter((book) => book.status === "Prečítané").length;
  const owned = books.filter((book) => book.ownership === "Vlastním").length;
  const minutes = books.reduce((total, book) => total + (book.sessions || []).reduce((sum, session) => sum + (Number(session.minutes) || 0), 0), 0);
  $("#stats").innerHTML = [
    ["V knižnici", books.length, "kníh"],
    ["Prečítané", read, "kníh"],
    ["Vlastním", owned, "kníh"],
    ["Prečítaný čas", minutes < 60 ? minutes : `${Math.floor(minutes / 60)}h ${minutes % 60}m`, minutes < 60 ? "minút" : ""]
  ].map(([label, value, unit]) => `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value">${value}<small>${unit}</small></div></div>`).join("");

  const bookCount = books.length === 1 ? "1 kniha" : books.length > 1 && books.length < 5 ? `${books.length} knihy` : `${books.length} kníh`;
  renderListFilterOptions();
  const listBooks = filteredListBooks();
  renderListSelectBar(listBooks);
  $("#list-count").textContent = listBooks.length === books.length ? `${bookCount} v tvojej zbierke.` : `${listBooks.length} z ${books.length} kníh podľa filtrov.`;
  $("#book-list").innerHTML = listBooks.length ? listBooks.map((book) => {
    const cover = book.cover ? `<img src="${escapeHtml(book.cover)}" alt="" loading="lazy" decoding="async">` :
      `<span class="book-list-cover-placeholder" aria-hidden="true">${escapeHtml(book.title.trim().slice(0, 1).toLocaleUpperCase("sk") || "✦")}</span>`;
    const completed = book.status === "Prečítané";
    const completedDate = completed ? formatCompletedDate(book.completedAt) : "";
    const detail = completed ? `${completedDate ? `Prečítaná ${completedDate}` : "Dokončené"}${Number(book.totalPages) > 0 ? ` · ${progress(book)} %` : ""}` :
      book.status === "Čítam" && Number(book.totalPages) > 0 ? `Strana ${book.currentPage || 0} z ${book.totalPages} (${progress(book)} %)` :
        book.status === "Čaká na vydanie" ? daysUntil(book.releaseDate) :
          book.totalPages ? `${book.totalPages} strán` : "";
    const listStatusClass = completed ? "is-read" : book.status === "Čítam" ? "is-reading" : "";
    const listProgress = book.status === "Čítam" && book.totalPages ?
      `<div class="book-list-progress" role="progressbar" aria-label="Pokrok v čítaní: ${escapeHtml(book.title)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress(book)}"><span style="width:${progress(book)}%"></span></div>` : "";
    return `<article class="book-list-card${listStatusClass ? ` ${listStatusClass}` : ""}${listSelect && listSelect.has(book.id) ? " is-selected" : ""}"><div class="book-list-cover">${cover}</div><div class="book-list-copy"><h3>${escapeHtml(book.title)}</h3><p>${escapeHtml(book.author || "Neznámy autor")}</p><div class="book-list-meta">${statusBadge(book.status)}${loanTag(book)}${detail ? `<small class="book-list-detail">${escapeHtml(detail)}</small>` : ""}</div>${listProgress}</div>${listSelect ?
          `<button class="book-list-open" type="button" data-select-book="${escapeHtml(book.id)}" aria-label="${escapeHtml(`Označiť knihu ${book.title}`)}"></button><span class="book-list-check" aria-hidden="true"></span>` :
          `<button class="book-list-open" type="button" data-book-details="${escapeHtml(book.id)}" aria-label="Zobraziť podrobnosti knihy ${escapeHtml(book.title)}" aria-haspopup="dialog"></button><button class="book-list-edit" type="button" data-edit="${escapeHtml(book.id)}" title="Upraviť knihu" aria-label="Upraviť knihu ${escapeHtml(book.title)}">✎</button>`}</article>`;
  }).join("") : `<div class="book-list-empty"><strong>${books.length ? "Filtrom nevyhovuje žiadna kniha." : "Zatiaľ tu nie sú žiadne knihy."}</strong>${books.length ? "Skús filtre upraviť alebo zrušiť." : "Pridaj prvý príbeh a nájdeš ho tu."}</div>`;
}

function renderStatsView() {
  renderReaderLevel();
  renderReadingStats();
}

export async function loadBooks() {
  if (driveMode && localLibrary) {
    setLocalBooks(localLibrary.books);
    return;
  }
  const email = currentAccount && currentAccount.email;
  if (email && offlineStorageAvailable) {
    const pending = await getPendingChanges(email);
    if (pending.length) {
      const cachedBooks = await readOfflineBooks(email);
      if (cachedBooks) {
        setLocalBooks(cachedBooks);
        await updateSyncStatus();
        return;
      }
    }
  }

  let remoteBooks;
  try {
    remoteBooks = await api("/api/books");
  } catch (error) {
    const cachedBooks = email && offlineStorageAvailable ? await readOfflineBooks(email) : null;
    if (!cachedBooks) throw error;
    setLocalBooks(cachedBooks);
    await updateSyncStatus();
    return;
  }

  setLocalBooks(remoteBooks);
  if (!shelvesLoaded) void loadShelves();
  if (email && offlineStorageAvailable) {
    try {
      await cacheOfflineValue(offlineCacheKey("books", email), remoteBooks);
    } catch {
      renderSyncBanner("Offline úložisko nie je dostupné; aplikácia funguje iba online.", "error", false, false);
    }
  }
  await updateSyncStatus();
}
