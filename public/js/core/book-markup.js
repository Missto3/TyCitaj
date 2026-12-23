// Small pieces of markup of a book used in several places: stars, cover.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { escapeHtml } from "./dom.js";

// A star as SVG. The filled part matches the area of the star, not the width of its box,
// so 0.25, 0.5 and 0.75 can be told apart (with the ★ character a quarter fell almost into empty space).
export function starSvg(kind) {
  return `<svg class="star-${kind}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 1.7 15 8.77 22.65 9.44 16.85 14.48 18.58 21.96 12 18 5.42 21.96 7.15 14.48 1.35 9.44 9 8.77Z"></path></svg>`;
}

// Fill width (in % of the star) for an area share of 0 to 1; the table goes by 0.05 for the shape in starSvg.
export function starFillWidth(fraction) {
  const table = [0, 23, 27.9, 31, 34, 37.1, 40.2, 42.9, 45.4, 47.8, 50, 52.2, 54.5, 57.1, 59.8, 62.8, 65.9, 69, 72, 76.9, 100];
  const value = Math.max(0, Math.min(1, Number(fraction) || 0)) * 20;
  const index = Math.min(19, Math.floor(value));
  const x = table[index] + (table[index + 1] - table[index]) * (value - index);
  return `${Math.round(x * 10) / 10}%`;
}

export function starIcon(fraction) {
  return `<span class="star">${starSvg("empty")}<span class="star-fill" style="width:${starFillWidth(fraction)}">${starSvg("full")}</span></span>`;
}

export function starRow(value) {
  return [1, 2, 3, 4, 5].map((star) => starIcon(value - star + 1)).join("");
}

export function timerBookCover(book) {
  if (book && book.cover) return `<img src="${escapeHtml(book.cover)}" alt="">`;
  const initial = book && book.title ? book.title.trim().slice(0, 1).toLocaleUpperCase("sk") : "✦";
  return `<span class="timer-cover-placeholder${book ? "" : " timer-cover-empty"}">${escapeHtml(initial || "✦")}</span>`;
}
