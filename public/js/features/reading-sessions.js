// Manual reading entries: add, edit, delete.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { writeAccountSetting } from "../core/account-settings.js";
import { loadBooks } from "../core/actions.js";
import { api } from "../core/api.js";
import { timerBookCover } from "../core/book-markup.js";
import { askConfirm } from "../core/dialogs.js";
import { $, escapeHtml } from "../core/dom.js";
import { closeDropdowns, readDuration, setDuration, syncDropdown } from "../core/dropdown.js";
import { readingSessionDialog, readingSessionForm } from "../core/elements.js";
import { dateFieldValue, todayKey } from "../core/format.js";
import {
  books, editingSession, readingHistoryVisible, selectedBookId, setEditingSession, setReadingHistoryVisible, timer
} from "../core/state.js";
import { readAccountSetting } from "../core/synced-settings.js";
import { showToast } from "../core/toast.js";
import { burstConfetti, celebrateFinishedBook, celebrateStreak } from "./celebration.js";
import { askEndPage } from "./end-page.js";
import { askBookRating } from "./reading-rewards.js";
import { getReadingStreaks } from "./reading-streaks.js";
import { renderReadingStats } from "./stats.js";

function getRecordedReadingPage(book) {
  return (book && book.sessions || []).reduce((highest, session) => {
    const page = Number(session.page);
    return Number.isInteger(page) && page >= 0 ? Math.max(highest, page) : highest;
  }, Math.max(0, Number.parseInt(book && book.currentPage, 10) || 0));
}

function updateReadingSessionPageLimit() {
  const book = books.find((item) => item.id === $("#reading-session-book").value);
  const endPage = $("#reading-session-end-page");
  if (book && Number(book.totalPages) > 0) endPage.max = String(book.totalPages);
  else endPage.removeAttribute("max");
  if (!editingSession) $("#reading-session-start-page").value = String(getRecordedReadingPage(book));
  const startText = $("#reading-session-start-page").value;
  $("#reading-session-from").textContent = startText === "" ? "" : `od strany ${startText}`;
  const slider = $("#reading-session-slider");
  const sliderTotal = book && Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  slider.hidden = !sliderTotal;
  if (sliderTotal) {
    const sliderStart = Math.min(sliderTotal, Math.max(0, Number.parseInt(startText, 10) || 0));
    slider.min = String(sliderStart);
    slider.max = String(sliderTotal);
    slider.value = String(Math.max(sliderStart, Number.parseInt(endPage.value, 10) || sliderStart));
  }
  const hint = $("#reading-session-hint");
  const total = book && Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  endPage.placeholder = total ? `najviac ${total}` : "";
  $("#reading-session-cover").innerHTML = timerBookCover(book);
  $("#reading-session-total").textContent = total ? `/ ${total}` : "";
  hint.hidden = !book;
  if (book) {
    hint.textContent = total ?
      `Kniha má ${total} strán. Naposledy zapísaná strana: ${getRecordedReadingPage(book)}.` :
      `Počet strán knihy nie je vyplnený. Naposledy zapísaná strana: ${getRecordedReadingPage(book)}.`;
  }
}

export function openReadingSession(bookId = "", sessionIndex = null) {
  setEditingSession(Number.isInteger(sessionIndex) ? { bookId, index: sessionIndex } : null);
  const book = books.find((item) => item.id === (editingSession ? editingSession.bookId : bookId));
  const session = book && editingSession ? (book.sessions || [])[editingSession.index] : null;
  if (editingSession && !session) {
    setEditingSession(null);
    return showToast("Tento záznam sa už nenašiel.");
  }

  const options = [...books].sort((left, right) => left.title.localeCompare(right.title, "sk"));
  $("#reading-session-book").innerHTML = options.map((item) =>
    `<option value="${escapeHtml(item.id)}">${escapeHtml(item.title)}</option>`
  ).join("");
  const preferredBookId = bookId || timer.bookId || selectedBookId;
  const availableBookId = options.some((item) => item.id === preferredBookId) ? preferredBookId :
    options.some((item) => item.id === selectedBookId) ? selectedBookId : (options[0] && options[0].id) || "";
  $("#reading-session-book").value = availableBookId;
  $("#reading-session-book").disabled = Boolean(editingSession);
  $("#reading-session-title").textContent = editingSession ? "Upraviť čítanie" : "Doplniť čítanie";
  $("#reading-session-form button[type='submit']").textContent = editingSession ? "Uložiť zmeny" : "Uložiť čítanie";
  $("#reading-session-delete").hidden = !editingSession;
  $("#reading-session-date").value = dateFieldValue(session && session.date);
  setDuration("reading-session", session ? Number(session.minutes) || 0 : 0);
  $("#reading-session-start-page").value = session && session.startPage !== undefined ? session.startPage : "";
  $("#reading-session-end-page").value = session && session.page !== undefined ? session.page : "";
  updateReadingSessionPageLimit();
  syncDropdown($("#reading-session-book"));
  readingSessionDialog.showModal();
}

