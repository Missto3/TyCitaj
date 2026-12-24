// What follows a reading: the slip with its numbers, confetti for the first reading of the day, the finished book
// and the question how it was. ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { writeAccountSetting } from "../core/account-settings.js";
import { loadBooks } from "../core/actions.js";
import { api } from "../core/api.js";
import { timerBookCover } from "../core/book-markup.js";
import { bookNotes } from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { formatReadingDuration, localDayNumber, todayKey } from "../core/format.js";
import { books } from "../core/state.js";
import { readAccountSetting } from "../core/synced-settings.js";
import { showToast } from "../core/toast.js";
import {
  burstConfetti, celebrateFinishedBook, celebrateStreak, whenCelebrated
} from "./celebration.js";
import { bindRatingSlider, myRatingMarkup } from "./ratings.js";
import { isReadingClosing, setClosingRewards, whenReadingClosed } from "./reading-state.js";
import { getReadingStreaks, readingDayNumbers } from "./reading-streaks.js";

// Nobody reads faster than this; a higher number means pages caught up later, not a pace.
const FASTEST_PACE = 300;

const pagesWord = (count) => count === 1 ? "strana" : count > 1 && count < 5 ? "strany" : "strán";

const streakWord = (days) => days === 1 ? "deň v rade" : days < 5 ? "dni v rade" : "dní v rade";

// Pages, pace and streak of one reading. Pace is 0 when it would say nothing true: under a minute, no pages read,
// or more pages than can be read in that time.
function sessionNumbers(session) {
  const minutes = Number(session.minutes) || 0;
  const start = Number(session.startPage);
  const pages = Number.isFinite(start) ? Math.max(0, (Number(session.page) || 0) - start) : 0;
  const pace = minutes >= 1 && pages > 0 ? Math.round(pages * 60 / minutes) : 0;
  return { minutes, pages, pace: pace >= 1 && pace <= FASTEST_PACE ? pace : 0 };
}

// Whether no reading of today is saved yet (asked before the save).
export const isFirstReadingToday = () => readAccountSetting("tycitaj-day-finished") !== todayKey() && !readingDayNumbers().has(localDayNumber(new Date()));

export const markReadingToday = () => writeAccountSetting("tycitaj-day-finished", todayKey());

// The streak to celebrate after a save, or null. It does not matter how it grew: by the timer, by an entry of yesterday
// written in later or by an entry moved to another day. The same length is celebrated once a day.
export function grownStreak(before) {
  const { current, longest } = getReadingStreaks();
  const [day, days] = String(readAccountSetting("tycitaj-streak-celebrated") || "").split(":");
  const told = day === todayKey() ? Number(days) || 0 : 0;
  if (current < 2 || current <= before.current || current <= told) return null;
  writeAccountSetting("tycitaj-streak-celebrated", `${todayKey()}:${current}`);
  return { days: current, record: longest > before.longest && before.longest >= 2 };
}

// Called just before a reading of today is saved. The day being saved counts already, so the first day is a streak of 1.
export function readingRewards(session, finished) {
  const first = isFirstReadingToday();
  const readToday = readingDayNumbers().has(localDayNumber(new Date()));
  const before = getReadingStreaks();
  return { ...sessionNumbers(session), first, before, streak: before.current + (readToday ? 0 : 1), finished };
}

function sessionSummaryText({ minutes, pages, pace }, page) {
  return `Uložené: ${[formatReadingDuration(minutes), pages ? `${pages} ${pagesWord(pages)}` : `strana ${page}`, pace ? `${pace} strán/h` : ""].filter(Boolean).join(" · ")}`;
}

// The slip shown while the book goes back to the shelf (features/reading-screen.js puts it there).
export function sessionSlipMarkup({ minutes, pages, pace, streak, finished }) {
  const figures = [
    pages ? [pages, pagesWord(pages)] : null,
    pace ? [pace, "strán/h"] : null,
    [streak, streakWord(streak)]
  ].filter(Boolean);
  return `<p class="session-slip-title">${escapeHtml(finished ? "Dočítané" : "Uložené")} · ${escapeHtml(formatReadingDuration(minutes))}</p>
    <div class="session-slip-figures">${figures.map(([value, label]) => `<span><strong>${value}</strong><small>${escapeHtml(label)}</small></span>`).join("")}</div>
    <p class="session-slip-hint">Podrž a lístok ostane, ťukni a pokračuj.</p><i class="session-slip-time" aria-hidden="true"></i>`;
}

// Runs after a reading from the timer is saved and the library is loaded: what was not said by the slip, one after another.
export async function finishReading(book, rewards, page) {
  const slip = isReadingClosing();
  if (rewards.first) {
    markReadingToday();
    // With the slip the confetti goes off when the slip shows.
    if (!slip) burstConfetti();
  }
  if (!slip) showToast(rewards.finished ? `Dočítané! „${book.title}“ je medzi prečítanými.` : sessionSummaryText(rewards, page), "ok");
  await whenReadingClosed();
  setClosingRewards(null);
  const grown = grownStreak(rewards.before);
  if (rewards.finished) celebrateFinishedBook(book, grown ? grown.days : 0);
  else if (grown) celebrateStreak(grown.days, grown.record);
  if (rewards.finished) await askBookRating(book.id);
}

// ---- How was the book? ----
let ratedBookId = "";

// A book just finished and not rated yet: stars and a short note, both optional. Later is one tap away.
export async function askBookRating(bookId) {
  await whenCelebrated();
  const book = books.find((item) => item.id === bookId);
  if (!book || Number(book.rating) > 0 || document.querySelector("dialog[open]")) return;
  ratedBookId = book.id;
  $("#rate-cover").innerHTML = timerBookCover(book);
  $("#rate-book").textContent = book.title;
  $("#rate-stars").innerHTML = myRatingMarkup({ rating: 0 }, "rate-slider");
  $("#rate-note").value = bookNotes(book);
  syncRateButton();
  $("#rate-dialog").showModal();
}

const pickedRating = () => Number($("#rate-slider").getAttribute("aria-valuenow")) || 0;

function noteChanged() {
  const book = books.find((item) => item.id === ratedBookId);
  return Boolean(book) && $("#rate-note").value.trim() !== bookNotes(book).trim();
}

function syncRateButton() {
  $("#rate-save").disabled = !pickedRating() && !noteChanged();
}

async function saveBookRating() {
  const book = books.find((item) => item.id === ratedBookId);
  if (!book) return $("#rate-dialog").close();
  const change = { ...(pickedRating() ? { rating: pickedRating() } : {}), ...(noteChanged() ? { notes: $("#rate-note").value.trim() } : {}) };
  $("#rate-save").disabled = true;
  try {
    await api(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...book, ...change })
    });
    $("#rate-dialog").close();
    await loadBooks();
    showToast("Hodnotenie je uložené.", "ok");
  } catch (error) {
    showToast(`Hodnotenie sa nepodarilo uložiť: ${error.message}`, "warn");
    syncRateButton();
  }
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupReadingRewards() {
  $("#rate-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void saveBookRating();
  });

  $("#rate-note").addEventListener("input", syncRateButton);

  // The question after a finished book saves with its own button.
  bindRatingSlider($("#rate-stars"), { done: (slider, value) => {
    slider.dataset.rating = String(value);
    syncRateButton();
  } });

  for (const id of ["#rate-later", "#rate-close"]) $(id).addEventListener("click", () => $("#rate-dialog").close());

  $("#rate-dialog").addEventListener("click", (event) => {
    if (event.target === $("#rate-dialog")) $("#rate-dialog").close();
  });
}
