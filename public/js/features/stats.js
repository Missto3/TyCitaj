// Statistics: period, numbers, piles of finished books, genres and authors, yearly goal.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { writeAccountSetting } from "../core/account-settings.js";
import { openBookDetails } from "../core/actions.js";
import { bookCompletedTime, bookGenres } from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { setStatsDetailData, statsDetailData } from "../core/elements.js";
import { formatBookCount, formatDayCount, localDayNumber } from "../core/format.js";
import { uiLocale } from "../core/i18n.js";
import { CHEVRON_LEFT, CHEVRON_RIGHT } from "../core/icons.js";
import {
  books, calendarMonth, readingHistoryVisible, setCalendarMonth, setStatsAnchor, setStatsPeriod, statsAnchor,
  statsPeriod
} from "../core/state.js";
import { readAccountSetting } from "../core/synced-settings.js";
import { showToast } from "../core/toast.js";
import { getReadingStreaks, readingDayNumbers } from "./reading-streaks.js";
import { MONTH_NAMES, renderStatsCalendar } from "./stats-calendar.js";
import {
  bubblesMarkup, challengeShelfMarkup, overviewMarkup, pilesHeight, pilesMarkup, podiumMarkup
} from "./stats-pictures.js";
import { renderStatsRecords } from "./stats-records.js";

function isInStatsPeriod(date, period) {
  if (period === "all") return true;
  return date.getFullYear() === statsAnchor.year && (period === "year" || date.getMonth() === statsAnchor.month);
}

export function statsPeriodLabel(period = statsPeriod) {
  if (period === "all") return "celé obdobie";
  if (period === "year") return `rok ${statsAnchor.year}`;
  return new Date(statsAnchor.year, statsAnchor.month, 1).toLocaleDateString(uiLocale(), { month: "long", year: "numeric" });
}

function getAnnualGoal() {
  const saved = Number.parseInt(readAccountSetting("tycitaj-year-goal"), 10);
  return Number.isInteger(saved) && saved >= 1 && saved <= 500 ? saved : 24;
}

export function scrollHeatmapToNow() {
  const scroller = $("#stats-heatmap").parentElement;
  scroller.scrollLeft = scroller.scrollWidth;
}

// Finished books over time: piles by month, for the whole period by year.
function renderFinishedPiles(period) {
  const year = period === "all" ? new Date().getFullYear() : statsAnchor.year;
  const completedTimes = books.map((book) => ({ book, time: bookCompletedTime(book) })).filter((entry) => entry.time > 0);
  let bars;
  if (period === "all") {
    const years = [...new Set(completedTimes.map((entry) => new Date(entry.time).getFullYear()))].sort((left, right) => left - right).slice(-12);
    bars = years.map((value) => ({
      label: String(value),
      books: completedTimes.filter((entry) => new Date(entry.time).getFullYear() === value).map((entry) => entry.book)
    }));
    $("#stats-months-title").textContent = "Dočítané knihy po rokoch";
  } else {
    bars = MONTH_NAMES.map((label, month) => ({
      label,
      books: completedTimes.filter((entry) => {
        const date = new Date(entry.time);
        return date.getFullYear() === year && date.getMonth() === month;
      }).map((entry) => entry.book)
    }));
    $("#stats-months-title").textContent = `Dočítané knihy po mesiacoch · ${year}`;
  }
  const barsTotal = bars.reduce((total, bar) => total + bar.books.length, 0);
  $("#stats-months-summary").textContent = barsTotal ? `spolu ${formatBookCount(barsTotal)}` : "";
  $("#stats-months").style.height = bars.length ? `${pilesHeight(bars)}px` : "auto";
  $("#stats-months").innerHTML = bars.length ? pilesMarkup(bars) : `<p class="stats-empty">Zatiaľ tu nie je žiadna dočítaná kniha s dátumom.</p>`;
}

