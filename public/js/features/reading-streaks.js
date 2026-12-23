// Days with reading and the streaks they make.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { localDayNumber } from "../core/format.js";
import { books } from "../core/state.js";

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
