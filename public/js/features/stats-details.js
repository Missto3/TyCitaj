// Detail dialogs of the statistics: what is behind a number, a genre or an author.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { openBookDetails, render } from "../core/actions.js";
import { bookActivityTime, bookCompletedTime, bookGenres } from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { statsDetailData, statsDetailDialog } from "../core/elements.js";
import { formatBookCount, formatReadingDuration } from "../core/format.js";
import { translateUi, uiLocale } from "../core/i18n.js";
import { books } from "../core/state.js";
import { listFilters, setListFilters } from "./book-list.js";
import { statsPeriodLabel } from "./stats.js";

function openStatsDetail(key) {
  if (!statsDetailData) return;
  const { period, sessions, completedList, unrecorded } = statsDetailData;
  const periodLabel = statsPeriodLabel(period);
  const formatDate = (time) => new Date(time).toLocaleDateString(uiLocale(), { day: "numeric", month: "short", year: "numeric" });
  const perBook = new Map();
  const perDay = new Map();
  for (const entry of sessions) {
    const bookTotals = perBook.get(entry.book.id) || { book: entry.book, minutes: 0, pages: 0, pageMinutes: 0, count: 0 };
    bookTotals.minutes += entry.minutes;
    bookTotals.pages += entry.pagesRead;
    if (entry.hasPageRange) bookTotals.pageMinutes += entry.minutes;
    bookTotals.count += 1;
    perBook.set(entry.book.id, bookTotals);
    const day = new Date(entry.date.getFullYear(), entry.date.getMonth(), entry.date.getDate()).getTime();
    const dayTotals = perDay.get(day) || { day, minutes: 0, pages: 0, titles: new Set() };
    dayTotals.minutes += entry.minutes;
    dayTotals.pages += entry.pagesRead;
    dayTotals.titles.add(entry.book.title);
    perDay.set(day, dayTotals);
  }
  const bookRows = [...perBook.values()];
  const dayRows = [...perDay.values()];
  const totalMinutes = bookRows.reduce((total, row) => total + row.minutes, 0);
  const row = ({ title, subtitle, value, share, bookId }) => {
    const bar = Number.isFinite(share) ? `<span class="stats-detail-bar"><span style="width:${Math.max(2, Math.min(100, Math.round(share * 100)))}%"></span></span>` : "";
    const content = `<span class="stats-detail-row-copy"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(subtitle)}</small></span><span class="stats-detail-row-value">${escapeHtml(value)}</span>${bar}`;
    return bookId ?
      `<button class="stats-detail-row" type="button" data-stats-book="${escapeHtml(bookId)}">${content}</button>` :
      `<div class="stats-detail-row">${content}</div>`;
  };
  const dayRow = (entry, maxMinutes) => row({
    title: formatDate(entry.day),
    subtitle: `${[...entry.titles].join(", ")}${entry.pages ? ` · ${entry.pages} strán` : ""}`,
    value: formatReadingDuration(entry.minutes),
    share: maxMinutes ? entry.minutes / maxMinutes : NaN
  });
  let title = "";
  let summary = "";
  let rows = [];
  let empty = "V tomto období zatiaľ nie sú žiadne čítacie záznamy.";

  if (key === "books") {
    title = "Prečítané knihy";
    summary = `Dočítané: <strong>${formatBookCount(completedList.length)}</strong>.`;
    empty = "V tomto období zatiaľ nie je dočítaná žiadna kniha.";
    rows = completedList.map((book) => {
      const completedTime = bookCompletedTime(book);
      return row({
        title: book.title,
        subtitle: `${book.author || "Neznámy autor"}${Number(book.totalPages) > 0 ? ` · ${book.totalPages} strán` : ""}`,
        value: completedTime ? formatDate(completedTime) : "dátum neznámy",
        bookId: book.id
      });
    });
  } else if (key === "pages") {
    title = "Prečítané strany";
    const pageRows = new Map(bookRows.map((entry) => [entry.book.id, { ...entry }]));
    for (const { book, pages } of unrecorded) {
      const entry = pageRows.get(book.id) || { book, pages: 0, count: 0 };
      entry.pages += pages;
      pageRows.set(book.id, entry);
    }
    const totalPages = [...pageRows.values()].reduce((total, entry) => total + entry.pages, 0);
    summary = `Spolu <strong>${totalPages} strán</strong>. Dočítaná kniha sa počíta celá, aj keď k nej nie sú všetky záznamy.`;
    const maxPages = Math.max(0, ...[...pageRows.values()].map((entry) => entry.pages));
    rows = [...pageRows.values()].filter((entry) => entry.pages > 0).sort((left, right) => right.pages - left.pages).map((entry) => row({
      title: entry.book.title,
      subtitle: `${entry.book.author || "Neznámy autor"} · ${entry.count} záznamov`,
      value: `${entry.pages} strán`,
      share: maxPages ? entry.pages / maxPages : NaN,
      bookId: entry.book.id
    }));
    empty = "V tomto období nie sú záznamy so začiatočnou aj koncovou stranou.";
  } else if (key === "time") {
    title = "Čas s knihou";
    summary = `Spolu <strong>${formatReadingDuration(totalMinutes)}</strong> v ${sessions.length} záznamoch. Takto sa čas rozdelil medzi knihy:`;
    const maxMinutes = Math.max(0, ...bookRows.map((entry) => entry.minutes));
    rows = bookRows.sort((left, right) => right.minutes - left.minutes).map((entry) => row({
      title: entry.book.title,
      subtitle: `${entry.count} záznamov · ${totalMinutes ? Math.round((entry.minutes / totalMinutes) * 100) : 0} % času`,
      value: formatReadingDuration(entry.minutes),
      share: maxMinutes ? entry.minutes / maxMinutes : NaN,
      bookId: entry.book.id
    }));
  } else if (key === "pace") {
    title = "Tempo čítania";
    summary = "Strany za hodinu pri jednotlivých knihách. Počítajú sa len záznamy so známym rozsahom strán.";
    const paceRows = bookRows.filter((entry) => entry.pageMinutes > 0 && entry.pages > 0)
      .map((entry) => ({ ...entry, pace: Math.round((entry.pages * 60) / entry.pageMinutes) }))
      .sort((left, right) => right.pace - left.pace);
    const maxPace = Math.max(0, ...paceRows.map((entry) => entry.pace));
    rows = paceRows.map((entry) => row({
      title: entry.book.title,
      subtitle: `${entry.pages} strán za ${formatReadingDuration(entry.pageMinutes)}`,
      value: `${entry.pace} str./h`,
      share: maxPace ? entry.pace / maxPace : NaN,
      bookId: entry.book.id
    }));
    empty = "V tomto období nie sú záznamy so začiatočnou aj koncovou stranou.";
  } else if (key === "days") {
    title = "Čitateľské dni";
    summary = `Dni s čítaním: <strong>${dayRows.length}</strong>. Zoradené od najnovšieho.`;
    const maxMinutes = Math.max(0, ...dayRows.map((entry) => entry.minutes));
    rows = dayRows.sort((left, right) => right.day - left.day).map((entry) => dayRow(entry, maxMinutes));
  } else if (key === "average") {
    title = "Priemer na deň";
    const average = dayRows.length ? Math.round(totalMinutes / dayRows.length) : 0;
    summary = `Priemerne <strong>${formatReadingDuration(average)}</strong> v dňoch, keď sa čítalo. Dni sú zoradené od najdlhšieho čítania.`;
    const maxMinutes = Math.max(0, ...dayRows.map((entry) => entry.minutes));
    rows = dayRows.sort((left, right) => right.minutes - left.minutes).map((entry) => dayRow(entry, maxMinutes));
  } else {
    return;
  }

  $("#stats-detail-period").textContent = periodLabel;
  $("#stats-detail-title").textContent = title;
  $("#stats-detail-content").innerHTML = rows.length ?
    `<p class="stats-detail-summary">${summary}</p><div class="stats-detail-list">${rows.join("")}</div>` :
    `<p class="stats-detail-empty">${escapeHtml(empty)}</p>`;
  $("#stats-detail-content").scrollTop = 0;
  if (!statsDetailDialog.open) statsDetailDialog.showModal();
}