async function saveReadingSession(event) {
  event.preventDefault();
  const book = books.find((item) => item.id === $("#reading-session-book").value);
  if (!book) return showToast("Vyber knihu.");
  const minutes = readDuration("reading-session");
  if (!Number.isInteger(minutes) || minutes < 1) return showToast("Zadaj, ako dlho sa čítalo.");
  const startValue = $("#reading-session-start-page").value;
  const endValue = $("#reading-session-end-page").value;
  let hasPageRange = Boolean(endValue) && startValue !== "";
  let startPage = hasPageRange ? Number.parseInt(startValue, 10) : null;
  let endPage = endValue ? Number.parseInt(endValue, 10) : null;
  let wholeBook = false;
  if (endValue && (!Number.isInteger(endPage) || endPage < 0) ||
      hasPageRange && (!Number.isInteger(startPage) || endPage < startPage)) {
    return showToast("Koncová strana musí byť rovnaká alebo vyššia než začiatočná.");
  }
  if (endValue && Number(book.totalPages) > 0 && endPage > Number(book.totalPages)) {
    return showToast(`Kniha má iba ${book.totalPages} strán.`);
  }
  if (startValue !== "" && !editingSession) {
    const recordedPage = getRecordedReadingPage(book);
    if (Number.parseInt(startValue, 10) < recordedPage) {
      return showToast(
        `Pokrok v tejto knihe je už zaznamenaný po strane ${recordedPage}. Začni od tejto strany alebo uprav predchádzajúci záznam.`
      );
    }
  }

  const selectedDate = new Date(`${$("#reading-session-date").value}T12:00:00`);
  if (!Number.isFinite(selectedDate.getTime())) return showToast("Zadaj platný dátum čítania.");
  // Without an end page, or with the same page, progress does not move: a page or a finished book is required.
  if (!editingSession && (!endValue || (hasPageRange && endPage === startPage))) {
    const start = startValue === "" ? getRecordedReadingPage(book) : Number.parseInt(startValue, 10) || 0;
    const answer = await askEndPage({ book, start });
    if (!answer) return;
    startPage = start;
    endPage = answer.page;
    hasPageRange = true;
    wholeBook = answer.finished;
  }
  const session = {
    date: selectedDate.toISOString(),
    minutes,
    page: endPage === null ? Number(book.currentPage) || 0 : endPage
  };
  if (hasPageRange) session.startPage = startPage;

  const sessions = [...(book.sessions || [])];
  if (editingSession) {
    if (editingSession.bookId !== book.id || editingSession.index >= sessions.length) {
      return showToast("Tento záznam sa už nenašiel.");
    }
    sessions[editingSession.index] = session;
  } else {
    sessions.push(session);
  }
  const currentPage = hasPageRange ? Math.max(Number(book.currentPage) || 0, endPage) : Number(book.currentPage) || 0;
  const isEditing = Boolean(editingSession);
  // The last page of the book means finished: the status switches by itself.
  const finished = (wholeBook || hasPageRange && Number(book.totalPages) > 0 && endPage >= Number(book.totalPages)) && book.status !== "Prečítané";
  // A recorded part of a book means the book is being read. A paused or unfinished book is switched only by a new entry;
  // editing an old entry leaves it alone.
  const startsReading = !finished && currentPage > 0 && (
    ["Chcem čítať", "Čaká na vydanie"].includes(book.status) ||
    !isEditing && ["Pozastavené", "Nedočítané"].includes(book.status));
  const finishedFields = finished ? { status: "Prečítané", completedAt: session.date } :
    startsReading ? { status: "Čítam" } : {};
  const submit = $("#reading-session-form button[type='submit']");
  submit.disabled = true;
  submit.setAttribute("aria-busy", "true");
  const streakBefore = getReadingStreaks();
  try {
    await api(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...book, sessions, currentPage, ...finishedFields })
    });
    readingSessionDialog.close();
    await loadBooks();
    const savedText = finished ? `Dočítané! „${book.title}“ je medzi prečítanými.` :
      startsReading ? `Záznam bol uložený. „${book.title}“ je teraz medzi rozčítanými.` :
      isEditing ? "Záznam bol upravený." : "Záznam bol pridaný.";
    // Reward: a finished book or a longer reading streak is celebrated on the full screen.
    const streakAfter = isEditing ? { current: 0, longest: 0 } : getReadingStreaks();
    const streakGrew = !isEditing && streakAfter.current > streakBefore.current && readAccountSetting("tycitaj-day-finished") !== todayKey();
    if (streakGrew) writeAccountSetting("tycitaj-day-finished", todayKey());
    if (finished) {
      celebrateFinishedBook(book, streakGrew ? streakAfter.current : 0);
      void askBookRating(book.id);
    } else if (streakGrew && streakAfter.current === 1) {
      burstConfetti();
      showToast(savedText, "ok");
    } else if (streakGrew) {
      celebrateStreak(streakAfter.current, streakAfter.current > streakBefore.longest && streakBefore.longest >= 2);
    } else {
      showToast(savedText, "ok");
    }
  } catch (error) {
    showToast(`Záznam čítania sa nepodarilo uložiť: ${error.message}`);
  } finally {
    submit.disabled = false;
    submit.removeAttribute("aria-busy");
  }
}

