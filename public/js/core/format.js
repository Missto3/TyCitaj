// Formatting of durations, dates and counts.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./icons.js"; // load order, see docs/ARCHITECTURE.md
import { uiLocale } from "./i18n.js";

export function formatReadingDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? `${hours} h ${remainder} min` : `${remainder} min`;
}

export function formatDayCount(days) {
  return `${days} ${days === 1 ? "deň" : days > 1 && days < 5 ? "dni" : "dní"}`;
}

export function formatBookCount(booksCount) {
  return `${booksCount} ${booksCount === 1 ? "kniha" : booksCount > 1 && booksCount < 5 ? "knihy" : "kníh"}`;
}

export function dayKey(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function shortDate(time, withYear = true) {
  return new Date(time).toLocaleDateString(uiLocale(), withYear ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" });
}

export const localDayNumber = (date) => Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);

export function formatClock(totalSeconds) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

export function relativeDayLabel(time) {
  if (!time) return "";
  const today = new Date(new Date().toDateString()).getTime();
  const day = new Date(new Date(time).toDateString()).getTime();
  const diff = Math.round((today - day) / 86400000);
  return diff <= 0 ? "dnes" : diff === 1 ? "včera" : `pred ${diff} dňami`;
}

export function dateFieldValue(value) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) return dateFieldValue("");
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// ---- Oslava na celú obrazovku: séria dní čítania a dočítaná kniha ----
export const todayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
};