function openRankDetail(kind, key) {
  if (!statsDetailData) return;
  const belongs = (book) => kind === "genre" ? bookGenres(book).includes(key) : book.author === key;
  const matches = (statsDetailData.touched || []).filter(belongs).sort((left, right) => bookActivityTime(right) - bookActivityTime(left));
  const inLibrary = books.filter(belongs).length;
  const periodLabel = statsPeriodLabel(statsDetailData.period);
  $("#stats-detail-period").textContent = `${kind === "genre" ? "Žáner" : "Autor"} · ${periodLabel}`;
  $("#stats-detail-title").textContent = key;
  const rows = matches.map((book) =>
    `<button class="stats-detail-row" type="button" data-stats-book="${escapeHtml(book.id)}"><span class="stats-detail-row-copy"><strong>${escapeHtml(book.title)}</strong><small>${escapeHtml(kind === "genre" ? book.author || "Neznámy autor" : bookGenres(book).map(translateUi).join(", ") || "Bez žánru")}</small></span><span class="stats-detail-row-value">${escapeHtml(book.status)}</span></button>`
  ).join("");
  $("#stats-detail-content").innerHTML =
    `<p class="stats-detail-summary">Čítané alebo dočítané v období <strong>${escapeHtml(periodLabel)}</strong>: ${escapeHtml(formatBookCount(matches.length))}.</p><div class="stats-detail-list">${rows}</div><button class="button stats-detail-all" type="button" data-rank-all="${kind}" data-rank-key="${escapeHtml(key)}">Zobraziť všetky v knižnici (${inLibrary})</button>`;
  $("#stats-detail-content").scrollTop = 0;
  if (!statsDetailDialog.open) statsDetailDialog.showModal();
}

