// Star rating: display, drag input, external rating sources.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { uiLocale } from "../core/i18n.js";
import { bookDetailsDialog } from "../core/elements.js";
import { books } from "../core/state.js";
import { showToast } from "../core/toast.js";
import { syncDropdown } from "../core/dropdown.js";
import { api } from "../core/api.js";
import { martinusIsbn } from "./catalog-sync.js";
import { openBookDetails } from "./book-details.js";
import { isMartinusUrl } from "./book-form.js";
import { loadBooks, render } from "../app/render.js";

function bookRatingInfo(book, cache) {
  if (Number(book.rating) > 0) return { value: Number(book.rating), own: true };
  if (book.martinusRating && Number(book.martinusRating.value) > 0) return { value: Number(book.martinusRating.value), own: false };
  const isbn = martinusIsbn(book);
  const key = isMartinusUrl(book.martinusUrl) ? book.martinusUrl : isbn ? `isbn:${isbn}` : "";
  const hit = key && cache[key];
  return hit && hit.info && hit.info.rating && Number(hit.info.rating.value) > 0 ? { value: Number(hit.info.rating.value), own: false } : null;
}

// On the card the stars are always the reader's rating; the Martinus rating is next to the M button.
export function cardRatingMarkup(book) {
  const value = Math.max(0, Math.min(5, Number(book.rating) || 0));
  const label = value ? value.toLocaleString(uiLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 2 }) : "";
  return `<div class="card-rating is-own${value ? "" : " is-empty"}" title="${value ? "Moje hodnotenie" : "Zatiaľ bez môjho hodnotenia"}"><span class="rating-stars" aria-hidden="true">${starRow(value)}</span>${label ? `<strong>${escapeHtml(label)}</strong>` : ""}</div>`;
}

// A star as SVG. The filled part matches the area of the star, not the width of its box,
// so 0.25, 0.5 and 0.75 can be told apart (with the ★ character a quarter fell almost into empty space).
function starSvg(kind) {
  return `<svg class="star-${kind}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 1.7 15 8.77 22.65 9.44 16.85 14.48 18.58 21.96 12 18 5.42 21.96 7.15 14.48 1.35 9.44 9 8.77Z"></path></svg>`;
}

// Fill width (in % of the star) for an area share of 0 to 1; the table goes by 0.05 for the shape in starSvg.
function starFillWidth(fraction) {
  const table = [0, 23, 27.9, 31, 34, 37.1, 40.2, 42.9, 45.4, 47.8, 50, 52.2, 54.5, 57.1, 59.8, 62.8, 65.9, 69, 72, 76.9, 100];
  const value = Math.max(0, Math.min(1, Number(fraction) || 0)) * 20;
  const index = Math.min(19, Math.floor(value));
  const x = table[index] + (table[index + 1] - table[index]) * (value - index);
  return `${Math.round(x * 10) / 10}%`;
}

function starIcon(fraction) {
  return `<span class="star">${starSvg("empty")}<span class="star-fill" style="width:${starFillWidth(fraction)}">${starSvg("full")}</span></span>`;
}

export function starRow(value) {
  return [1, 2, 3, 4, 5].map((star) => starIcon(value - star + 1)).join("");
}

// Rating by readers elsewhere: the user picks the source in the profile (Martinus, Google Books, Open Library).
// The rating number can be loaded only where there is a public data source (Martinus, Google Books, Open Library).
// The menu offers only sites from which the rating and the link can be loaded.
const textMark = (text) => `<span class="source-mark" aria-hidden="true">${text}</span>`;

// Martinus, Goodreads, Databáze knih and loading from a link only for accounts allowed on the server (BRAND_SOURCES_EMAIL).
export let brandSources;

// All accounts have the bookshop search; only accounts with brand sources see the source name and the link to it.
export let shopLookup = false;

const BRAND_RATING_SOURCES = ["martinus", "databazeknih", "goodreads"];

export function setBrandSources(enabled) {
  brandSources = Boolean(enabled);
  localStorage.setItem("tycitaj-brand-sources", brandSources ? "1" : "0");
  // Without brand sources only a Google Books link can be loaded.
  const linkHint = document.querySelector('[data-add-method="link"] small');
  if (linkHint) linkHint.textContent = brandSources ? "Adresa stránky knihy v e‑shope či katalógu" : "Adresa knihy v Google Books";
  $("#martinusUrl").placeholder = brandSources ? "https://…" : "https://books.google.com/…";
  syncRatingSource();
}

function availableRatingSources() {
  return Object.keys(RATING_SOURCES).filter((id) => brandSources || !BRAND_RATING_SOURCES.includes(id));
}

export let RATING_SOURCES;

