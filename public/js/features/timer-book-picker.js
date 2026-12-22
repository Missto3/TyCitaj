// Choosing the book for the timer.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { timerBookDialog, timerChangeDialog } from "../core/elements.js";
import {
  books, pendingTimerBookId, selectedBookId, setPendingTimerBookId, setSelectedBookId, setTimer, timer
} from "../core/state.js";
import { showToast } from "../core/toast.js";
import { bookActivityTime, foldText, statusBadge } from "../core/book-model.js";
import { chooseTimerBook, closeTimerChangeDialog, persistTimer, updateTimerDisplay } from "./reading-timer.js";

export function timerBooksForSelection() {
  const activeTimerBookId = timer.startedAt || timer.elapsed ? timer.bookId : "";
  return books.filter((book) =>
    book.status === "Čítam" || book.status === "Chcem čítať" || book.status === "Pozastavené" || book.id === activeTimerBookId
  ).sort((left, right) => bookActivityTime(right) - bookActivityTime(left));
}

export function timerBookCover(book) {
  if (book && book.cover) return `<img src="${escapeHtml(book.cover)}" alt="">`;
  const initial = book && book.title ? book.title.trim().slice(0, 1).toLocaleUpperCase("sk") : "✦";
  return `<span class="timer-cover-placeholder${book ? "" : " timer-cover-empty"}">${escapeHtml(initial || "✦")}</span>`;
}

export function updateTimerBookTrigger(book) {
  const trigger = $("#timer-book-trigger");
  const options = timerBooksForSelection();
  trigger.disabled = !options.length || Boolean(timer.startedAt);
  trigger.setAttribute("aria-expanded", timerBookDialog.open ? "true" : "false");
  $("#timer-trigger-cover").innerHTML = timerBookCover(book);
  $("#timer-trigger-title").textContent = book ? book.title : options.length ? "Vyber knihu" : books.length ? "Žiadna kniha na čítanie" : "Pridaj knihu";
  $("#timer-trigger-subtitle").textContent = book ?
    `${book.author || "Neznámy autor"} · ${book.status}` :
    options.length ? "Rozčítané a chystané knihy" : "Knihy v stave „Chcem čítať“ alebo „Čítam“";
  $("#timer-trigger-action").textContent = book ? "Zmeniť" : options.length ? "Vybrať" : "—";
  const label = timer.startedAt ? "Najprv pozastav stopky, až potom zmeň knihu." :
    book ? `${book.title}, ${book.author || "neznámy autor"}, ${book.status}. Zmeniť knihu` : "Vybrať knihu na čítanie";
  trigger.setAttribute("aria-label", label);
  trigger.title = label;
}

function renderTimerBookOptions() {
  const query = foldText($("#timer-book-search").value.trim());
  const availableBooks = timerBooksForSelection();
  const visibleBooks = availableBooks.filter((book) =>
    foldText(`${book.title} ${book.author || ""}`).includes(query)
  );
  $("#timer-book-list").innerHTML = visibleBooks.map((book) => {
    const selected = book.id === selectedBookId;
    const pages = book.totalPages ?
      book.status === "Čítam" ? `Strana ${book.currentPage || 0} z ${book.totalPages}` : `${book.totalPages} strán` :
      book.format || "";
    const reading = book.status === "Čítam";
    return `<button class="timer-book-option${selected ? " is-selected" : ""}${reading ? " is-reading" : ""}" type="button" data-timer-book="${escapeHtml(book.id)}" aria-pressed="${selected}"><span class="timer-option-cover">${timerBookCover(book)}</span><span class="timer-option-copy"><strong>${escapeHtml(book.title)}</strong><small>${escapeHtml(book.author || "Neznámy autor")}</small><span class="timer-option-meta">${statusBadge(book.status)}${pages ? `<small class="timer-option-pages">${escapeHtml(pages)}</small>` : ""}</span></span><span class="timer-option-check" aria-hidden="true">${selected ? "✓" : ""}</span></button>`;
  }).join("");
  const empty = $("#timer-picker-empty");
  empty.hidden = visibleBooks.length > 0;
  empty.textContent = availableBooks.length ?
    "Nenašla sa žiadna kniha. Skús iný názov alebo autora." :
      books.length ? "Zatiaľ nemáš knihu v stave „Chcem čítať“ alebo „Čítam“. Zmeň stav knihy na poličke." :
        "Najprv pridaj knihu do knižnice.";
}

export function renderTimerBooks() {
  const availableBooks = timerBooksForSelection();
  const activeTimerBookId = timer.startedAt || timer.elapsed ? timer.bookId : "";
  let nextSelectedId = availableBooks.some((book) => book.id === activeTimerBookId) ? activeTimerBookId : selectedBookId;
  if (!availableBooks.some((book) => book.id === nextSelectedId)) {
    const currentlyReading = availableBooks.find((book) => book.status === "Čítam");
    nextSelectedId = currentlyReading ? currentlyReading.id : availableBooks.length === 1 ? availableBooks[0].id : "";
  }
  setSelectedBookId(nextSelectedId);
  updateTimerBookTrigger(availableBooks.find((book) => book.id === selectedBookId));
  renderTimerBookOptions();
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupTimerBookPicker() {
  $("#timer-book-trigger").addEventListener("click", () => {
    if ($("#timer-book-trigger").disabled) return;
    $("#timer-book-search").value = "";
    renderTimerBookOptions();
    timerBookDialog.showModal();
    $("#timer-book-trigger").setAttribute("aria-expanded", "true");
  });

  $("#timer-book-close").addEventListener("click", () => timerBookDialog.close());

  timerBookDialog.addEventListener("close", () => $("#timer-book-trigger").setAttribute("aria-expanded", "false"));

  timerBookDialog.addEventListener("click", (event) => {
    if (event.target === timerBookDialog) timerBookDialog.close();
  });

  $("#timer-book-search").addEventListener("input", renderTimerBookOptions);

  $("#timer-book-list").addEventListener("click", (event) => {
    const option = event.target.closest("[data-timer-book]");
    if (!option) return;
    chooseTimerBook(option.dataset.timerBook);
  });

  $("#timer-change-close").addEventListener("click", closeTimerChangeDialog);

  $("#timer-change-cancel").addEventListener("click", closeTimerChangeDialog);

  timerChangeDialog.addEventListener("close", () => { setPendingTimerBookId(""); });

  timerChangeDialog.addEventListener("click", (event) => {
    if (event.target === timerChangeDialog) closeTimerChangeDialog();
  });

  $("#timer-change-confirm").addEventListener("click", () => {
    const selectedId = pendingTimerBookId;
    const book = books.find((item) => item.id === selectedId);
    if (!book) {
      closeTimerChangeDialog();
      return showToast("Vybraná kniha už nie je v knižnici.");
    }
    setTimer({ bookId: selectedId, elapsed: 0, startedAt: null });
    setSelectedBookId(selectedId);
    persistTimer();
    $("#timer-page").value = book.currentPage || "";
    timerChangeDialog.close();
    timerBookDialog.close();
    renderTimerBooks();
    updateTimerDisplay();
  });
}
