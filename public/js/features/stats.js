// Statistics: period, calendar, charts, records, detail dialogs.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { translateUi, uiLocale } from "../core/i18n.js";
import { setStatsDetailData, statsDetailData, statsDetailDialog } from "../core/elements.js";
import {
  books, calendarMonth, readingHistoryVisible, setCalendarMonth, setStatsAnchor, setStatsPeriod, statsAnchor, statsPeriod
} from "../core/state.js";
import { CHEVRON_LEFT, CHEVRON_RIGHT } from "../core/icons.js";
import { dayKey, formatBookCount, formatDayCount, formatReadingDuration, localDayNumber, shortDate } from "../core/format.js";
import { showToast } from "../core/toast.js";
import { bookActivityTime, bookCompletedTime, bookGenres } from "../core/book-model.js";
import { listFilters, setListFilters } from "./book-list.js";
import { openBookDetails } from "./book-details.js";
import { render } from "../app/render.js";

function isInStatsPeriod(date, period) {
  if (period === "all") return true;
  return date.getFullYear() === statsAnchor.year && (period === "year" || date.getMonth() === statsAnchor.month);
}

function statsPeriodLabel(period = statsPeriod) {
  if (period === "all") return "celé obdobie";
  if (period === "year") return `rok ${statsAnchor.year}`;
  return new Date(statsAnchor.year, statsAnchor.month, 1).toLocaleDateString(uiLocale(), { month: "long", year: "numeric" });
}

function getAnnualGoal() {
  const saved = Number.parseInt(localStorage.getItem("tycitaj-year-goal"), 10);
  return Number.isInteger(saved) && saved >= 1 && saved <= 500 ? saved : 24;
}

export function scrollHeatmapToNow() {
  const scroller = $("#stats-heatmap").parentElement;
  scroller.scrollLeft = scroller.scrollWidth;
}