// Default source by device language; the user can change it in the profile.
export function ratingSource() {
  const saved = localStorage.getItem("tycitaj-rating-source");
  if (availableRatingSources().includes(saved)) return saved;
  if (!brandSources) return "google";
  const language = String(navigator.language || "sk").slice(0, 2).toLowerCase();
  return { sk: "martinus", cs: "databazeknih" }[language] || "goodreads";
}

export function externalRating(book, cache) {
  const id = ratingSource();
  const source = RATING_SOURCES[id];
  const isbn = source.isbn ? martinusIsbn(book) : "";
  // Google returns irrelevant results for a bare ISBN, so it searches for the "title" and the author.
  const titleQuery = source.byTitle && book.title
    ? [`"${book.title}"`, String(book.author || "").split(/\s*[,;&]\s*|\s+a\s+/)[0]].filter(Boolean).join(" ")
    : [book.title, book.author].filter(Boolean).join(" ");
  const query = encodeURIComponent(isbn || titleQuery);
  if (id === "martinus") {
    const rating = bookRatingInfo({ ...book, rating: 0 }, cache || {});
    return { source, value: rating ? rating.value : 0, url: book.martinusUrl || `${source.search}${query}` };
  }
  const entry = (book.ratings && book.ratings[id]) || {};
  return { source, value: Number(entry.value) > 0 ? Number(entry.value) : 0, url: entry.url || `${source.search}${query}` };
}

export function ratingSourceButton(book, cache) {
  const { source, value } = externalRating(book, cache);
  const score = value ? `<span class="martinus-score">${escapeHtml(value.toLocaleString(uiLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }))}<i aria-hidden="true">${starSvg("full")}</i></span>` : "";
  const label = value ? `Hodnotenie ${value.toLocaleString(uiLocale())} z 5` : "Otvoriť knihu";
  return `<button class="martinus-action" type="button" data-martinus="${escapeHtml(book.id)}" title="${escapeHtml(`${label} · ${source.name}`)}" aria-label="${escapeHtml(`${book.title}: ${label} · ${source.name}`)}">${score}${source.mark}</button>`;
}

function syncRatingSource() {
  const select = $("#rating-source");
  const ids = availableRatingSources();
  if ([...select.options].map((option) => option.value).join() !== ids.join()) {
    select.innerHTML = ids.map((id) => `<option value="${id}">${escapeHtml(RATING_SOURCES[id].name)}</option>`).join("");
  }
  select.value = ratingSource();
  syncDropdown(select);
}

function ratingText(value) {
  return value ? `${value.toLocaleString(uiLocale(), { maximumFractionDigits: 2 })} z 5` : "Ťukni alebo potiahni prstom po hviezdičkách";
}

function ratingFillWidths(value) {
  return [1, 2, 3, 4, 5].map((star) => starFillWidth(value - star + 1));
}

export function myRatingMarkup(book) {
  const rating = Number(book.rating) || 0;
  const stars = [1, 2, 3, 4, 5].map((star) => `<span class="rs-star" aria-hidden="true">${starIcon(rating - star + 1)}</span>`).join("");
  return `<div class="bd-my-rating"><span class="bd-my-rating-title">Moje hodnotenie</span><div class="bd-rating-row"><div class="rating-slider" id="my-rating" role="slider" tabindex="0" aria-label="Moje hodnotenie knihy" aria-valuemin="0" aria-valuemax="5" aria-valuenow="${rating}" aria-valuetext="${escapeHtml(ratingText(rating))}" data-rating="${rating}">${stars}</div><button class="bd-rating-clear" type="button" data-rating-clear${rating ? "" : " hidden"}>Zrušiť hodnotenie</button></div><span class="bd-rating-note" id="book-details-my-rating-label">${escapeHtml(ratingText(rating))}</span></div>`;
}

// Rating preview while dragging (without saving).
function previewMyRating(slider, value) {
  ratingFillWidths(value).forEach((width, index) => {
    slider.children[index].querySelector(".star-fill").style.width = width;
  });
  slider.setAttribute("aria-valuenow", String(value));
  slider.setAttribute("aria-valuetext", ratingText(value));
  const label = $("#book-details-my-rating-label");
  if (label) label.textContent = ratingText(value);
}

// Finger position to rating: stars fill up to the finger, rounded to quarters, at least 0.25.
function ratingFromPointer(slider, clientX) {
  const box = slider.getBoundingClientRect();
  const ratio = (clientX - box.left) / (box.width || 1);
  return Math.max(0.25, Math.min(5, Math.round(ratio * 5 * 4) / 4));
}