// Genres and authors in the chosen period.
function renderGenresAndAuthors(sessions, completedList) {
  const touched = new Map();
  for (const book of completedList) touched.set(book.id, book);
  for (const entry of sessions) touched.set(entry.book.id, entry.book);
  if (statsDetailData) statsDetailData.touched = [...touched.values()];
  const minutesByBook = new Map();
  for (const entry of sessions) minutesByBook.set(entry.book.id, (minutesByBook.get(entry.book.id) || 0) + entry.minutes);
  const rank = (keysOf) => {
    const totals = new Map();
    for (const book of touched.values()) {
      for (const key of keysOf(book)) {
        const item = totals.get(key) || { key, books: 0, minutes: 0, book, most: -1 };
        item.books += 1;
        const minutes = minutesByBook.get(book.id) || 0;
        item.minutes += minutes;
        // The most read book stands for its author on the podium.
        if (minutes > item.most) {
          item.book = book;
          item.most = minutes;
        }
        totals.set(key, item);
      }
    }
    return [...totals.values()].sort((left, right) => right.books - left.books || right.minutes - left.minutes);
  };
  // Authors and genres are compared by the time spent with them: with one book each, bars by the number of books were all full.
  const byTime = (items) => items.some((item) => item.minutes) ? [...items].sort((left, right) => right.minutes - left.minutes || right.books - left.books) : items;
  const emptyNote = (text) => `<p class="stats-empty">${escapeHtml(text)}</p>`;
  const anyGenres = books.some((book) => bookGenres(book).length);
  const genres = byTime(rank((book) => bookGenres(book))).slice(0, 6);
  $("#stats-genres").innerHTML = genres.length ? bubblesMarkup(genres) :
    emptyNote(anyGenres ? "V tomto období nie sú knihy so žánrom." : "Knihy zatiaľ nemajú žánre. Doplníš ich v profile cez „Údaje o knihách“.");
  const authors = byTime(rank((book) => book.author ? [book.author] : [])).slice(0, 5);
  $("#stats-authors").innerHTML = authors.length ? podiumMarkup(authors) : emptyNote("V tomto období zatiaľ nie sú žiadne knihy.");
}

