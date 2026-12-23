// Series of a book: found by the server, shown in the book detail with the volumes that are missing, edited by hand.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { loadBooks, openBookDetails } from "../core/actions.js";
import { api } from "../core/api.js";
import { foldText, sameName } from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { bookDetailsDialog } from "../core/elements.js";
import { EDIT_ICON } from "../core/icons.js";
import { books, demoMode } from "../core/state.js";
import { showToast } from "../core/toast.js";
import { openAddVolume } from "./book-form.js";
import { cleanSeriesName, cleanSeriesNumber, lookupSeries, manualSeriesFields, seriesFields } from "./series-lookup.js";

const words = (value) => foldText(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function sameTitle(left, right) {
  const a = words(left);
  const b = words(right);
  return Boolean(a && b) && (a === b || Math.min(a.length, b.length) >= 6 && (a.startsWith(`${b} `) || b.startsWith(`${a} `)));
}

function sameAuthor(left, right) {
  const known = new Set(words(left.author).split(" ").filter((word) => word.length > 2));
  return !known.size || !right.author || words(right.author).split(" ").some((word) => known.has(word));
}

// All volumes in order: { number, title, book } with the book from the library, or without one when it is missing.
export function seriesVolumes(book) {
  const name = cleanSeriesName(book.series);
  if (!name) return [];
  const inLibrary = books.filter((item) => sameName(cleanSeriesName(item.series), name));
  // The list found for any book of the series serves them all.
  const known = [book, ...inLibrary].map((item) => item.seriesVolumes).find((list) => Array.isArray(list) && list.length) || [];
  const used = new Set();
  const volumes = known.map((volume) => {
    const hit = inLibrary.find((item) => !used.has(item.id) && sameTitle(item.title, volume.title)) ||
      inLibrary.find((item) => !used.has(item.id) && volume.number > 0 && Number(item.seriesNumber) === volume.number && !known.some((other) => sameTitle(other.title, item.title))) ||
      books.find((item) => !used.has(item.id) && !item.series && sameTitle(item.title, volume.title) && sameAuthor(book, item));
    if (hit) used.add(hit.id);
    return { number: volume.number, title: hit ? hit.title : volume.title, book: hit || null };
  });
  for (const item of inLibrary) if (!used.has(item.id)) volumes.push({ number: Number(item.seriesNumber) || 0, title: item.title, book: item });
  return volumes.sort((left, right) => (left.number || 1e6) - (right.number || 1e6) || left.title.localeCompare(right.title, "sk"));
}

// A volume shows only what applies: read, owned; one that is not in the library is missing.
function volumeState(item) {
  if (!item) return "Chýba";
  const read = item.status === "Prečítané" ? "Prečítané" : item.status === "Čítam" || item.status === "Pozastavené" ? "Rozčítané" : "";
  const owned = item.ownership === "Vlastním";
  return read && owned ? `${read} · vlastním` : read || (owned ? "Vlastním" : "");
}

export function seriesMarkup(book) {
  const name = cleanSeriesName(book.series);
  const form = `<form class="bd-series-form" id="series-form" novalidate hidden>
      <div class="field"><label for="series-name">Séria</label><input class="form-control" id="series-name" maxlength="120" value="${escapeHtml(name)}"></div>
      <div class="field"><label for="series-number">Diel</label><input class="form-control" id="series-number" type="number" min="0" max="999" step="0.5" inputmode="decimal" value="${Number(book.seriesNumber) || ""}"></div>
      <div class="bd-series-form-actions"><button class="button" type="button" data-series-cancel>Zrušiť</button><button class="button primary" type="submit">Uložiť</button></div>
    </form>`;
  if (!name) return `<div class="bd-series-box is-empty"><button class="button quiet" type="button" data-series-edit>${EDIT_ICON}<span>Pridať do série</span></button>${form}</div>`;
  const volumes = seriesVolumes(book);
  const read = volumes.filter((volume) => volume.book && volume.book.status === "Prečítané").length;
  const missing = volumes.filter((volume) => !volume.book).length;
  const summary = volumes.length > 1 ? [`Prečítané ${read} z ${volumes.length}`, missing ? `chýba ${missing}` : ""].filter(Boolean).join(" · ") : "";
  const rows = volumes.map((volume) => {
    const current = volume.book && volume.book.id === book.id;
    const state = volumeState(volume.book);
    const target = current ? " disabled" : volume.book ? ` data-series-book="${escapeHtml(volume.book.id)}"` :
      ` data-series-add="${escapeHtml(volume.title)}" data-series-add-number="${volume.number}" title="Pridať knihu do knižnice"`;
    return `<button class="bd-series-row${current ? " is-current" : ""}${volume.book ? "" : " is-missing"}" type="button"${target}><span class="bd-series-no">${volume.number || "–"}</span><span class="bd-series-title">${escapeHtml(volume.title)}</span>${state ? `<small>${escapeHtml(state)}</small>` : ""}</button>`;
  }).join("");
  return `<div class="bd-series-box"><h3 class="book-details-section-title">Séria</h3><p class="bd-series-name"><span>${escapeHtml(name)}</span>${Number(book.seriesNumber) > 0 ? `<span class="bd-chip">${escapeHtml(`${Number(book.seriesNumber)}. diel`)}</span>` : ""}<button class="bd-series-edit" type="button" data-series-edit aria-label="Upraviť sériu a diel" title="Upraviť sériu a diel">${EDIT_ICON}</button></p>${form}${summary ? `<p class="bd-series-summary">${escapeHtml(summary)}</p>` : ""}${volumes.length > 1 ? `<div class="bd-series">${rows}</div>` : ""}</div>`;
}

const lookingFor = new Set();

// Called when a book detail opens: a book nobody has checked yet is looked up once.
export async function completeSeries(book) {
  if (demoMode || !navigator.onLine || book.seriesChecked || lookingFor.has(book.id)) return;
  lookingFor.add(book.id);
  try {
    const found = await lookupSeries(book);
    await saveSeries(book.id, (current) => current.seriesChecked ? null : seriesFields(current, found));
  } catch (error) {
    console.warn("Sériu sa nepodarilo zistiť.", error);
  } finally {
    lookingFor.delete(book.id);
  }
}

async function saveSeries(bookId, change) {
  const current = books.find((item) => item.id === bookId);
  const fields = current && change(current);
  if (!fields) return;
  await api(`/api/books/${encodeURIComponent(bookId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...current, ...fields })
  });
  await loadBooks();
  const updated = books.find((item) => item.id === bookId);
  const box = $("#book-details-content .bd-series-box");
  if (!updated || !box || !bookDetailsDialog.open || $("#book-details-content").dataset.bookId !== bookId) return;
  // Only the part with the series is drawn again, and not under the hands of a reader who is just writing it.
  if ($("#series-form") && !$("#series-form").hidden && fields.seriesVolumes) return;
  box.outerHTML = seriesMarkup(updated);
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupSeries() {
  const content = $("#book-details-content");
  const openForm = (open) => {
    $("#series-form").hidden = !open;
    content.querySelector("[data-series-edit]").hidden = open;
  };

  content.addEventListener("click", (event) => {
    if (event.target.closest("[data-series-edit]")) return openForm(true);
    if (event.target.closest("[data-series-cancel]")) return openForm(false);
    const add = event.target.closest("[data-series-add]");
    if (add) {
      const book = books.find((item) => item.id === content.dataset.bookId);
      bookDetailsDialog.close();
      openAddVolume({ title: add.dataset.seriesAdd, author: book ? book.author : "", series: book ? book.series : "", seriesNumber: add.dataset.seriesAddNumber });
      return;
    }
    // Jump to another volume of the series straight from the book detail.
    const row = event.target.closest("[data-series-book]");
    const next = row && books.find((book) => book.id === row.dataset.seriesBook);
    if (!next) return;
    openBookDetails(next);
    content.scrollTop = 0;
  });

  content.addEventListener("submit", async (event) => {
    if (event.target.id !== "series-form") return;
    event.preventDefault();
    const bookId = content.dataset.bookId;
    const series = cleanSeriesName($("#series-name").value);
    const seriesNumber = series ? cleanSeriesNumber($("#series-number").value) : 0;
    $("#series-form").hidden = true;
    try {
      await saveSeries(bookId, (current) => ({ ...manualSeriesFields(current, series), series, seriesNumber }));
      showToast("Séria je uložená.", "ok");
      const book = books.find((item) => item.id === bookId);
      if (book && series) void completeSeries(book);
    } catch (error) {
      $("#series-form").hidden = false;
      showToast(`Sériu sa nepodarilo uložiť: ${error.message}`, "warn");
    }
  });
}
