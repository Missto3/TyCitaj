// Records and curiosities in the statistics.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { bookCompletedTime } from "../core/book-model.js";
import { $ } from "../core/dom.js";
import { dayKey, formatBookCount, formatDayCount, formatReadingDuration, shortDate } from "../core/format.js";
import { books } from "../core/state.js";
import { recordsMarkup } from "./stats-pictures.js";

export function renderStatsRecords(sessions, completedList) {
  const records = [];
  const addRecord = (label, value, note, picture) => records.push({ label, value, note, ...picture });
  const longestSession = sessions.reduce((best, entry) => !best || entry.minutes > best.minutes ? entry : best, null);
  if (longestSession) addRecord("Najdlhšie čítanie", formatReadingDuration(longestSession.minutes), `${longestSession.book.title} · ${shortDate(longestSession.date.getTime())}`, { book: longestSession.book });
  const periodDays = new Map();
  for (const entry of sessions) periodDays.set(dayKey(entry.date), (periodDays.get(dayKey(entry.date)) || 0) + entry.minutes);
  const bestDay = [...periodDays.entries()].sort((left, right) => right[1] - left[1])[0];
  if (bestDay) addRecord("Najviac za jeden deň", formatReadingDuration(bestDay[1]), shortDate(bestDay[0]), { icon: "sun" });
  const weekdayMinutes = Array.from({ length: 7 }, () => 0);
  for (const entry of sessions) weekdayMinutes[(entry.date.getDay() + 6) % 7] += entry.minutes;
  const bestWeekday = weekdayMinutes.indexOf(Math.max(...weekdayMinutes));
  if (sessions.length) addRecord("Najčastejší deň čítania", ["pondelok", "utorok", "streda", "štvrtok", "piatok", "sobota", "nedeľa"][bestWeekday], `${formatReadingDuration(weekdayMinutes[bestWeekday])} spolu`, { week: weekdayMinutes });
  const withPages = completedList.filter((book) => Number(book.totalPages) > 0);
  if (withPages.length) {
    const longest = withPages.reduce((best, book) => Number(book.totalPages) > Number(best.totalPages) ? book : best);
    const shortest = withPages.reduce((best, book) => Number(book.totalPages) < Number(best.totalPages) ? book : best);
    addRecord("Najdlhšia dočítaná kniha", `${longest.totalPages} strán`, longest.title, { book: longest });
    if (shortest.id !== longest.id) addRecord("Najkratšia dočítaná kniha", `${shortest.totalPages} strán`, shortest.title, { book: shortest });
    addRecord("Priemerná dĺžka knihy", `${Math.round(withPages.reduce((total, book) => total + Number(book.totalPages), 0) / withPages.length)} strán`, `z ${formatBookCount(withPages.length)}`, { icon: "ruler" });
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
    addRecord("Najrýchlejšie dočítaná", formatDayCount(fastest.days), fastest.book.title, { book: fastest.book });
    addRecord("Priemerne na jednu knihu", formatDayCount(Math.round(durations.reduce((total, entry) => total + entry.days, 0) / durations.length)), "od prvého čítania po dočítanie", { icon: "hourglass" });
  }
  const pausedCount = books.filter((book) => book.status === "Pozastavené").length;
  if (pausedCount) addRecord("Pozastavené knihy", String(pausedCount), "čakajú, kým sa k nim vrátiš", { icon: "pause" });
  const dnfCount = books.filter((book) => book.status === "Nedočítané").length;
  if (dnfCount) addRecord("Nedočítané knihy", String(dnfCount), "nie každá kniha musí sadnúť", { icon: "closed" });
  const dnfBooks = books.filter((book) => book.status === "Nedočítané");
  const reasonCounts = new Map();
  for (const book of dnfBooks) {
    for (const reason of Array.isArray(book.dnfReasons) ? book.dnfReasons : []) reasonCounts.set(reason, (reasonCounts.get(reason) || 0) + 1);
  }
  const topReason = [...reasonCounts.entries()].sort((left, right) => right[1] - left[1])[0];
  if (topReason) addRecord("Najčastejší dôvod nedočítania", topReason[0], `${topReason[1]}× medzi nedočítanými`, { icon: "closed" });
  const dnfProgress = dnfBooks.filter((book) => Number(book.totalPages) > 0)
    .map((book) => Math.min(100, Math.round(((Number(book.dnfPage) || Number(book.currentPage) || 0) / Number(book.totalPages)) * 100)));
  if (dnfProgress.length) {
    addRecord("Nedočítané knihy končia pri", `${Math.round(dnfProgress.reduce((total, value) => total + value, 0) / dnfProgress.length)} %`, "priemerný pokrok pri odložení", { icon: "calendar" });
  }
  $("#stats-records").innerHTML = records.length ? recordsMarkup(records) :
    '<p class="stats-empty">V tomto období zatiaľ nie je z čoho počítať. Zapni stopky alebo doplň čítanie.</p>';
}