export function renderReadingStats() {
  const period = statsPeriod;
  const allSessions = books.flatMap((book) =>
    (Array.isArray(book.sessions) ? book.sessions : []).map((session, index) => {
      const date = new Date(session.date);
      const minutes = Number(session.minutes) || 0;
      const hasStartPage = session.startPage !== undefined && session.startPage !== null && session.startPage !== "";
      const startPage = Number(session.startPage);
      const endPage = Number(session.page);
      const hasPageRange = hasStartPage && Number.isFinite(startPage) && Number.isFinite(endPage);
      const pagesRead = hasPageRange ? Math.max(0, endPage - startPage) : 0;
      return { book, session, index, date, minutes, pagesRead, hasPageRange };
    })
  ).filter((entry) => Number.isFinite(entry.date.getTime()) && entry.minutes > 0)
    .sort((left, right) => right.date - left.date);
  const sessions = allSessions.filter((entry) => isInStatsPeriod(entry.date, period));
  const featuredBook = sessions.length ? sessions[0].book : null;
  $("#stats-feature-cover").innerHTML = featuredBook ?
    featuredBook.cover ? `<img src="${escapeHtml(featuredBook.cover)}" alt="">` :
      `<span>${escapeHtml(featuredBook.title.trim().slice(0, 1).toLocaleUpperCase("sk") || "✦")}</span>` :
    `<svg viewBox="0 0 24 24"><path d="M4.5 6.5c2.8-1 5.3-.5 7.5 1.5 2.2-2 4.7-2.5 7.5-1.5v11c-2.8-1-5.3-.5-7.5 1.5-2.2-2-4.7-2.5-7.5-1.5z"></path><path d="M12 8v11"></path></svg>`;
  $("#stats-feature-title").textContent = featuredBook ? featuredBook.title : "Tvoj ďalší príbeh";
  const totalMinutes = sessions.reduce((total, entry) => total + entry.minutes, 0);
  const pagesRead = sessions.reduce((total, entry) => total + entry.pagesRead, 0);
  const pageMinutes = sessions.filter((entry) => entry.hasPageRange).reduce((total, entry) => total + entry.minutes, 0);
  const readingDays = new Set(sessions.map(({ date }) =>
    `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
  )).size;
  const completedList = books.filter((book) => {
    if (book.status !== "Prečítané") return false;
    if (period === "all") return true;
    const completedTime = bookCompletedTime(book);
    return completedTime > 0 && isInStatsPeriod(new Date(completedTime), period);
  }).sort((left, right) => bookCompletedTime(right) - bookCompletedTime(left));
  setStatsDetailData({ period, sessions, completedList });
  // For a month period the calendar shows the same month as the statistics.
  if (period === "month") setCalendarMonth({ ...statsAnchor });
  $("#calendar-block").dataset.period = period;
  // The whole period has no calendar: there is no month or year for it to show.
  $("#calendar-toggle").hidden = period === "all";
  $("#calendar-block").hidden = period === "all" || localStorage.getItem("tycitaj-calendar-collapsed") !== "0";
  const periodLabel = statsPeriodLabel(period);
  const nowDate = new Date();
  $("#stats-period-label").textContent = periodLabel;
  $("#stats-stepper").hidden = period === "all";
  $("#stats-next").disabled = period === "year" ? statsAnchor.year >= nowDate.getFullYear() :
    statsAnchor.year > nowDate.getFullYear() || (statsAnchor.year === nowDate.getFullYear() && statsAnchor.month >= nowDate.getMonth());
  document.querySelectorAll("[data-period-label]").forEach((label) => { label.textContent = periodLabel; });
  const currentYear = new Date().getFullYear();
  const annualGoal = getAnnualGoal();
  const finishedThisYear = books.filter((book) => {
    const completedTime = bookCompletedTime(book);
    return completedTime > 0 && new Date(completedTime).getFullYear() === currentYear;
  }).sort((left, right) => bookCompletedTime(left) - bookCompletedTime(right));
  const booksCompletedThisYear = finishedThisYear.length;
  const challengeProgress = Math.min(100, Math.round((booksCompletedThisYear / annualGoal) * 100));
  const booksRemaining = Math.max(0, annualGoal - booksCompletedThisYear);
  const streaks = getReadingStreaks();
  $("#reading-challenge-year").textContent = currentYear;
  $("#reading-challenge-title").textContent = `Prečítať ${annualGoal} kníh`;
  $("#reading-challenge-goal").textContent = String(annualGoal);
  $("#reading-challenge-count").textContent = booksCompletedThisYear;
  $("#reading-challenge-progress").setAttribute("aria-valuemax", String(annualGoal));
  $("#reading-challenge-progress").setAttribute("aria-valuenow", String(Math.min(annualGoal, booksCompletedThisYear)));
  $("#reading-challenge-progress").setAttribute("aria-label", `Postup v ročnej čitateľskej výzve ${currentYear}`);
  $("#reading-challenge-progress-fill").style.width = `${challengeProgress}%`;
  // A goal that fits on a shelf is drawn as one; a big one keeps the bar.
  const challengeShelf = challengeShelfMarkup(finishedThisYear, annualGoal);
  $("#reading-challenge-shelf").innerHTML = challengeShelf;
  $("#reading-challenge-shelf").hidden = !challengeShelf;
  $("#reading-challenge-progress").classList.toggle("is-shelf", Boolean(challengeShelf));
  $("#reading-challenge-percent").textContent = `${challengeProgress} %`;
  $("#reading-challenge-message").textContent = booksRemaining ?
    `Ešte ${formatBookCount(booksRemaining)} a cieľ je splnený.` :
    "Výzva splnená — krásny čitateľský rok!";
  $("#profile-stats").innerHTML = [
    [books.length, "kníh v knižnici"],
    [booksCompletedThisYear, `dočítaných v roku ${currentYear}`],
    [formatDayCount(streaks.current), "aktuálna séria"]
  ].map(([value, label]) => `<div class="profile-stat"><strong>${escapeHtml(value)}</strong><small>${escapeHtml(label)}</small></div>`).join("");
  const pagesPerHour = pageMinutes ? Math.round((pagesRead * 60) / pageMinutes) : 0;
  const dayNumbers = readingDayNumbers();
  const todayNumber = localDayNumber(nowDate);
  // The books of the period, the most recently read first; finished ones without a reading entry come after them.
  const periodBooks = [...new Map([...sessions.map((entry) => entry.book), ...completedList].map((book) => [book.id, book])).values()];
  const firstDay = period === "year" ? localDayNumber(new Date(statsAnchor.year, 0, 1)) : Math.min(todayNumber, ...dayNumbers);
  const lastDay = period === "year" ? Math.min(todayNumber, localDayNumber(new Date(statsAnchor.year, 11, 31))) : todayNumber;
  $("#reading-stats-grid").innerHTML = overviewMarkup({
    minutes: totalMinutes,
    pages: pagesRead,
    pace: pagesPerHour,
    days: readingDays,
    average: readingDays ? Math.round(totalMinutes / readingDays) : 0,
    completed: completedList,
    covers: periodBooks,
    streaks,
    label: period === "all" ? "v knižnici" : periodLabel,
    week: Array.from({ length: 7 }, (unused, index) => {
      const date = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - 6 + index);
      return { weekday: (date.getDay() + 6) % 7, read: dayNumbers.has(localDayNumber(date)), today: index === 6 };
    }),
    month: period === "month" ? Array.from({ length: new Date(statsAnchor.year, statsAnchor.month + 1, 0).getDate() }, (unused, index) => {
      const number = localDayNumber(new Date(statsAnchor.year, statsAnchor.month, index + 1));
      return dayNumbers.has(number) ? "read" : number > todayNumber ? "future" : "free";
    }) : null,
    dayShare: Math.min(1, readingDays / Math.max(1, lastDay - firstDay + 1))
  });

  renderStatsCalendar(period, allSessions);
  renderFinishedPiles(period);
  renderGenresAndAuthors(sessions, completedList);
  renderStatsRecords(sessions, completedList);
  const recentSessions = allSessions.slice(0, readingHistoryVisible);
  $("#reading-history-count").textContent = `${allSessions.length} záznamov`;
  const historyItems = recentSessions.map(({ book, session, index, date, minutes, pagesRead, hasPageRange }) => {
    const pageLabel = hasPageRange ? `${pagesRead} strán · ${session.startPage}–${session.page}` : "strany neznáme";
    const dateLabel = date.toLocaleDateString(uiLocale(), { day: "numeric", month: "short", year: "numeric" });
    return `<article class="reading-history-item"><div class="reading-history-copy"><strong>${escapeHtml(book.title)}</strong><small>${escapeHtml(dateLabel)} · ${minutes} min · ${escapeHtml(pageLabel)}</small></div><button class="button reading-history-edit" type="button" data-edit-reading-session="${escapeHtml(book.id)}" data-session-index="${index}" aria-label="Upraviť čítanie knihy ${escapeHtml(book.title)}">Upraviť</button></article>`;
  }).join("");
  const toggleHistory = allSessions.length > readingHistoryVisible ?
    `<button class="button reading-history-toggle" id="toggle-reading-history" type="button">Načítať ďalšie (${Math.min(10, allSessions.length - readingHistoryVisible)})</button>` : "";
  $("#reading-history").innerHTML = historyItems ?
    `${historyItems}${toggleHistory}` :
    `<div class="empty"><strong>Zatiaľ tu nemáš záznamy.</strong>Pridaj čítanie manuálne alebo si nabudúce zapni stopky.</div>`;
}

// Pick a specific month or year with one tap, without paging with arrows.
let periodPick;

function firstDataYear() {
  let earliest = new Date().getFullYear();
  for (const book of books) {
    for (const value of [book.completedAt, book.createdAt, ...(Array.isArray(book.sessions) ? book.sessions.map((session) => session.date) : [])]) {
      const time = Date.parse(value);
      if (Number.isFinite(time)) earliest = Math.min(earliest, new Date(time).getFullYear());
    }
  }
  return Math.max(earliest, new Date().getFullYear() - 30);
}

function renderPeriodPicker() {
  const now = new Date();
  const byYear = periodPick.target === "stats" && statsPeriod === "year";
  const selected = periodPick.target === "calendar" ? calendarMonth : statsAnchor;
  const first = firstDataYear();
  $("#period-dialog-title").textContent = byYear ? "Vybrať rok" : "Vybrať mesiac";
  if (byYear) {
    const years = [];
    for (let year = now.getFullYear(); year >= first; year -= 1) years.push(year);
    $("#period-picker").innerHTML = `<div class="period-grid">${years.map((year) =>
          `<button type="button" data-pick-year="${year}" aria-pressed="${year === selected.year}">${year}</button>`).join("")}</div>`;
    return;
  }
  const months = Array.from({ length: 12 }, (unused, month) => {
    const future = periodPick.year > now.getFullYear() || (periodPick.year === now.getFullYear() && month > now.getMonth());
    const label = new Date(2024, month, 1).toLocaleDateString(uiLocale(), { month: "short" });
    return `<button type="button" data-pick-month="${month}" aria-pressed="${periodPick.year === selected.year && month === selected.month}"${future ? " disabled" : ""}>${escapeHtml(label)}</button>`;
  }).join("");
  $("#period-picker").innerHTML = `<div class="period-year"><button class="stats-step" type="button" data-pick-step="-1" aria-label="Predchádzajúci rok"${periodPick.year <= first ? " disabled" : ""}>${CHEVRON_LEFT}</button><strong>${periodPick.year}</strong><button class="stats-step" type="button" data-pick-step="1" aria-label="Nasledujúci rok"${periodPick.year >= now.getFullYear() ? " disabled" : ""}>${CHEVRON_RIGHT}</button></div><div class="period-grid">${months}</div>`;
}

function openPeriodPicker(target) {
  periodPick = { target, year: target === "calendar" ? calendarMonth.year : statsAnchor.year };
  renderPeriodPicker();
  $("#period-dialog").showModal();
}

// Statistics come alive when opened: numbers count up from zero, bars and columns grow (CSS class is-animating).
function animateStats() {
  const view = $("#stats-view");
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  view.classList.remove("is-animating");
  void view.offsetWidth;
  view.classList.add("is-animating");
  clearTimeout(animateStats.timer);
  animateStats.timer = setTimeout(() => view.classList.remove("is-animating"), 1600);
  const targets = [...view.querySelectorAll(".reading-stat-value, #reading-challenge-count, #reading-challenge-percent, #reader-level-number")].filter((element) => /\d/.test(element.textContent));
  const finals = targets.map((element) => element.textContent);
  const started = performance.now();
  cancelAnimationFrame(animateStats.frame);
  const step = (now) => {
    const progressed = Math.min(1, (now - started) / 900);
    const eased = 1 - (1 - progressed) ** 3;
    targets.forEach((element, index) => {
      if (!element.isConnected) return;
      element.textContent = progressed === 1 ? finals[index] : finals[index].replace(/\d+/g, (number) => String(Math.round(Number(number) * eased)));
    });
    if (progressed < 1) animateStats.frame = requestAnimationFrame(step);
  };
  animateStats.frame = requestAnimationFrame(step);
}

const shiftStatsPeriod = (step) => {
  if (statsPeriod === "year") {
    setStatsAnchor({ year: statsAnchor.year + step, month: statsAnchor.month });
  } else {
    const moved = new Date(statsAnchor.year, statsAnchor.month + step, 1);
    setStatsAnchor({ year: moved.getFullYear(), month: moved.getMonth() });
    setCalendarMonth({ ...statsAnchor });
  }
  renderReadingStats();
};

const setCalendarCollapsed = (collapsed) => {
  $("#calendar-block").hidden = collapsed;
  $("#calendar-toggle").setAttribute("aria-expanded", String(!collapsed));
};

const showChartTip = (event) => {
  const mark = event.target.closest("[data-tip]");
  const block = mark && mark.closest(".stats-block");
  const readout = block && block.querySelector(".chart-readout");
  if (!readout) return;
  block.querySelectorAll(".is-picked").forEach((picked) => picked.classList.remove("is-picked"));
  mark.classList.add("is-picked");
  readout.textContent = mark.dataset.tip;
};

const goalDialog = $("#goal-dialog");

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupStats() {
  periodPick = { target: "stats", year: new Date().getFullYear() };

  document.querySelectorAll("[data-stats-period]").forEach((button) => button.addEventListener("click", () => {
    setStatsPeriod(button.dataset.statsPeriod);
    document.querySelectorAll("[data-stats-period]").forEach((option) => {
      option.setAttribute("aria-pressed", String(option === button));
    });
    renderReadingStats();
  }));

  // Statistics animate only on arrival at the tab (a change of the is-animating class does not count).
  {
    let statsShown = $("#stats-view").classList.contains("active");
    new MutationObserver(() => {
      const shown = $("#stats-view").classList.contains("active");
      if (shown && !statsShown) animateStats();
      statsShown = shown;
    }).observe($("#stats-view"), { attributes: true, attributeFilter: ["class"] });
  }

  $("#stats-period-label").addEventListener("click", () => openPeriodPicker("stats"));

  // The period switch is glued to the top edge once the page has scrolled past it (the sentinel sits just above it).
  new IntersectionObserver(([entry]) => {
    $("#stats-period-block").classList.toggle("is-stuck", entry.intersectionRatio < 1 && entry.boundingClientRect.top < 0);
  }, { threshold: 1 }).observe($("#stats-period-sentinel"));

  // The calendar is collapsed by default; the arrow next to the period picker expands it.
  setCalendarCollapsed(localStorage.getItem("tycitaj-calendar-collapsed") !== "0");

  $("#calendar-toggle").addEventListener("click", () => {
    const collapsed = !$("#calendar-block").hidden;
    setCalendarCollapsed(collapsed);
    localStorage.setItem("tycitaj-calendar-collapsed", collapsed ? "1" : "0");
  });

  $("#period-dialog-close").addEventListener("click", () => $("#period-dialog").close());

  $("#period-dialog").addEventListener("click", (event) => {
    if (event.target === $("#period-dialog")) return $("#period-dialog").close();
    const step = event.target.closest("[data-pick-step]");
    if (step) {
      periodPick.year += Number(step.dataset.pickStep);
      return renderPeriodPicker();
    }
    const year = event.target.closest("[data-pick-year]");
    const month = event.target.closest("[data-pick-month]");
    if (!year && !month) return;
    if (year) {
      setStatsAnchor({ year: Number(year.dataset.pickYear), month: statsAnchor.month });
    } else {
      setCalendarMonth({ year: periodPick.year, month: Number(month.dataset.pickMonth) });
      if (periodPick.target === "stats") setStatsAnchor({ ...calendarMonth });
    }
    $("#period-dialog").close();
    renderReadingStats();
  });

  $("#stats-prev").addEventListener("click", () => shiftStatsPeriod(-1));

  $("#stats-next").addEventListener("click", () => shiftStatsPeriod(1));

  $("#stats-heatmap").addEventListener("click", (event) => {
    if (event.target.closest("[data-cal-pick]")) return openPeriodPicker("calendar");
    const step = event.target.closest("[data-cal-step]");
    if (!step) return;
    const moved = new Date(calendarMonth.year, calendarMonth.month + Number(step.dataset.calStep), 1);
    setCalendarMonth({ year: moved.getFullYear(), month: moved.getMonth() });
    renderReadingStats();
  });

  $("#stats-heatmap").addEventListener("click", (event) => {
    const tile = event.target.closest("[data-cal-month]");
    if (!tile) return;
    // A tap on a month in the year overview opens the statistics of that month.
    statsAnchor.month = Number(tile.dataset.calMonth);
    document.querySelector('[data-stats-period="month"]').click();
  });

  ["click", "pointerover", "focusin"].forEach((type) => $("#stats-view").addEventListener(type, showChartTip));

  $("#stats-records").addEventListener("click", (event) => {
    const record = event.target.closest("[data-book-details]");
    if (record) openBookDetails(books.find((book) => book.id === record.dataset.bookDetails));
  });

  $("#reading-goal-edit").addEventListener("click", () => {
    $("#goal-input").value = String(getAnnualGoal());
    goalDialog.showModal();
    $("#goal-input").select();
  });

  $("#goal-dialog-close").addEventListener("click", () => goalDialog.close());

  $("#goal-dialog-cancel").addEventListener("click", () => goalDialog.close());

  goalDialog.addEventListener("click", (event) => { if (event.target === goalDialog) goalDialog.close(); });

  goalDialog.querySelectorAll("[data-goal-adjust]").forEach((button) => button.addEventListener("click", () => {
    const next = (Number.parseInt($("#goal-input").value, 10) || 0) + Number(button.dataset.goalAdjust);
    $("#goal-input").value = String(Math.max(1, Math.min(500, next)));
  }));

  $("#goal-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const goal = Number.parseInt($("#goal-input").value, 10);
    if (!Number.isInteger(goal) || goal < 1 || goal > 500) return showToast("Zadaj cieľ od 1 do 500 kníh.");
    writeAccountSetting("tycitaj-year-goal", String(goal));
    goalDialog.close();
    renderReadingStats();
    showToast(`Ročný cieľ je nastavený na ${goal} kníh.`);
  });
}
