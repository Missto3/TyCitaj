// Book detail dialog.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { uiLocale } from "../core/i18n.js";
import { bookDetailsDialog, dialog } from "../core/elements.js";
import { books, editingId, timer } from "../core/state.js";
import { ARROW_ICON, EDIT_ICON, PAUSE_ICON, PLAY_ICON, PLUS_ICON } from "../core/icons.js";
import { formatReadingDuration } from "../core/format.js";
import { showToast } from "../core/toast.js";
import { askConfirm } from "../core/dialogs.js";
import {
  bookCompletedTime, bookDescription, bookGenres, bookNotes, bookTags, daysUntil, formatCompletedDate, ownershipText, progress,
  sameName, statusBadge
} from "../core/book-model.js";
import { api } from "../core/api.js";
import { loadMartinusInfo, martinusIsbn } from "./catalog-sync.js";
import { loanDay, loanInfo, loanTag, markLoanReturned } from "./loans.js";
import { brandSources, myRatingMarkup, ratingMarkup, saveMyRating } from "./ratings.js";
import { allCustomShelves, selectShelf } from "./shelves.js";
import { listFilters } from "./book-list.js";
import { showLibraryFiltered } from "./stats.js";
import { startReadingBook } from "./reading-timer.js";
import { readingPace, timeLeftLabel } from "./now-reading.js";
import { openReadingSession } from "./reading-sessions.js";
import { openDnfDialog } from "./dnf.js";
import { isMartinusUrl, openBook, setReopenDetailsId } from "./book-form.js";
import { loadBooks, render } from "../app/render.js";
import { showView } from "../app/navigation.js";

