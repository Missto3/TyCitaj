// Reading calendar in the statistics.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { dayKey, formatDayCount, formatReadingDuration, shortDate } from "../core/format.js";
import { uiLocale } from "../core/i18n.js";
import { CHEVRON_LEFT, CHEVRON_RIGHT } from "../core/icons.js";
import { calendarMonth, statsAnchor } from "../core/state.js";

export const MONTH_NAMES = ["jan", "feb", "mar", "apr", "máj", "jún", "júl", "aug", "sep", "okt", "nov", "dec"];

// Reading calendar: the days of a month, for a year the months of the year; one hue from light to dark.
export function renderStatsCalendar(period, allSessions) {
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
    const tiles = MONTH_NAMES.map((label, month) => {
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
}