function renderStatsInsights(period, sessions, completedList, allSessions) {
  // ---- Reading calendar: the last 53 weeks, one hue from light to dark ----
  const minutesByDay = new Map();
  const titlesByDay = new Map();
  for (const entry of allSessions) {
    const key = dayKey(entry.date);
    minutesByDay.set(key, (minutesByDay.get(key) || 0) + entry.minutes);
    if (!titlesByDay.has(key)) titlesByDay.set(key, new Set());
    titlesByDay.get(key).add(entry.book.title);
  }
  const today = new Date();
  const todayKey = dayKey(today);
  const monthNames = ["jan", "feb", "mar", "apr", "máj", "jún", "júl", "aug", "sep", "okt", "nov", "dec"];
  const calendarStart = new Date(calendarMonth.year, calendarMonth.month, 1);
  const daysInMonth = new Date(calendarMonth.year, calendarMonth.month + 1, 0).getDate();
  let calendarCells = '<i class="is-blank"></i>'.repeat((calendarStart.getDay() + 6) % 7);
  let activeDays = 0;
  let monthMinutes = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = new Date(calendarMonth.year, calendarMonth.month, day).getTime();
    if (key > todayKey) {
      calendarCells += `<i class="is-future">${day}</i>`;
      continue;
    }
    const minutes = minutesByDay.get(key) || 0;
    if (minutes) {
      activeDays += 1;
      monthMinutes += minutes;
    }
    const level = !minutes ? 0 : minutes < 15 ? 1 : minutes < 30 ? 2 : minutes < 60 ? 3 : 4;
    const tip = minutes ?
      `${shortDate(key)}: ${formatReadingDuration(minutes)} · ${[...titlesByDay.get(key)].join(", ")}` :
      `${shortDate(key)}: bez čítania`;
    calendarCells += `<button type="button" data-level="${level}"${key === todayKey ? ' class="is-today"' : ""} data-tip="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">${day}</button>`;
  }
  const calendarTitle = calendarStart.toLocaleDateString(uiLocale(), { month: "long", year: "numeric" });
  const isCurrentMonth = calendarMonth.year === today.getFullYear() && calendarMonth.month === today.getMonth();
  const heatmap = $("#stats-heatmap");
  const heatmapHtml = `<div class="cal-head"><button class="stats-step" type="button" data-cal-step="-1" aria-label="Predchádzajúci mesiac">${CHEVRON_LEFT}</button><button class="stats-period-pick" type="button" data-cal-pick aria-haspopup="dialog" title="Vybrať mesiac">${escapeHtml(calendarTitle)}</button><button class="stats-step" type="button" data-cal-step="1" aria-label="Nasledujúci mesiac"${isCurrentMonth ? " disabled" : ""}>${CHEVRON_RIGHT}</button></div><div class="cal-week" aria-hidden="true"><span>Po</span><span>Ut</span><span>St</span><span>Št</span><span>Pi</span><span>So</span><span>Ne</span></div><div class="cal-grid">${calendarCells}</div>`;
  // For a year period the calendar shows the months of the chosen year, not the days of one month.
  let shownHtml = heatmapHtml;
  let shownDays = activeDays;
  let shownMinutes = monthMinutes;
  if (period === "year") {
    const shownYear = statsAnchor.year;
    shownDays = 0;
    shownMinutes = 0;
    const tiles = monthNames.map((label, month) => {
      if (shownYear > today.getFullYear() || (shownYear === today.getFullYear() && month > today.getMonth())) {
        return `<i class="is-future"><strong>${label}</strong><small>—</small></i>`;
      }
      let minutes = 0;
      let days = 0;
      for (const [key, value] of minutesByDay) {
        const date = new Date(key);
        if (date.getFullYear() === shownYear && date.getMonth() === month) {
          minutes += value;
          days += 1;
        }
      }
      shownDays += days;
      shownMinutes += minutes;
      // The tile shows the number of days with reading, so its colour follows that number: every count has its own
      // shade between the lightest and the darkest green (12 and 25 days used to look the same).
      const monthDays = new Date(shownYear, month + 1, 0).getDate();
      const share = days ? Math.round(((days - 1) / (monthDays - 1)) * 100) : 0;
      const level = !days ? 0 : share < 45 ? 1 : 3;
      const title = new Date(shownYear, month, 1).toLocaleDateString(uiLocale(), { month: "long", year: "numeric" });
      const tip = minutes ? `${title}: ${formatReadingDuration(minutes)} · ${formatDayCount(days)} s čítaním` : `${title}: bez čítania`;
      const isNow = shownYear === today.getFullYear() && month === today.getMonth();
      return `<button type="button" data-level="${level}" style="--share:${share}%" data-cal-month="${month}"${isNow ? ' class="is-today"' : ""} title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}"><strong>${label}</strong><small>${days ? formatDayCount(days) : "—"}</small></button>`;
    });
    shownHtml = `<div class="cal-year">${tiles.join("")}</div>`;
  }
  if (heatmap.renderedHtml !== shownHtml) {
    heatmap.renderedHtml = shownHtml;
    heatmap.innerHTML = shownHtml;
  }
  $("#stats-heatmap-summary").textContent = shownDays ? `${formatDayCount(shownDays)} s čítaním · ${formatReadingDuration(shownMinutes)}` : "bez čítania";

  // ---- Finished books over time ----
  const year = period === "all" ? today.getFullYear() : statsAnchor.year;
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
    bars = monthNames.map((label, month) => ({
      label,
      books: completedTimes.filter((entry) => {
        const date = new Date(entry.time);
        return date.getFullYear() === year && date.getMonth() === month;
      }).map((entry) => entry.book)
    }));
    $("#stats-months-title").textContent = `Dočítané knihy po mesiacoch · ${year}`;
  }
  const maxBar = Math.max(1, ...bars.map((bar) => bar.books.length));
  const barsTotal = bars.reduce((total, bar) => total + bar.books.length, 0);
  $("#stats-months-summary").textContent = barsTotal ? `spolu ${formatBookCount(barsTotal)}` : "";
  $("#stats-months").innerHTML = bars.length ? bars.map((bar) => {
    const count = bar.books.length;
    const tip = count ? `${bar.label}: ${formatBookCount(count)} – ${bar.books.map((book) => book.title).join(", ")}` : `${bar.label}: žiadna dočítaná kniha`;
    return `<button class="stats-bar" type="button" data-tip="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}"><span class="stats-bar-value">${count || ""}</span><span class="stats-bar-track"><span style="height:${Math.round((count / maxBar) * 100)}%"></span></span><span class="stats-bar-label">${escapeHtml(bar.label)}</span></button>`;
  }).join("") : `<p class="stats-empty">Zatiaľ tu nie je žiadna dočítaná kniha s dátumom.</p>`;

  // ---- Genres and authors in the chosen period ----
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
        const item = totals.get(key) || { key, books: 0, minutes: 0 };
        item.books += 1;
        item.minutes += minutesByBook.get(book.id) || 0;
        totals.set(key, item);
      }
    }
    return [...totals.values()].sort((left, right) => right.books - left.books || right.minutes - left.minutes);
  };
  // Authors are compared by the time spent with them: with one book each, bars by the number of books were all full.
  const byTime = (items) => items.some((item) => item.minutes) ? [...items].sort((left, right) => right.minutes - left.minutes || right.books - left.books) : items;
  const rankMarkup = (items, emptyText, kind) => {
    if (!items.length) return `<p class="stats-empty">${escapeHtml(emptyText)}</p>`;
    const measure = kind === "author" && items.some((item) => item.minutes) ? "minutes" : "books";
    const max = Math.max(...items.map((item) => item[measure]));
    return items.map((item) =>
      `<button class="stats-rank" type="button" data-rank-kind="${kind}" data-rank-key="${escapeHtml(item.key)}" aria-haspopup="dialog"><div class="stats-rank-copy"><strong>${escapeHtml(item.key)}</strong><span>${escapeHtml(formatBookCount(item.books))}${item.minutes ? ` · ${escapeHtml(formatReadingDuration(item.minutes))}` : ""}</span></div><div class="stats-rank-track"><span style="width:${Math.max(4, Math.round((item[measure] / max) * 100))}%"></span></div></button>`
    ).join("");
  };
  const anyGenres = books.some((book) => bookGenres(book).length);
  $("#stats-genres").innerHTML = rankMarkup(rank((book) => bookGenres(book)).slice(0, 6),
    anyGenres ? "V tomto období nie sú knihy so žánrom." : "Knihy zatiaľ nemajú žánre. Doplníš ich v profile cez „Údaje o knihách“.", "genre");
  $("#stats-authors").innerHTML = rankMarkup(byTime(rank((book) => book.author ? [book.author] : [])).slice(0, 5),
    "V tomto období zatiaľ nie sú žiadne knihy.", "author");

  // ---- Records and curiosities ----
  const records = [];
  const addRecord = (label, value, note, bookId = "") => records.push({ label, value, note, bookId });
  const longestSession = sessions.reduce((best, entry) => !best || entry.minutes > best.minutes ? entry : best, null);
  if (longestSession) addRecord("Najdlhšie čítanie", formatReadingDuration(longestSession.minutes), `${longestSession.book.title} · ${shortDate(longestSession.date.getTime())}`, longestSession.book.id);
  const periodDays = new Map();
  for (const entry of sessions) periodDays.set(dayKey(entry.date), (periodDays.get(dayKey(entry.date)) || 0) + entry.minutes);
  const bestDay = [...periodDays.entries()].sort((left, right) => right[1] - left[1])[0];
  if (bestDay) addRecord("Najviac za jeden deň", formatReadingDuration(bestDay[1]), shortDate(bestDay[0]));
  const weekdayMinutes = Array.from({ length: 7 }, () => 0);
  for (const entry of sessions) weekdayMinutes[(entry.date.getDay() + 6) % 7] += entry.minutes;
  const bestWeekday = weekdayMinutes.indexOf(Math.max(...weekdayMinutes));
  if (sessions.length) addRecord("Najčastejší deň čítania", ["pondelok", "utorok", "streda", "štvrtok", "piatok", "sobota", "nedeľa"][bestWeekday], `${formatReadingDuration(weekdayMinutes[bestWeekday])} spolu`);
  const withPages = completedList.filter((book) => Number(book.totalPages) > 0);
  if (withPages.length) {
    const longest = withPages.reduce((best, book) => Number(book.totalPages) > Number(best.totalPages) ? book : best);
    const shortest = withPages.reduce((best, book) => Number(book.totalPages) < Number(best.totalPages) ? book : best);
    addRecord("Najdlhšia dočítaná kniha", `${longest.totalPages} strán`, longest.title, longest.id);
    if (shortest.id !== longest.id) addRecord("Najkratšia dočítaná kniha", `${shortest.totalPages} strán`, shortest.title, shortest.id);
    addRecord("Priemerná dĺžka knihy", `${Math.round(withPages.reduce((total, book) => total + Number(book.totalPages), 0) / withPages.length)} strán`, `z ${formatBookCount(withPages.length)}`);
  }
  const durations = completedList.map((book) => {
    const first = (Array.isArray(book.sessions) ? book.sessions : []).reduce((earliest, session) => {
      const time = Date.parse(session.date);
      return Number.isFinite(time) && (!earliest || time < earliest) ? time : earliest;
    }, 0);
    const done = bookCompletedTime(book);
    return first && done >= first ? { book, days: Math.max(1, Math.round((dayKey(new Date(done)) - dayKey(new Date(first))) / 86400000) + 1) } : null;
  }).filter(Boolean);
  if (durations.length) {
    const fastest = durations.reduce((best, entry) => entry.days < best.days ? entry : best);
    addRecord("Najrýchlejšie dočítaná", formatDayCount(fastest.days), fastest.book.title, fastest.book.id);
    addRecord("Priemerne na jednu knihu", formatDayCount(Math.round(durations.reduce((total, entry) => total + entry.days, 0) / durations.length)), "od prvého čítania po dočítanie");
  }
  const pausedCount = books.filter((book) => book.status === "Pozastavené").length;
  if (pausedCount) addRecord("Pozastavené knihy", String(pausedCount), "čakajú, kým sa k nim vrátiš");
  const dnfCount = books.filter((book) => book.status === "Nedočítané").length;
  if (dnfCount) addRecord("Nedočítané knihy", String(dnfCount), "nie každá kniha musí sadnúť");
  const dnfBooks = books.filter((book) => book.status === "Nedočítané");
  const reasonCounts = new Map();
  for (const book of dnfBooks) {
    for (const reason of Array.isArray(book.dnfReasons) ? book.dnfReasons : []) reasonCounts.set(reason, (reasonCounts.get(reason) || 0) + 1);
  }
  const topReason = [...reasonCounts.entries()].sort((left, right) => right[1] - left[1])[0];
  if (topReason) addRecord("Najčastejší dôvod nedočítania", topReason[0], `${topReason[1]}× medzi nedočítanými`);
  const dnfProgress = dnfBooks.filter((book) => Number(book.totalPages) > 0)
    .map((book) => Math.min(100, Math.round(((Number(book.dnfPage) || Number(book.currentPage) || 0) / Number(book.totalPages)) * 100)));
  if (dnfProgress.length) {
    addRecord("Nedočítané knihy končia pri", `${Math.round(dnfProgress.reduce((total, value) => total + value, 0) / dnfProgress.length)} %`, "priemerný pokrok pri odložení");
  }
  $("#stats-records").innerHTML = records.length ? records.map((record) => {
    const body = `<small>${escapeHtml(record.label)}</small><strong>${escapeHtml(record.value)}</strong><span>${escapeHtml(record.note)}</span>`;
    return record.bookId ?
      `<button class="stats-record" type="button" data-book-details="${escapeHtml(record.bookId)}">${body}</button>` :
      `<div class="stats-record">${body}</div>`;
  }).join("") : `<p class="stats-empty">V tomto období zatiaľ nie je z čoho počítať. Zapni stopky alebo doplň čítanie.</p>`;
}