// Deleting an entry made by mistake: the page and the status of the book go back by the remaining entries.
async function deleteReadingSession() {
  if (!editingSession) return;
  const book = books.find((item) => item.id === editingSession.bookId);
  const removed = book && (book.sessions || [])[editingSession.index];
  if (!removed) return showToast("Tento záznam sa už nenašiel.");
  const confirmed = await askConfirm({
    title: "Vymazať záznam?",
    message: `Záznam čítania knihy „${book.title}“ sa natrvalo vymaže. Strana a stav knihy sa vrátia podľa ostatných záznamov.`,
    confirmLabel: "Vymazať"
  });
  if (!confirmed) return;
  const sessions = (book.sessions || []).filter((_, index) => index !== editingSession.index);
  const pageOf = (session) => {
    const page = Number(session && session.page);
    return Number.isInteger(page) && page >= 0 ? page : 0;
  };
  const remainingPage = sessions.reduce((highest, session) => Math.max(highest, pageOf(session)), 0);
  let currentPage = Number(book.currentPage) || 0;
  // The page goes back only when the deleted entry was the one that set it.
  if (pageOf(removed) >= currentPage) currentPage = remainingPage;
  const total = Number(book.totalPages) || 0;
  const changes = { sessions, currentPage };
  if (book.status === "Prečítané" && total > 0 && currentPage < total &&
      (pageOf(removed) >= total || book.completedAt === removed.date)) {
    changes.status = currentPage > 0 ? "Čítam" : "Chcem čítať";
    changes.completedAt = "";
  } else if (book.status === "Čítam" && !sessions.length && currentPage === 0) {
    changes.status = "Chcem čítať";
  }
  const button = $("#reading-session-delete");
  button.disabled = true;
  try {
    await api(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...book, ...changes })
    });
    readingSessionDialog.close();
    await loadBooks();
    showToast(changes.status ? `Záznam bol vymazaný. „${book.title}“ je teraz v stave ${changes.status}.` : "Záznam bol vymazaný.", "ok");
  } catch (error) {
    showToast(`Záznam sa nepodarilo vymazať: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupReadingSessions() {
  document.querySelectorAll("[data-open-reading-session]").forEach((button) => button.addEventListener("click", () => {
    if (!books.length) return showToast("Najprv pridaj knihu do knižnice.");
    openReadingSession(timer.bookId || selectedBookId);
  }));

  $("#reading-session-close").addEventListener("click", () => readingSessionDialog.close());

  $("#reading-session-cancel").addEventListener("click", () => readingSessionDialog.close());

  $("#reading-session-delete").addEventListener("click", deleteReadingSession);

  readingSessionDialog.addEventListener("close", () => {
    closeDropdowns();
    setEditingSession(null);
    $("#reading-session-book").disabled = false;
  });

  $("#reading-session-book").addEventListener("change", updateReadingSessionPageLimit);

  readingSessionForm.addEventListener("submit", saveReadingSession);

  $("#reading-history").addEventListener("click", (event) => {
    if (event.target.closest("#toggle-reading-history")) {
      setReadingHistoryVisible(readingHistoryVisible + (10));
      renderReadingStats();
      return;
    }
    const edit = event.target.closest("[data-edit-reading-session]");
    if (!edit) return;
    openReadingSession(edit.dataset.editReadingSession, Number.parseInt(edit.dataset.sessionIndex, 10));
  });

  document.querySelectorAll("[data-session-minutes]").forEach((chip) => chip.addEventListener("click", () => {
    setDuration("reading-session", Number(chip.dataset.sessionMinutes));
  }));

  $("#reading-session-slider").addEventListener("input", () => { $("#reading-session-end-page").value = $("#reading-session-slider").value; });

  $("#reading-session-end-page").addEventListener("input", () => {
    const slider = $("#reading-session-slider");
    const value = Number.parseInt($("#reading-session-end-page").value, 10);
    if (Number.isInteger(value)) slider.value = String(Math.max(Number(slider.min), Math.min(Number(slider.max), value)));
  });

  $("#reading-history-toggle").addEventListener("click", () => {
    const list = $("#reading-history");
    list.hidden = !list.hidden;
    $("#reading-history-toggle").setAttribute("aria-expanded", String(!list.hidden));
    if (list.hidden && readingHistoryVisible !== 5) {
      setReadingHistoryVisible(5);
      renderReadingStats();
    }
  });
}
