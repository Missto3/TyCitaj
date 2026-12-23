// Pure helpers over a book record: status, progress, ownership, tags, activity times.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { escapeHtml } from "./dom.js";
import { formatDayCount } from "./format.js";
import { uiLocale } from "./i18n.js";

export const bookTime = (book) => Date.parse(book && book.updatedAt) || 0;

const bookStatusPresentation = new Map([
  ["Chcem čítať", { className: "want", icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v16l-5-3.6L7 20z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>' }],
  ["Čítam", { className: "reading", icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7.5C10 6 7.4 5.6 4 6v12c3.4-.4 6 0 8 1.5 2-1.5 4.6-1.9 8-1.5V6c-3.4-.4-6 0-8 1.5zM12 7.5v12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>' }],
  ["Pozastavené", { className: "paused", icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v12M15 6v12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>' }],
  ["Nedočítané", { className: "dnf", icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.6 5.6l12.8 12.8M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>' }],
  ["Čaká na vydanie", { className: "waiting", icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7.5V12l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>' }],
  ["Prečítané", { className: "read", icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>' }]
]);

export function bookStatusClass(status) {
  const presentation = bookStatusPresentation.get(status);
  return presentation ? presentation.className : "";
}

export function statusBadge(status) {
  const presentation = bookStatusPresentation.get(status);
  const icon = presentation ? `<span class="status-icon" aria-hidden="true">${presentation.icon}</span>` : "";
  return `<span class="status ${presentation ? presentation.className : ""}">${icon}${escapeHtml(status)}</span>`;
}

export function formatCompletedDate(value, month = "short") {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ?
    date.toLocaleDateString(uiLocale(), { day: "numeric", month, year: "numeric" }) : "";
}

export function completedDateInputValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

export function completedDateFromInput(value) {
  if (!value) return "";
  const date = new Date(`${value}T12:00:00`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

export function progress(book) {
  if (book.status === "Prečítané") return 100;
  if (!book.totalPages) return 0;
  return Math.min(100, Math.round((Number(book.currentPage || 0) / book.totalPages) * 100));
}

// The data keeps the value "Požičané"; it is shown as "Mám požičanú" so that the direction is clear.
function ownershipLabel(value) {
  return value === "Požičané" ? "Mám požičanú" : value || "";
}

// The last return of a borrowed book (from someone), if I do not have it borrowed now.
export function returnedLoan(book) {
  if (!book || book.ownership === "Požičané") return null;
  const history = Array.isArray(book.loanHistory) ? book.loanHistory : [];
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const entry = history[index];
    if (entry && entry.kind !== "lent" && entry.returned) return entry;
  }
  return null;
}

// On the card, instead of a bare "Nevlastním", a returned book shows "Vrátená 11. 12." in the same label.
export function ownershipText(book) {
  const returned = book.ownership === "Nevlastním" ? returnedLoan(book) : null;
  if (!returned) return ownershipLabel(book.ownership);
  // Short form: without the year in the current year (11. 12.), otherwise with the year.
  const date = new Date(`${returned.returned}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "Vrátená";
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return `Vrátená ${date.getDate()}. ${date.getMonth() + 1}.${sameYear ? "" : ` ${date.getFullYear()}`}`;
}

// The ownership filter also knows "Požičaná niekomu": an owned book that someone else has right now.
export function matchesOwnership(book, wanted) {
  if (!wanted) return true;
  if (wanted === "Požičaná niekomu") return book.ownership === "Vlastním" && book.lentOut === true;
  return book.ownership === wanted;
}

export function daysUntil(date) {
  if (!date) return "";
  const target = new Date(`${date}T00:00:00`);
  const days = Math.ceil((target - new Date(new Date().toDateString())) / 86400000);
  if (days < 0) return "Vydaná";
  if (days === 0) return "Vychádza dnes";
  return `O ${days} ${days === 1 ? "deň" : days < 5 ? "dni" : "dní"}`;
}

export function bookLastSessionTime(book) {
  return (Array.isArray(book.sessions) ? book.sessions : []).reduce((latest, session) => {
    const time = Date.parse(session.date);
    return Number.isFinite(time) && time > latest ? time : latest;
  }, 0);
}

// Last activity of a book: the newest reading entry or the day it was added to the library.
export function bookActivityTime(book) {
  const created = Date.parse(book.createdAt);
  return Math.max(bookLastSessionTime(book), Number.isFinite(created) ? created : 0);
}

// When the book was last read: the newest reading entry, or the day it was finished. Adding or editing a book does
// not count, so a book that was never read comes last.
export function bookLastReadTime(book) {
  return Math.max(bookLastSessionTime(book), bookCompletedTime(book));
}

// Completion date; older imports without a date use the last reading entry.
export function bookCompletedTime(book) {
  if (book.status !== "Prečítané") return 0;
  const completed = Date.parse(book.completedAt);
  return Number.isFinite(completed) ? completed : bookLastSessionTime(book);
}

// Only the user's own tags. Tags from a Bookmory import (bookmoryTags) do not count,
// older imports also stored them in tags.
export function bookTags(book) {
  if (!book || !Array.isArray(book.tags)) return [];
  const imported = new Set((Array.isArray(book.bookmoryTags) ? book.bookmoryTags : []).map((tag) => String(tag).toLocaleLowerCase("sk")));
  return book.tags.filter((tag) => typeof tag === "string" && tag && !imported.has(tag.toLocaleLowerCase("sk")));
}

export const sameName = (left, right) => String(left || "").toLocaleLowerCase("sk") === String(right || "").toLocaleLowerCase("sk");

export function bookGenres(book) {
  return Array.isArray(book.genres) ? book.genres.filter((genre) => typeof genre === "string" && genre) : [];
}

export function foldText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("sk");
}

export function bookNotes(book) {
  const notes = String((book && book.notes) || "");
  // Older Bookmory imports stored the book description in the notes.
  return book && book.bookmoryDescription && notes.trim() === String(book.bookmoryDescription).trim() ? "" : notes;
}

export function bookDescription(book) {
  return String((book && (book.description || book.bookmoryDescription)) || "");
}

export function isMartinusUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["martinus.sk", "www.martinus.sk"].includes(url.hostname);
  } catch {
    return false;
  }
}

export function martinusIsbn(book) {
  const digits = String(book.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
  return /^(97[89]\d{10}|\d{9}[\dX])$/.test(digits) ? digits : "";
}

// ---- Loans: borrowed from someone (ownership "Požičané") or lent to someone (lentOut) ----
export function loanInfo(book) {
  const borrowed = book.ownership === "Požičané";
  const lent = book.ownership === "Vlastním" && book.lentOut === true;
  if (!borrowed && !lent) return null;
  const due = (borrowed ? book.loanDue : book.lentDue) || "";
  const dueTime = due ? new Date(`${due}T00:00:00`).getTime() : NaN;
  const days = Number.isFinite(dueTime) ? Math.round((dueTime - new Date(new Date().toDateString()).getTime()) / 86400000) : null;
  const who = String((borrowed ? book.loanFrom : book.lentTo) || "");
  const when = days === 0 ? "dnes" : days === 1 ? "zajtra" : days > 1 ? `o ${formatDayCount(days)}` : "";
  // The direction must be clear from the card alone: "Vrátiť" I return, "vráti" they return to me.
  const dueText = days === null ? "" :
    borrowed ? (days < 0 ? `${formatDayCount(-days)} po termíne` : days === 0 ? "Vrátiť dnes" : days === 1 ? "Vrátiť zajtra" : `Vrátiť o ${formatDayCount(days)}`) :
      days < 0 ? (who ? `${who} mešká ${formatDayCount(-days)}` : `Mešká ${formatDayCount(-days)}`) :
        who ? `${who} vráti ${when}` : `Vráti sa ${when}`;
  return {
    kind: borrowed ? "borrowed" : "lent",
    who,
    from: (borrowed ? book.loanDate : book.lentDate) || "",
    due,
    days,
    dueText,
    late: days !== null && days < 0,
    soon: days !== null && days <= 3
  };
}

// The loans shelf is split by direction: "borrowed" I have from someone, "lent" someone has from me.
export function isLoanKind(book, kind) {
  const loan = loanInfo(book);
  return Boolean(loan && loan.kind === kind);
}