const openRankFromClick = (event) => {
  const rank = event.target.closest("[data-rank-kind]");
  if (rank) openRankDetail(rank.dataset.rankKind, rank.dataset.rankKey);
};

export const showLibraryFiltered = (kind, key) => {
  setListFilters({ search: kind === "author" ? key : "", status: "", genre: kind === "genre" ? key : "", ownership: "", format: "", sort: listFilters.sort });
  $("#list-search").value = listFilters.search;
  document.querySelector('.nav button[data-view="list"]').click();
  render();
};

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupStatsDetails() {
  $("#stats-genres").addEventListener("click", openRankFromClick);

  $("#stats-authors").addEventListener("click", openRankFromClick);

  statsDetailDialog.addEventListener("click", (event) => {
    const all = event.target.closest("[data-rank-all]");
    if (!all) return;
    statsDetailDialog.close();
    showLibraryFiltered(all.dataset.rankAll, all.dataset.rankKey);
  });

  $("#reading-stats-grid").addEventListener("click", (event) => {
    const card = event.target.closest("[data-stat-detail]");
    if (card) openStatsDetail(card.dataset.statDetail);
  });

  $("#stats-detail-close").addEventListener("click", () => statsDetailDialog.close());

  statsDetailDialog.addEventListener("click", (event) => {
    if (event.target === statsDetailDialog) return statsDetailDialog.close();
    const bookRow = event.target.closest("[data-stats-book]");
    if (!bookRow) return;
    const book = books.find((item) => item.id === bookRow.dataset.statsBook);
    if (!book) return;
    statsDetailDialog.close();
    openBookDetails(book);
  });
}
