// Borrowed and lent books: labels, due banner, reminders, return.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { translateUi } from "../core/i18n.js";
import { bookDetailsDialog } from "../core/elements.js";
import { books } from "../core/state.js";
import { dateFieldValue, formatDayCount, shortDate } from "../core/format.js";
import { showToast } from "../core/toast.js";
import { askConfirm, confirmChoice } from "../core/dialogs.js";
import { api } from "../core/api.js";
import { selectShelf } from "./shelves.js";
import { openBookDetails } from "./book-details.js";
import { updateLoanFields } from "./book-form.js";
import { loadBooks } from "../app/render.js";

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

export function loanShortLabel(book) {
  const loan = loanInfo(book);
  if (!loan) return "";
  return loan.dueText || (loan.kind === "lent" ? (loan.who ? `Požičaná: ${loan.who}` : "Požičaná niekomu") : "");
}

export function loanTag(book, className = "book-list-tag") {
  const label = loanShortLabel(book);
  return label ? `<span class="${className} is-loan${loanInfo(book).late ? " is-late" : ""}">${escapeHtml(label)}</span>` : "";
}

export function loanDay(value) {
  return value ? shortDate(new Date(`${value}T12:00:00`).getTime()) : "";
}

// Reminder: books due within three days or overdue.
// It is on Reading (the start screen) and on the shelf, so that it is not forgotten.
export function renderLoanBanner() {
  const banners = document.querySelectorAll("[data-loan-banner]");
  const due = books.map((book) => ({ book, loan: loanInfo(book) })).filter((entry) => entry.loan && entry.loan.soon)
    .sort((left, right) => left.loan.days - right.loan.days);
  // A borrowed book must also show from whom; for a lent book the name is already in the due text.
  const who = (loan) => loan.kind === "borrowed" && loan.who ? `<em>${escapeHtml(`od ${loan.who}`)}</em>` : "";
  // A Returned button right next to the book, so that after a reminder nobody has to search the book detail.
  const row = ({ book, loan }) =>
    `<div class="loan-banner-row"><button type="button" data-book-details="${escapeHtml(book.id)}"${loan.late ? ' class="is-late"' : ""}><span class="loan-banner-book"><strong>${escapeHtml(book.title)}</strong>${who(loan)}</span><span>${escapeHtml(loan.dueText)}</span></button><button class="loan-banner-return" type="button" data-loan-return="${escapeHtml(book.id)}" aria-label="${escapeHtml(`Označiť knihu ${book.title} ako vrátenú`)}">Vrátená</button></div>`;
  const group = (title, kind) => {
    const items = due.filter((entry) => entry.loan.kind === kind);
    return items.length ? `<p class="loan-banner-title">${title}</p>${items.map(row).join("")}` : "";
  };
  const fullHtml = group("Mám vrátiť", "borrowed") + group("Majú mi vrátiť", "lent");
  // On the Reading tab one row only, so that even 10 library books do not push "Práve čítam" away.
  const compactHtml = due.length === 1 ? row(due[0]) : due.length ?
    `<button type="button" data-loan-open-shelf${due.some((entry) => entry.loan.late) ? ' class="is-late"' : ""}><span class="loan-banner-book"><strong>${escapeHtml(`Blíži sa termín vrátenia pri ${due.length} knihách.`)}</strong><em>${escapeHtml("Zobraziť na poličke")}</em></span><span>${escapeHtml(due[0].loan.dueText)}</span></button>` : "";
  banners.forEach((banner) => {
    const html = banner.hasAttribute("data-loan-compact") ? compactHtml : fullHtml;
    banner.hidden = !due.length;
    if (banner.renderedHtml !== html) {
      banner.renderedHtml = html;
      banner.innerHTML = html;
    }
  });
  if (!due.length) return;
  const today = new Date().toDateString();
  if (localStorage.getItem("tycitaj-loan-reminded") === today) return;
  localStorage.setItem("tycitaj-loan-reminded", today);
  showToast(due.length === 1 ? `Termín vrátenia: „${due[0].book.title}“ · ${due[0].loan.dueText}.` :
    `Blíži sa termín vrátenia pri ${due.length} knihách.`, "warn");
}

// Android: a notification the day before the due date at 9:00, even when the app is closed.
let loanRemindersState = "";

export async function syncLoanReminders() {
  const bridge = window.TycitajAndroid;
  if (!bridge || !bridge.isNative || typeof bridge.syncLoanReminders !== "function") return;
  const reminders = books.map((book) => ({ book, loan: loanInfo(book) }))
    .filter(({ loan }) => loan && loan.due && loan.days !== null && loan.days >= 1)
    .map(({ book, loan }) => {
      const at = new Date(`${loan.due}T09:00:00`);
      at.setDate(at.getDate() - 1);
      const borrowed = loan.kind === "borrowed";
      return {
        key: `${book.id}:${loan.kind}:${loan.due}`,
        at: at.getTime(),
        title: translateUi(borrowed ? "Zajtra vrátiť knihu" : "Zajtra ti majú vrátiť knihu"),
        text: book.title + (loan.who ? ` · ${translateUi(borrowed ? `Od: ${loan.who}` : `Má ju: ${loan.who}`)}` : "")
      };
    });
  const state = JSON.stringify(reminders);
  if (state === loanRemindersState) return;
  loanRemindersState = state;
  try {
    await bridge.syncLoanReminders(reminders);
  } catch (error) {
    // An older APK does not know this function; reminders will work after an app update.
    console.warn("Pripomienky vrátenia sa nepodarilo nastaviť v Androide.", error);
  }
}