// Days (local calendar) with a reading entry.
export function readingDayNumbers() {
  const dayNumbers = new Set();
  for (const book of books) {
    for (const session of Array.isArray(book.sessions) ? book.sessions : []) {
      if (!session.date || !(Number(session.minutes) > 0)) continue;
      const date = new Date(session.date);
      if (!Number.isFinite(date.getTime())) continue;
      dayNumbers.add(localDayNumber(date));
    }
  }
  return dayNumbers;
}

export function getReadingStreaks() {
  const dayNumbers = readingDayNumbers();

  const sortedDays = [...dayNumbers].sort((left, right) => left - right);
  let longest = 0;
  let run = 0;
  let previousDay = null;
  for (const day of sortedDays) {
    run = previousDay === day - 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    previousDay = day;
  }

  const today = new Date();
  const todayNumber = Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000);
  let currentDay = dayNumbers.has(todayNumber) ? todayNumber : todayNumber - 1;
  let current = 0;
  while (dayNumbers.has(currentDay)) {
    current += 1;
    currentDay -= 1;
  }
  return { current, longest };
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
  const completedBooks = completedList.length;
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
  const booksCompletedThisYear = books.filter((book) => {
    const completedTime = bookCompletedTime(book);
    return completedTime > 0 && new Date(completedTime).getFullYear() === currentYear;
  }).length;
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
  $("#reading-challenge-percent").textContent = `${challengeProgress} %`;
  $("#reading-challenge-message").textContent = booksRemaining ?
    `Ešte ${formatBookCount(booksRemaining)} a cieľ je splnený.` :
    "Výzva splnená — krásny čitateľský rok!";
  $("#current-reading-streak").textContent = formatDayCount(streaks.current);
  $("#longest-reading-streak").textContent = formatDayCount(streaks.longest);
  $("#profile-stats").innerHTML = [
    [books.length, "kníh v knižnici"],
    [booksCompletedThisYear, `dočítaných v roku ${currentYear}`],
    [formatDayCount(streaks.current), "aktuálna séria"]
  ].map(([value, label]) => `<div class="profile-stat"><strong>${escapeHtml(value)}</strong><small>${escapeHtml(label)}</small></div>`).join("");
  const pagesPerHour = pageMinutes ? Math.round((pagesRead * 60) / pageMinutes) : 0;
  const metrics = [
    { icon: '<svg viewBox="0 0 24 24"><path d="M4.5 6.5c2.8-1 5.3-.5 7.5 1.5 2.2-2 4.7-2.5 7.5-1.5v11c-2.8-1-5.3-.5-7.5 1.5-2.2-2-4.7-2.5-7.5-1.5z"></path><path d="m8.5 13 2 2 4-4"></path></svg>', key: "books", label: "Prečítané knihy", value: completedBooks, note: period === "all" ? "v knižnici" : periodLabel },
    { icon: '<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4 4v13H6z"></path><path d="M14 3.5v4h4m-9 4h6m-6 3h6m-6 3h4"></path></svg>', key: "pages", label: "Prečítané strany", value: pagesRead, note: "zo záznamov s rozsahom strán" },
    { icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"></circle><path d="M12 7v5l3.5 2"></path></svg>', key: "time", label: "Čas s knihou", value: formatReadingDuration(totalMinutes), note: `${sessions.length} čitateľských záznamov` },
    { icon: '<svg viewBox="0 0 24 24"><path d="M5 17 17 5"></path><path d="M8 5h9v9"></path><path d="M5 5v4m0 10h4"></path></svg>', key: "pace", label: "Tempo čítania", value: `${pagesPerHour} str./h`, note: "pri záznamoch so známym rozsahom strán" },
    { icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"></circle><path d="M12 2.5v2m0 15v2m9.5-9.5h-2m-15 0h-2m16.2-6.7-1.4 1.4M6.7 17.3l-1.4 1.4m13.4 0-1.4-1.4M6.7 6.7 5.3 5.3"></path></svg>', key: "days", label: "Čitateľské dni", value: readingDays, note: "dni so zaznamenaným čítaním" },
    { icon: '<svg viewBox="0 0 24 24"><path d="M20.2 8.8c0 4.2-8.2 10.1-8.2 10.1S3.8 13 3.8 8.8A4.3 4.3 0 0 1 12 6.4a4.3 4.3 0 0 1 8.2 2.4Z"></path><path d="M8 12h2l1.2-2.2 1.7 4.4 1.1-2.2H16"></path></svg>', key: "average", label: "Priemer na deň", value: readingDays ? formatReadingDuration(Math.round(totalMinutes / readingDays)) : "0 min", note: "v dňoch, keď sa čítalo" }
  ];
  $("#reading-stats-grid").innerHTML = metrics.map(({ key, icon, label, value, note }) =>
    `<button class="reading-stat" type="button" data-stat-detail="${key}" aria-haspopup="dialog"><div class="reading-stat-heading"><span class="reading-stat-icon" aria-hidden="true">${icon}</span><span>${label}</span></div><div class="reading-stat-value">${escapeHtml(value)}</div><div class="reading-stat-note">${escapeHtml(note)}</div><span class="reading-stat-more">Zobraziť podrobnosti ›</span></button>`
  ).join("");

  renderStatsInsights(period, sessions, completedList, allSessions);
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

function openStatsDetail(key) {
  if (!statsDetailData) return;
  const { period, sessions, completedList } = statsDetailData;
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
  const totalPages = bookRows.reduce((total, row) => total + row.pages, 0);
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
    summary = `Spolu <strong>${totalPages} strán</strong> zo záznamov so známym rozsahom strán.`;
    const maxPages = Math.max(0, ...bookRows.map((entry) => entry.pages));
    rows = bookRows.filter((entry) => entry.pages > 0).sort((left, right) => right.pages - left.pages).map((entry) => row({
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

  $("#stats-genres").addEventListener("click", openRankFromClick);

  $("#stats-authors").addEventListener("click", openRankFromClick);

  statsDetailDialog.addEventListener("click", (event) => {
    const all = event.target.closest("[data-rank-all]");
    if (!all) return;
    statsDetailDialog.close();
    showLibraryFiltered(all.dataset.rankAll, all.dataset.rankKey);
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
    localStorage.setItem("tycitaj-year-goal", String(goal));
    goalDialog.close();
    renderReadingStats();
    showToast(`Ročný cieľ je nastavený na ${goal} kníh.`);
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