export async function saveMyRating(bookId, rating) {
  const book = books.find((item) => item.id === bookId);
  if (!book || rating === (Number(book.rating) || 0)) return;
  try {
    await api(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...book, rating })
    });
    await loadBooks();
    const updated = books.find((item) => item.id === book.id);
    if (updated && bookDetailsDialog.open) {
      const scroll = $("#book-details-content").scrollTop;
      openBookDetails(updated);
      $("#book-details-content").scrollTop = scroll;
    }
    showToast(rating ? `Tvoje hodnotenie: ${rating.toLocaleString(uiLocale(), { maximumFractionDigits: 2 })} z 5.` : "Hodnotenie bolo zrušené.");
  } catch (error) {
    showToast(`Hodnotenie sa nepodarilo uložiť: ${error.message}`);
  }
}

export function ratingMarkup(rating) {
  const value = Math.max(0, Math.min(5, rating.value));
  const label = value.toLocaleString(uiLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const count = rating.count ? ` · ${rating.count} hodnotení` : "";
  return `<span class="bd-my-rating-title">Čitatelia na Martinuse</span><span class="bd-rating-line"><span class="rating-stars" aria-hidden="true">${starRow(value)}</span><strong>${escapeHtml(label)}</strong></span><span class="bd-rating-note">z 5${escapeHtml(count)}</span>`;
}

// Rating: a finger put on the stars and moved left or right changes the value by 0.25;
// it is saved when the finger lifts. Arrow keys change the value too.
let ratingDrag = null;

let ratingKeyTimer = 0;

const finishRatingDrag = (event, save) => {
  if (!ratingDrag || event.pointerId !== ratingDrag.pointerId) return;
  const { slider, value, bookId } = ratingDrag;
  ratingDrag = null;
  slider.classList.remove("is-dragging");
  if (save) void saveMyRating(bookId, value);
  else previewMyRating(slider, Number(slider.dataset.rating) || 0);
};

// An imported variable is read-only: other files change these through the functions below.
export function setShopLookup(value) {
  shopLookup = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupRatings() {
  brandSources = localStorage.getItem("tycitaj-brand-sources") === "1";
  RATING_SOURCES = {
    martinus: { name: "Martinus (SK)", mark: '<img src="/images/martinus-mark.png" alt="" aria-hidden="true">', search: "https://www.martinus.sk/search?q=", isbn: true },
    databazeknih: { name: "Databáze knih (CZ/SK)", mark: textMark("DK"), search: "https://www.databazeknih.cz/search?q=" },
    goodreads: { name: "Goodreads", mark: textMark("GR"), search: "https://www.goodreads.com/search?q=", isbn: true },

    google: { name: "Google", mark: textMark("G"), search: "https://www.google.com/search?q=", byTitle: true },
    openlibrary: { name: "Open Library", mark: textMark("OL"), search: "https://openlibrary.org/search?q=", isbn: true }
  };

  $("#book-details-content").addEventListener("pointerdown", (event) => {
    const slider = event.target.closest(".rating-slider");
    if (!slider || (event.pointerType === "mouse" && event.button !== 0)) return;
    ratingDrag = { slider, pointerId: event.pointerId, value: ratingFromPointer(slider, event.clientX), bookId: $("#book-details-content").dataset.bookId };
    slider.classList.add("is-dragging");
    try { slider.setPointerCapture(event.pointerId); } catch { /* older browser */ }
    previewMyRating(slider, ratingDrag.value);
  });

  $("#book-details-content").addEventListener("pointermove", (event) => {
    if (!ratingDrag || event.pointerId !== ratingDrag.pointerId) return;
    const value = ratingFromPointer(ratingDrag.slider, event.clientX);
    if (value === ratingDrag.value) return;
    ratingDrag.value = value;
    previewMyRating(ratingDrag.slider, value);
    if (navigator.vibrate) navigator.vibrate(4);
  });

  $("#book-details-content").addEventListener("pointerup", (event) => finishRatingDrag(event, true));

  // Vertical scrolling of the window (pan-y) cancels the drag; the rating goes back to what it was.
  $("#book-details-content").addEventListener("pointercancel", (event) => finishRatingDrag(event, false));

  $("#book-details-content").addEventListener("keydown", (event) => {
    const slider = event.target.closest(".rating-slider");
    if (!slider) return;
    const step = { ArrowRight: 0.25, ArrowUp: 0.25, ArrowLeft: -0.25, ArrowDown: -0.25 }[event.key];
    if (!step) return;
    event.preventDefault();
    const current = Number(slider.getAttribute("aria-valuenow")) || 0;
    const value = Math.max(0, Math.min(5, current + step));
    previewMyRating(slider, value);
    clearTimeout(ratingKeyTimer);
    const bookId = $("#book-details-content").dataset.bookId;
    ratingKeyTimer = setTimeout(() => { void saveMyRating(bookId, value); }, 700);
  });

  setBrandSources(brandSources);

  $("#rating-source").addEventListener("change", () => {
    localStorage.setItem("tycitaj-rating-source", $("#rating-source").value);
    syncRatingSource();
    render();
  });
}