export function openBookDetails(book) {
  if (!book) return;
  const sessions = (Array.isArray(book.sessions) ? book.sessions : [])
    .map((session, index) => ({ session, index, date: new Date(session.date) }))
    .sort((left, right) => right.date - left.date);
  const totalMinutes = sessions.reduce((total, item) => total + (Number(item.session.minutes) || 0), 0);
  let trackedPages = 0;
  let pageMinutes = 0;
  for (const { session } of sessions) {
    const hasStart = session.startPage !== undefined && session.startPage !== null && session.startPage !== "";
    const startPage = Number(session.startPage);
    const page = Number(session.page);
    if (hasStart && Number.isFinite(startPage) && Number.isFinite(page) && page > startPage) {
      trackedPages += page - startPage;
      pageMinutes += Number(session.minutes) || 0;
    }
  }
  const bookPace = pageMinutes > 0 ? Math.round((trackedPages * 60) / pageMinutes) : 0;
  const cover = book.cover ?
    `<img src="${escapeHtml(book.cover)}" alt="Obálka knihy ${escapeHtml(book.title)}">` :
    `<span class="book-details-cover-placeholder" aria-hidden="true">${escapeHtml(book.title.trim().slice(0, 1).toLocaleUpperCase("sk") || "✦")}</span>`;
  const completedTime = bookCompletedTime(book);
  const completionDate = completedTime ? formatCompletedDate(new Date(completedTime).toISOString(), "long") : "";
  const createdTime = Date.parse(book.createdAt);
  const total = Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  const page = Number(book.currentPage) || 0;
  const pc = progress(book);
  const details = [
    ["ISBN", book.isbn],
    ["Strany", total ? `${page} / ${total}` : ""],
    ["Dočítaná", completionDate],
    ["Pridaná", Number.isFinite(createdTime) ? new Date(createdTime).toLocaleDateString(uiLocale(), { day: "numeric", month: "long", year: "numeric" }) : ""]
  ].filter(([, value]) => value);

  const timerActive = Boolean(timer.startedAt || timer.elapsed);
  const liveHere = timerActive && timer.bookId === book.id;
  const canRead = book.status === "Čítam" || book.status === "Chcem čítať" || book.status === "Pozastavené" || book.status === "Nedočítané" || liveHere;
  const readLabel = liveHere ? `<span>Otvoriť čítanie</span>${ARROW_ICON}` :
    `${PLAY_ICON}<span>${book.status === "Čítam" ? "Čítať teraz" : book.status === "Pozastavené" || book.status === "Nedočítané" ? "Vrátiť sa ku knihe" : "Začať čítať"}</span>`;
  const tagChips = bookTags(book).map((tag) => `<button class="bd-chip is-tag" type="button" data-tag-shelf="${escapeHtml(tag)}" title="Otvoriť poličku">${escapeHtml(tag)}</button>`).join("");
  const genreChips = (genres) => genres.map((genre) => `<button class="bd-chip is-genre" type="button" data-genre-filter="${escapeHtml(genre)}" title="Zobraziť knihy tohto žánru">${escapeHtml(genre)}</button>`).join("");
  const left = book.status === "Čítam" ? timeLeftLabel(book, page, readingPace(book)) : "";
  const progressMarkup = total && book.status !== "Chcem čítať" && book.status !== "Čaká na vydanie" ?
    `<div class="bd-progress"><div class="bd-progress-bar" role="progressbar" aria-label="Pokrok v čítaní" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pc}"><span style="width:${pc}%"></span></div><div class="bd-progress-copy"><strong>${pc} %</strong><span>${book.status === "Prečítané" ? "dočítané" : `strana ${escapeHtml(page)} z ${escapeHtml(total)}${left ? ` · do konca ${escapeHtml(left)}` : ""}`}</span></div></div>` : "";
  const releaseNote = book.status === "Čaká na vydanie" && book.releaseDate ? `<span class="bd-chip">${escapeHtml(daysUntil(book.releaseDate))}</span>` : "";
  const hasMartinusSource = brandSources && (isMartinusUrl(book.martinusUrl) || Boolean(martinusIsbn(book)));

  const visibleSessions = 5;
  const sessionMarkup = sessions.length ? sessions.map(({ session, index, date }, position) => {
    const dateLabel = Number.isFinite(date.getTime()) ?
      date.toLocaleDateString(uiLocale(), { day: "numeric", month: "short", year: "numeric" }) : "Dátum neznámy";
    const hasStart = session.startPage !== undefined && session.startPage !== null && session.startPage !== "";
    const pageLabel = hasStart ? `Strany ${session.startPage}–${session.page}` :
      session.page !== undefined ? `Strana ${session.page}` : "Strany nezaznamenané";
    return `<div class="book-details-session"${position >= visibleSessions ? " hidden data-extra-session" : ""}><div class="book-details-session-copy"><strong>${escapeHtml(dateLabel)} · ${Number(session.minutes) || 0} min</strong><small>${escapeHtml(pageLabel)}</small></div><button class="button" type="button" data-detail-session-edit="${index}" aria-label="Upraviť čítací záznam z ${escapeHtml(dateLabel)}">Upraviť</button></div>`;
  }).join("") : `<p class="book-details-empty">Zatiaľ tu nie sú uložené čítacie záznamy.</p>`;
  const moreSessions = sessions.length > visibleSessions ?
    `<button class="button bd-more" type="button" data-detail-all-sessions>Zobraziť všetky záznamy (${sessions.length})</button>` : "";

  const description = bookDescription(book);
  const notes = bookNotes(book);
  const linkUrl = /^https:\/\//i.test(book.martinusUrl || "") && (brandSources || !isMartinusUrl(book.martinusUrl)) ? book.martinusUrl : "";
  let linkHost = "";
  try {
    linkHost = linkUrl ? new URL(linkUrl).hostname.replace(/^www\./, "") : "";
  } catch {
    linkHost = "";
  }
  // The Martinus logo is loaded only for accounts with brand sources (the server does not serve it to others).
  const linkMarkup = `<a class="button book-details-martinus" id="book-details-martinus" target="_blank" rel="noopener noreferrer"${linkUrl ? ` href="${escapeHtml(linkUrl)}"` : " hidden"}>${!linkUrl ? "" : isMartinusUrl(linkUrl) ?
        `<img class="martinus-detail-icon" src="/images/martinus-mark.png" alt="" aria-hidden="true">Martinus` : `<span>${escapeHtml(linkHost)}</span>${ARROW_ICON}`}</a>`;
  const fitAnnotationToggle = () => {
    const text = $("#book-details-annotation-text");
    const toggle = content.querySelector("[data-detail-more]");
    if (text && toggle) toggle.hidden = text.scrollHeight <= text.clientHeight + 2;
  };
  const loan = loanInfo(book);
  const loanMeta = loan ? [loan.from ? `požičané ${loanDay(loan.from)}` : "", loan.due ? `vrátiť do ${loanDay(loan.due)}` : "bez termínu vrátenia", loan.dueText].filter(Boolean).join(" · ") : "";
  const loanMarkup = loan ? `<div class="bd-loan${loan.late ? " is-late" : ""}"><strong>${loan.kind === "borrowed" ? "Požičané od" : "Požičané komu"}: ${escapeHtml(loan.who || "neuvedené")}</strong><span class="bd-loan-meta">${escapeHtml(loanMeta)}</span><button class="button" type="button" data-detail-return="${escapeHtml(book.id)}">Označiť ako vrátenú</button></div>` : "";
  const loanHistoryMarkup = (Array.isArray(book.loanHistory) ? book.loanHistory : []).slice().reverse().map((entry) =>
    `<p class="bd-loan-history">${escapeHtml([`${entry.kind === "lent" ? "Požičané komu" : "Požičané od"}: ${entry.who || "neuvedené"}`, entry.from ? `požičané ${loanDay(entry.from)}` : "", entry.returned ? `vrátené ${loanDay(entry.returned)}` : ""].filter(Boolean).join(" · "))}</p>`).join("");
  const loanSection = loanMarkup || loanHistoryMarkup ? `<h3 class="book-details-section-title">Požičanie</h3>${loanMarkup}${loanHistoryMarkup}` : "";
  const dnfReasons = Array.isArray(book.dnfReasons) ? book.dnfReasons : [];
  const dnfPage = Number(book.dnfPage) || page;
  const dnfMeta = [total && dnfPage ? `strana ${dnfPage} z ${total} (${Math.min(100, Math.round((dnfPage / total) * 100))} %)` : dnfPage ? `strana ${dnfPage}` : "",
    book.dnfAt ? formatCompletedDate(book.dnfAt) : ""].filter(Boolean).join(" · ");
  const dnfMarkup = book.status === "Nedočítané" ? `<div class="bd-dnf"><strong>Prečo ostala nedočítaná</strong>${dnfMeta ? `<span class="bd-dnf-meta">${escapeHtml(dnfMeta)}</span>` : ""}<div class="bd-dnf-reasons">${dnfReasons.map((reason) => `<span class="bd-chip">${escapeHtml(reason)}</span>`).join("")}</div>${book.dnfNote ? `<p class="book-details-notes">${escapeHtml(book.dnfNote)}</p>` : ""}<button class="button" type="button" data-detail-dnf="${escapeHtml(book.id)}">${dnfReasons.length || book.dnfNote ? "Upraviť dôvod" : "Doplniť dôvod"}</button></div>` : "";
  // Series: name, volume number and the other volumes from the library. A volume shows only what applies (read, owned), otherwise nothing.
  const seriesName = String(book.series || "").replace(/\s+/g, " ").trim();
  const seriesBooks = seriesName ? books.filter((item) => sameName(String(item.series || "").replace(/\s+/g, " ").trim(), seriesName))
    .sort((left, right) => (Number(left.seriesNumber) || 1e6) - (Number(right.seriesNumber) || 1e6) || left.title.localeCompare(right.title, "sk")) : [];
  const seriesState = (item) => {
    const read = item.status === "Prečítané" ? "Prečítané" : item.status === "Čítam" || item.status === "Pozastavené" ? "Rozčítané" : "";
    const owned = item.ownership === "Vlastním";
    return read && owned ? `${read} · vlastním` : read || (owned ? "Vlastním" : "");
  };
  const seriesSection = seriesName ? `<h3 class="book-details-section-title">Séria</h3><p class="bd-series-name"><span>${escapeHtml(seriesName)}</span>${Number(book.seriesNumber) > 0 ? `<span class="bd-chip">${escapeHtml(`${Number(book.seriesNumber)}. diel`)}</span>` : ""}</p>${seriesBooks.length > 1 ? `<div class="bd-series">${seriesBooks.map((item) =>
        `<button class="bd-series-row${item.id === book.id ? " is-current" : ""}" type="button"${item.id === book.id ? " disabled" : ` data-series-book="${escapeHtml(item.id)}"`}><span class="bd-series-no">${Number(item.seriesNumber) > 0 ? Number(item.seriesNumber) : "–"}</span><span class="bd-series-title">${escapeHtml(item.title)}</span>${seriesState(item) ? `<small>${escapeHtml(seriesState(item))}</small>` : ""}</button>`).join("")}</div>` : ""}` : "";
  $("#book-details-title").textContent = book.title;
  const content = $("#book-details-content");
  content.dataset.bookId = book.id;
  content.innerHTML = `
        <div class="book-details-intro">
          <div class="book-details-cover">${cover}</div>
          <div class="book-details-copy">
            <p class="book-details-author">${escapeHtml(book.author || "Neznámy autor")}</p>
            <div class="book-details-status">${statusBadge(book.status)}<span class="bd-chip">${escapeHtml(book.format || "Mäkká väzba")}</span><span class="bd-chip">${escapeHtml(ownershipText(book))}</span>${loanTag(book, "bd-chip")}${releaseNote}</div>
            <div class="bd-genres" id="book-details-genres">${genreChips(bookGenres(book))}</div>
            ${tagChips ? `<div class="bd-genres bd-tags">${tagChips}</div>` : ""}
            <div class="bd-ratings">${myRatingMarkup(book)}<div class="bd-rating" id="book-details-rating"${hasMartinusSource ? "" : " hidden"}><span class="bd-my-rating-title">Čitatelia na Martinuse</span><span class="bd-rating-note">Hľadám hodnotenie…</span></div></div>
            ${progressMarkup}
          </div>
        </div>
        ${seriesSection}
        ${loanSection}
        <div class="book-details-metrics">
          <div class="book-details-metric"><strong>${escapeHtml(formatReadingDuration(totalMinutes))}</strong><small>čas s knihou</small></div>
          <div class="book-details-metric"><strong>${sessions.length}</strong><small>čítaní</small></div>
          <div class="book-details-metric"><strong>${trackedPages}</strong><small>zapísaných strán</small></div>
          <div class="book-details-metric"><strong>${bookPace ? `${bookPace}` : "—"}</strong><small>strán za hodinu</small></div>
        </div>
        <section class="bd-notes" aria-label="Moje poznámky">
          <h3 class="book-details-section-title">Moje poznámky</h3>${notes ? `<p class="book-details-notes">${escapeHtml(notes)}</p>` : `<p class="book-details-empty">Zatiaľ bez poznámok. Pridáš ich cez „Upraviť“.</p>`}
        </section>
        <div id="book-details-annotation"${description ? "" : " hidden"}>
          <h3 class="book-details-section-title">O knihe</h3>
          <p class="bd-annotation is-collapsed" id="book-details-annotation-text">${escapeHtml(description)}</p>
          <button class="button quiet bd-annotation-toggle" type="button" data-detail-more aria-expanded="false">Zobraziť viac</button>
        </div>
        ${dnfMarkup}
        <h3 class="book-details-section-title">Čítacie záznamy</h3>
        <div class="book-details-sessions">${sessionMarkup}</div>
        ${moreSessions}
        <details class="bd-more-info">
          <summary>Podrobnosti o knihe</summary>
          <dl class="book-details-meta" id="book-details-meta">${details.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>
        </details>
        <div class="bd-actions">
          ${canRead ? `<button class="button primary bd-action-main" type="button" data-detail-read="${escapeHtml(book.id)}">${readLabel}</button>` : ""}
          <button class="button${canRead ? "" : " primary bd-action-main"}" type="button" data-detail-add-session="${escapeHtml(book.id)}">${PLUS_ICON}<span>Zapísať čítanie</span></button>
          ${book.status === "Čítam" && !liveHere ? `<button class="button" type="button" data-detail-pause="${escapeHtml(book.id)}" title="Rozčítaná kniha, ku ktorej sa možno vrátiš">${PAUSE_ICON}<span>Pozastaviť</span></button>` : ""}
          ${(book.status === "Čítam" || book.status === "Pozastavené") && !liveHere ? `<button class="button" type="button" data-detail-dnf="${escapeHtml(book.id)}" title="Kniha, ktorú už nedočítaš"><span>Nedočítam</span></button>` : ""}
          <button class="button" type="button" data-detail-edit="${escapeHtml(book.id)}" aria-label="Upraviť knihu">${EDIT_ICON}<span>Upraviť</span></button>
          ${linkMarkup}
        </div>`;
  content.scrollTop = 0;
  if (!bookDetailsDialog.open) bookDetailsDialog.showModal();
  content.scrollTop = 0;
  fitAnnotationToggle();

  if (!hasMartinusSource) return;
  loadMartinusInfo(book).then((info) => {
    if (content.dataset.bookId !== book.id || !bookDetailsDialog.open) return;
    const ratingBox = $("#book-details-rating");
    if (!ratingBox) return;
    if (info && info.rating) ratingBox.innerHTML = ratingMarkup(info.rating);
    else ratingBox.hidden = true;
    if (info && info.description && !description) {
      $("#book-details-annotation-text").textContent = info.description;
      $("#book-details-annotation").hidden = false;
      fitAnnotationToggle();
    }
    if (info && Array.isArray(info.genres) && info.genres.length && !bookGenres(book).length) {
      $("#book-details-genres").innerHTML = genreChips(info.genres);
    }
    if (info && info.publisher) {
      $("#book-details-meta").insertAdjacentHTML("beforeend", `<div><dt>Vydavateľ</dt><dd>${escapeHtml(info.publisher)}</dd></div>`);
    }
    const link = $("#book-details-martinus");
    if (info && link.hidden && isMartinusUrl(info.url)) {
      link.href = info.url;
      link.hidden = false;
    }
  }).catch((error) => {
    console.warn("Údaje z Martinusu sa nepodarilo načítať.", error);
    const ratingBox = $("#book-details-rating");
    if (ratingBox && content.dataset.bookId === book.id) ratingBox.hidden = true;
  });
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupBookDetails() {
  $("#book-details-close").addEventListener("click", () => bookDetailsDialog.close());

  bookDetailsDialog.addEventListener("click", (event) => {
    if (event.target === bookDetailsDialog) bookDetailsDialog.close();
  });

  $("#book-details-content").addEventListener("click", (event) => {
    const editBook = event.target.closest("[data-detail-edit]");
    if (editBook) {
      const book = books.find((item) => item.id === editBook.dataset.detailEdit);
      bookDetailsDialog.close();
      openBook(book);
      setReopenDetailsId(book ? book.id : "");
      return;
    }
    const addSession = event.target.closest("[data-detail-add-session]");
    if (addSession) {
      bookDetailsDialog.close();
      return openReadingSession(addSession.dataset.detailAddSession);
    }
    const editSession = event.target.closest("[data-detail-session-edit]");
    if (editSession) {
      const detailsBook = books.find((item) => item.id === $("#book-details-content").dataset.bookId);
      if (!detailsBook) return;
      bookDetailsDialog.close();
      return openReadingSession(detailsBook.id, Number.parseInt(editSession.dataset.detailSessionEdit, 10));
    }
  });

  $("#delete-book").addEventListener("click", async () => {
    const book = books.find((item) => item.id === editingId);
    if (!book) return;
    const confirmed = await askConfirm({
      title: "Odstrániť knihu?",
      message: `Kniha „${book.title}“ sa odstráni z knižnice aj so všetkými čítacími záznamami.`,
      confirmLabel: "Odstrániť"
    });
    if (!confirmed) return;
    try {
      await api(`/api/books/${encodeURIComponent(editingId)}`, { method: "DELETE" });
      setReopenDetailsId("");
      dialog.close();
      await loadBooks();
      showToast("Kniha bola odstránená.");
    } catch (error) { showToast(error.message); }
  });

  $("#book-details-content").addEventListener("click", async (event) => {
    const tagShelf = event.target.closest("[data-tag-shelf]");
    if (tagShelf) {
      bookDetailsDialog.close();
      const match = allCustomShelves().find((shelf) => shelf.kind === "tag" && sameName(shelf.name, tagShelf.dataset.tagShelf));
      if (match) {
        selectShelf(match.key);
        showView("shelf");
      } else {
        // A tag without its own shelf: All books with a filter by the tag.
        listFilters.tag = tagShelf.dataset.tagShelf;
        showView("list");
        render();
      }
      return;
    }
    const genre = event.target.closest("[data-genre-filter]");
    if (genre) {
      bookDetailsDialog.close();
      return showLibraryFiltered("genre", genre.dataset.genreFilter);
    }
    const dnf = event.target.closest("[data-detail-dnf]");
    if (dnf) {
      const dnfBook = books.find((item) => item.id === dnf.dataset.detailDnf);
      if (dnfBook) openDnfDialog(dnfBook);
      return;
    }
    const returned = event.target.closest("[data-detail-return]");
    if (!returned) return;
    await markLoanReturned(books.find((item) => item.id === returned.dataset.detailReturn));
  });

  // Jump to another volume of the series straight from the book detail.
  $("#book-details-content").addEventListener("click", (event) => {
    const row = event.target.closest("[data-series-book]");
    const next = row && books.find((book) => book.id === row.dataset.seriesBook);
    if (!next) return;
    openBookDetails(next);
    $("#book-details-content").scrollTop = 0;
  });

  $("#book-details-content").addEventListener("click", (event) => {
    if (!event.target.closest("[data-rating-clear]")) return;
    void saveMyRating($("#book-details-content").dataset.bookId, 0);
  });

  $("#book-details-content").addEventListener("click", async (event) => {
    const pause = event.target.closest("[data-detail-pause]");
    if (!pause) return;
    const book = books.find((item) => item.id === pause.dataset.detailPause);
    if (!book) return;
    pause.disabled = true;
    try {
      await api(`/api/books/${encodeURIComponent(book.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...book, status: "Pozastavené" })
      });
      bookDetailsDialog.close();
      await loadBooks();
      showToast(`„${book.title}“ je odložená. Nájdeš ju v stave „Pozastavené“.`);
    } catch (error) {
      pause.disabled = false;
      showToast(`Knihu sa nepodarilo odložiť: ${error.message}`);
    }
  });

  $("#book-details-content").addEventListener("click", (event) => {
    const read = event.target.closest("[data-detail-read]");
    if (read) {
      bookDetailsDialog.close();
      return startReadingBook(read.dataset.detailRead);
    }
    const more = event.target.closest("[data-detail-more]");
    if (more) {
      const collapsed = $("#book-details-annotation-text").classList.toggle("is-collapsed");
      more.textContent = collapsed ? "Zobraziť viac" : "Zobraziť menej";
      more.setAttribute("aria-expanded", String(!collapsed));
      return;
    }
    const allSessions = event.target.closest("[data-detail-all-sessions]");
    if (allSessions) {
      $("#book-details-content").querySelectorAll("[data-extra-session]").forEach((row) => { row.hidden = false; });
      allSessions.hidden = true;
    }
  });
}