// Returning a book. For a borrowed book (for example from a library) the status changes with the pages read:
// a finished book is Prečítané, one in progress is Nedočítané (with the page, for statistics); it never stays Čítam.
export async function markLoanReturned(book) {
  const loan = book && loanInfo(book);
  if (!loan) return;
  const borrowed = loan.kind === "borrowed";
  const total = Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  const page = Number(book.currentPage) || 0;
  const readAll = book.status === "Prečítané" || (total > 0 && page >= total);
  const inProgress = book.status === "Čítam" || book.status === "Pozastavené";
  // Without a page count there is no telling whether the book is finished: the user decides.
  const askStatus = borrowed && inProgress && !readAll && !total;
  const sentences = [borrowed ?
    `„${book.title}“ sa označí ako vrátená a presunie sa medzi knihy, ktoré nevlastníš.` :
    `„${book.title}“ sa označí ako vrátená späť do tvojej knižnice.`];
  if (borrowed && readAll && book.status !== "Prečítané") sentences.push("Kniha je dočítaná, stav sa zmení na Prečítané.");
  if (borrowed && inProgress && !readAll && total) sentences.push(`Kniha nie je dočítaná (strana ${page} z ${total}), stav sa zmení na Nedočítané.`);
  if (askStatus) sentences.push("Vyber, či je kniha dočítaná.");
  const confirmed = await askConfirm({
    title: "Označiť ako vrátenú?",
    message: sentences.map(translateUi).join(" "),
    confirmLabel: "Vrátená",
    cancelLabel: "Zrušiť",
    tone: "primary",
    choices: askStatus ? [
      { value: "dnf", label: "Nedočítané", hint: page ? `Čítanie skončilo na strane ${page}.` : "Kniha sa nedočítala." },
      { value: "read", label: "Prečítané", hint: "Kniha je dočítaná celá." }
    ] : null
  });
  if (!confirmed) return;
  const choice = askStatus ? confirmChoice() : "";
  let statusChange = {};
  if (borrowed && (readAll || choice === "read")) {
    if (book.status !== "Prečítané") {
      statusChange = { status: "Prečítané", completedAt: book.completedAt || new Date().toISOString(), ...(total ? { currentPage: total } : {}) };
    }
  } else if (borrowed && inProgress) {
    statusChange = { status: "Nedočítané", dnfAt: new Date().toISOString(), dnfPage: page };
  }
  const loanHistory = [...(Array.isArray(book.loanHistory) ? book.loanHistory : []),
    { kind: loan.kind, who: loan.who, from: loan.from, due: loan.due, returned: dateFieldValue("") }].slice(-30);
  const cleared = borrowed ?
    { ownership: "Nevlastním", loanFrom: "", loanDate: "", loanDue: "" } :
    { lentOut: false, lentTo: "", lentDate: "", lentDue: "" };
  try {
    await api(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...book, ...cleared, ...statusChange, loanHistory })
    });
    await loadBooks();
    const updated = books.find((item) => item.id === book.id);
    if (updated && bookDetailsDialog.open) openBookDetails(updated);
    showToast(statusChange.status ? `Kniha je vrátená a presunutá do stavu ${statusChange.status}.` : "Kniha je označená ako vrátená.", "ok");
  } catch (error) {
    showToast(`Zmenu sa nepodarilo uložiť: ${error.message}`);
  }
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupLoans() {
  $("#lentOut").addEventListener("change", () => updateLoanFields(true));

  document.querySelectorAll("[data-loan-banner]").forEach((banner) => banner.addEventListener("click", (event) => {
    if (event.target.closest("[data-loan-open-shelf]")) {
      document.querySelector('.nav button[data-view="shelf"]').click();
      // A reminder can come from both directions; what I have to return comes first.
      selectShelf(books.some((book) => { const loan = loanInfo(book); return loan && loan.soon && loan.kind === "borrowed"; }) ? "loan" : "lent");
      return;
    }
    const returnButton = event.target.closest("[data-loan-return]");
    if (returnButton) {
      void markLoanReturned(books.find((entry) => entry.id === returnButton.dataset.loanReturn));
      return;
    }
    const item = event.target.closest("[data-book-details]");
    const book = item && books.find((entry) => entry.id === item.dataset.bookDetails);
    if (book) openBookDetails(book);
  }));
}
