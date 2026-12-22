// Shelves and tags: selection, shelf dialog, book picker.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import {
  books, currentAccount, customShelves, demoMode, editingShelfId, setCustomShelves, setEditingShelfId, setShelfKey,
  setShelfSelection, setShelvesLoaded, shelfKey, shelfSelection
} from "../core/state.js";
import { showToast } from "../core/toast.js";
import { askConfirm, confirmChoice } from "../core/dialogs.js";
import { syncDropdown } from "../core/dropdown.js";
import { bookGenres, bookTags, foldText, matchesOwnership, returnedLoan, sameName } from "../core/book-model.js";
import { createLocalId } from "../core/offline-queue.js";
import { driveMode } from "../core/drive-sync.js";
import { api } from "../core/api.js";
import { readMartinusInfoCache } from "./catalog-sync.js";
import { isLoanKind } from "./loans.js";
import { externalRating } from "./ratings.js";
import {
  markShelfMoveBook, moveShelfBook, renderShelfSheet, setShelfDecor, setShelfMoveBook, shelfDecorList, shelfFigure,
  shelfMoveBook, shelfSheetTab
} from "./shelf-3d.js";
import { openBook3d } from "./book-3d.js";
import {
  openShareDialog, ownSharesCache, scheduleShareRefresh, setFollowSyncAt, setOwnSharesCache, syncFollowedShelves
} from "./shelf-sharing.js";
import { renderNowReading, setFeaturedBookId } from "./now-reading.js";
import { openBookDetails } from "./book-details.js";
import {
  importFromMartinus, lookupBooks, openAddBookWithIsbn, openBook, searchTitleOnMartinus, setAddMethod, setChoiceValue,
  updateLoanFields
} from "./book-form.js";
import { startShelfScan } from "./isbn-scanner.js";
import { loadBooks, render } from "../app/render.js";
import { showView } from "../app/navigation.js";

// Only shelves the user created. Book tags alone do not create a shelf
// (filtering by them is possible in All books).
export function allCustomShelves() {
  return customShelves.map((shelf) => ({ ...shelf, key: `shelf:${shelf.id}` }));
}

export function shelfMatcher(shelf) {
  if (shelf.kind === "tag") return (book) => bookTags(book).some((tag) => sameName(tag, shelf.name));
  const filter = shelf.filter || {};
  return (book) => (!filter.status || book.status === filter.status) &&
    matchesOwnership(book, filter.ownership || "") &&
    (!filter.format || book.format === filter.format) &&
    (!filter.genre || bookGenres(book).includes(filter.genre)) &&
    (!filter.tag || bookTags(book).some((tag) => sameName(tag, filter.tag)));
}

const PRESET_SHELVES = ["Čítam", "Chcem čítať", "Prečítané"];

const MORE_STATUSES = ["Pozastavené", "Nedočítané", "Čaká na vydanie"];

// System shelf: borrowed books (for example from a library) that are already returned. Their statistics stay.
const RETURNED_SHELF = "Vrátené do knižnice";

const isReturnedBook = (book) => Boolean(returnedLoan(book));

// Current shelf: name, book test and the saved shelf (for a custom one).
export function currentShelf() {
  const [kind, ...rest] = shelfKey.split(":");
  const value = rest.join(":");
  if (kind === "status" && [...PRESET_SHELVES, ...MORE_STATUSES].includes(value)) {
    return { key: shelfKey, name: value, matches: (book) => book.status === value };
  }
  if (kind === "loan") return { key: "loan", name: "Mám požičané", matches: (book) => isLoanKind(book, "borrowed") };
  if (kind === "lent") return { key: "lent", name: "Požičané niekomu", matches: (book) => isLoanKind(book, "lent") };
  if (kind === "returned") return { key: "returned", name: RETURNED_SHELF, matches: isReturnedBook };
  const shelf = allCustomShelves().find((item) => item.key === shelfKey);
  if (shelf) return { key: shelfKey, name: shelf.name, matches: shelfMatcher(shelf), shelf };
  return { key: "status:Čítam", name: "Čítam", matches: (book) => book.status === "Čítam" };
}

export function selectShelf(key) {
  setShelfKey(key);
  localStorage.setItem("tycitaj-shelf", key);
  closeShelfFilterPanels();
  render();
}

export function updateShelfFilterControls() {
  const current = currentShelf();
  const count = (matches) => books.filter(matches).length;
  const chip = (key, name, matches, extraClass = "") =>
    `<button class="shelf-chip${extraClass}" type="button" data-shelf-key="${escapeHtml(key)}" aria-pressed="${key === current.key}">${escapeHtml(name)}<span>${count(matches)}</span></button>`;
  const custom = allCustomShelves();
  const visibleCustom = custom.slice(0, 3);
  const hiddenSelected = current.key !== "loan" && current.key !== "lent" && !PRESET_SHELVES.some((status) => current.key === `status:${status}`) &&
    !visibleCustom.some((shelf) => shelf.key === current.key);
  const moreIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6"></circle><circle cx="12" cy="12" r="1.6"></circle><circle cx="18.5" cy="12" r="1.6"></circle></svg>';
  const chipsHtml = [
    ...PRESET_SHELVES.map((status) => chip(`status:${status}`, status, (book) => book.status === status)),
    chip("loan", "Mám požičané", (book) => isLoanKind(book, "borrowed")),
    ...(current.key === "lent" || books.some((book) => isLoanKind(book, "lent")) ? [chip("lent", "Požičané niekomu", (book) => isLoanKind(book, "lent"))] : []),
    ...visibleCustom.map((shelf) => chip(shelf.key, shelf.name, shelfMatcher(shelf), " is-custom")),
    `<button class="shelf-chip shelf-more${hiddenSelected ? " has-active" : ""}" id="shelf-more" type="button" aria-expanded="${!$("#shelf-more-panel").hidden}" aria-controls="shelf-more-panel" aria-label="Ďalšie poličky" title="Ďalšie poličky">${moreIcon}</button>`
  ].join("");
  if ($("#shelf-chips").renderedHtml !== chipsHtml) {
    $("#shelf-chips").renderedHtml = chipsHtml;
    $("#shelf-chips").innerHTML = chipsHtml;
  }
  const option = (key, name, matches) =>
    `<button type="button" data-shelf-key="${escapeHtml(key)}" aria-pressed="${key === current.key}">${escapeHtml(name)}<span>${count(matches)}</span></button>`;
  const panelHtml = `<div class="shelf-more-group"><small>Moje poličky</small><div class="shelf-more-options">${custom.map((shelf) =>
        option(shelf.key, shelf.name, shelfMatcher(shelf))).join("")}<button class="shelf-new" type="button" data-shelf-new>+ Nová polička</button></div></div>` +
    `<div class="shelf-more-group"><small>Ďalšie stavy</small><div class="shelf-more-options">${MORE_STATUSES.map((status) =>
          option(`status:${status}`, status, (book) => book.status === status)).join("")}${option("returned", RETURNED_SHELF, isReturnedBook)}</div></div>`;
  if ($("#shelf-more-panel").renderedHtml !== panelHtml) {
    $("#shelf-more-panel").renderedHtml = panelHtml;
    $("#shelf-more-panel").innerHTML = panelHtml;
  }
  const actionIcon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>`;
  const shareAction = demoMode ? "" : `<button class="button quiet" type="button" data-shelf-share>${actionIcon("M12 15V4M8 8l4-4 4 4M5 13v6h14v-6")}Zdieľať</button>`;
  // Chcem čítať: bookshop, book in hand. ISBN scanner straight from there, several books in a row too.
  const scanAction = current.key === "status:Chcem čítať" ? `<button class="button quiet" type="button" data-shelf-scan>${actionIcon("M4 8V5h4M16 5h4v3M20 16v3h-4M8 19H4v-3M7 9v6m3-6v6m3-6v6m3-6v6")}Načítať ISBN</button>` : "";
  const actions = scanAction + (current.shelf ? `${current.shelf.kind === "tag" ? `<button class="button primary" type="button" data-shelf-pick>${actionIcon("M12 5v14M5 12h14")}Pridať knihy</button>` : ""}<button class="button quiet" type="button" data-shelf-edit>${actionIcon("M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z")}Upraviť</button>` : "") + shareAction;
  if ($("#shelf-heading-actions").renderedHtml !== actions) {
    $("#shelf-heading-actions").renderedHtml = actions;
    $("#shelf-heading-actions").innerHTML = actions;
  }
  $("#shelf-title").textContent = current.shelf || current.key === "loan" || current.key === "lent" || current.key === "returned" || current.key.startsWith("status:") ? current.name : "Moja polička";
  $(".shelf-heading").classList.toggle("is-custom-shelf", Boolean(current.shelf && current.shelf.kind === "tag"));
  return current;
}

export async function loadShelves() {
  const cacheKey = `tycitaj-shelves:${currentAccount ? currentAccount.email : "demo"}`;
  try {
    const result = await api("/api/shelves");
    setCustomShelves(cleanShelves(result && result.shelves));
    localStorage.setItem(cacheKey, JSON.stringify(customShelves));
    setShelvesLoaded(true);
  } catch {
    try { setCustomShelves(JSON.parse(localStorage.getItem(cacheKey) || "[]")); } catch { setCustomShelves([]); }
  }
  render();
}

// Older shelves (moved to Drive) may have had no id or kind: without them they could not be edited or filled.
function cleanShelves(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).flatMap((item) => {
    const name = item && String(item.name || "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name || seen.has(name.toLocaleLowerCase("sk"))) return [];
    seen.add(name.toLocaleLowerCase("sk"));
    const id = /^[\w-]{1,60}$/.test(String(item.id || "")) ? String(item.id) :
      `shelf-${foldText(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "polička"}`;
    const kind = item.kind === "filter" && item.filter && typeof item.filter === "object" && Object.keys(item.filter).length ? "filter" : "tag";
    if (kind === "filter") return [{ id, name, kind, filter: item.filter }];
    return [{ ...item, id, name, kind, ...(kind === "filter" ? { filter: item.filter } : {}) }];
  });
}

export async function saveShelves(next) {
  if (!driveMode && !navigator.onLine) throw new Error("Úprava políc vyžaduje internet.");
  const result = await api("/api/shelves", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ shelves: next })
  });
  setCustomShelves(Array.isArray(result && result.shelves) ? result.shelves : next);
  scheduleShareRefresh();
  localStorage.setItem(`tycitaj-shelves:${currentAccount ? currentAccount.email : "demo"}`, JSON.stringify(customShelves));
}

// Tag change on several books (rename, shelf deletion, book picking).
export async function updateBookTags(changes) {
  for (const { book, tags } of changes) {
    await api(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...book, tags })
    });
  }
}

function fillShelfFilterOptions(filter) {
  const genres = [...new Set(books.flatMap(bookGenres))].sort((left, right) => left.localeCompare(right, "sk"));
  const tags = [...new Set(books.flatMap(bookTags))].sort((left, right) => left.localeCompare(right, "sk"));
  $("#shelf-filter-genre").innerHTML = `<option value="">Všetky žánre</option>${genres.map((genre) => `<option value="${escapeHtml(genre)}">${escapeHtml(genre)}</option>`).join("")}`;
  $("#shelf-filter-tag").innerHTML = `<option value="">Všetky štítky</option>${tags.map((tag) => `<option value="${escapeHtml(tag)}">${escapeHtml(tag)}</option>`).join("")}`;
  for (const key of ["status", "ownership", "format", "genre", "tag"]) {
    const select = $(`#shelf-filter-${key}`);
    select.value = (filter && filter[key]) || "";
    syncDropdown(select);
  }
}

// The shelf kind can be changed when editing too; going from filter to hand-picked keeps ticked the books the filter was showing.
function setShelfKind(kind) {
  document.querySelectorAll("[data-shelf-kind]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.shelfKind === kind));
    button.disabled = false;
  });
  $("#shelf-filter-fields").hidden = kind !== "filter";
  $("#shelf-books").hidden = kind !== "tag";
  $("#shelf-kind-help").textContent = kind === "filter" ?
    "Polička sa plní sama: ukáže všetky knihy, ktoré spĺňajú zvolené filtre." :
    "Zaškrtni knihy nižšie. Knihu, ktorú ešte nemáš, pridáš cez odkaz alebo ISBN.";
  applyShelfFollowLock();
}

// A shelf that follows changes from its author is not changed by hand: the author manages the books. Turning following off unlocks it.
function applyShelfFollowLock() {
  const locked = !$("#shelf-follow-row").hidden && $("#shelf-follow").checked;
  const kind = (document.querySelector('[data-shelf-kind][aria-pressed="true"]') || {}).dataset;
  const manual = !kind || kind.shelfKind !== "filter";
  $("#shelf-follow-lock").hidden = !locked;
  $("#shelf-books").hidden = !manual || locked;
  $("#shelf-kind-help").hidden = locked;
  document.querySelectorAll("[data-shelf-kind]").forEach((button) => { button.disabled = locked; });
}

function openShelfDialog(shelf = null, options = {}) {
  setEditingShelfId(shelf ? (shelf.id || shelf.key) : "");
  $("#shelf-dialog-title").textContent = shelf ? "Upraviť poličku" : "Nová polička";
  $("#shelf-name").value = shelf ? shelf.name : "";
  setShelfKind(shelf ? shelf.kind : "tag");
  fillShelfFilterOptions(shelf && shelf.filter);
  $("#shelf-delete").hidden = !shelf;
  shelfDialog.dataset.originalName = shelf ? shelf.name : "";
  setShelfSelection(new Set(shelf ? books.filter(shelfMatcher(shelf)).map((book) => book.id) : []));
  const stored = shelf && customShelves.find((item) => item.id === shelf.id);
  $("#shelf-follow-row").hidden = !(stored && stored.shareId);
  $("#shelf-follow").checked = Boolean(stored && stored.follow);
  applyShelfFollowLock();
  $("#shelf-picker-search").value = "";
  $("#shelf-picker-link").value = "";
  renderShelfPicker();
  shelfDialog.showModal();
  if (options.focusBooks && !$("#shelf-books").hidden) $("#shelf-books").scrollIntoView({ block: "start" });
  if (options.focusBooks && !$("#shelf-follow-lock").hidden) showToast("Knihy na tejto poličke spravuje autor. Ak ich chceš meniť sám, vypni odoberanie zmien.");
}

async function saveShelfDialog(event) {
  event.preventDefault();
  const shelf = await commitShelfDialog();
  if (!shelf) return;
  shelfDialog.close();
  setShelfKey(`shelf:${shelf.id}`);
  localStorage.setItem("tycitaj-shelf", shelfKey);
  showView("shelf");
  render();
  showToast(`Polička „${shelf.name}“ je uložená.`, "ok");
}

// Saves the shelf and the picked books. Returns the saved shelf, or null on an error (with a message).
async function commitShelfDialog() {
  const name = $("#shelf-name").value.replace(/\s+/g, " ").trim().slice(0, 40);
  if (!name) {
    showToast("Zadaj názov poličky.");
    return null;
  }
  const kind = document.querySelector('[data-shelf-kind][aria-pressed="true"]').dataset.shelfKind;
  const original = allCustomShelves().find((shelf) => (shelf.id || shelf.key) === editingShelfId);
  const reserved = [...PRESET_SHELVES, ...MORE_STATUSES, "Požičané", RETURNED_SHELF].some((preset) => sameName(preset, name));
  // allCustomShelves() creates new objects, so the id is compared (otherwise editing a shelf without renaming reported "už existuje").
  const taken = allCustomShelves().some((shelf) => (!original || shelf.id !== original.id) && sameName(shelf.name, name));
  if (reserved || taken) {
    showToast(`Polička „${name}“ už existuje.`);
    return null;
  }
  const filter = {};
  if (kind === "filter") {
    for (const key of ["status", "ownership", "format", "genre", "tag"]) {
      const value = $(`#shelf-filter-${key}`).value;
      if (value) filter[key] = value;
    }
    if (!Object.keys(filter).length) {
      showToast("Vyber aspoň jeden filter.");
      return null;
    }
  }
  const shelf = { id: original && original.id ? original.id : createLocalId(), name, kind, ...(kind === "filter" ? { filter } : {}) };
  // A shelf taken from a share remembers the link to its source; following changes can be turned off (a copy stays).
  const stored = original && customShelves.find((item) => item.id === original.id);
  if (kind === "tag" && stored && stored.shareId) {
    shelf.shareId = stored.shareId;
    shelf.follow = $("#shelf-follow").checked;
    shelf.syncedKeys = Array.isArray(stored.syncedKeys) ? stored.syncedKeys : [];
  }
  const next = original && original.id ? customShelves.map((item) => item.id === original.id ? shelf : item) : [...customShelves, shelf];
  const submit = $("#shelf-form button[type='submit']");
  submit.disabled = true;
  try {
    await saveShelves(next);
    // Hand-picked shelf: ticked books get the shelf tag, unticked ones lose it (also on rename).
    if (kind === "tag") {
      const oldName = original && original.kind === "tag" ? original.name : "";
      const changes = books.flatMap((book) => {
        const current = bookTags(book);
        const tagged = current.some((tag) => sameName(tag, name));
        const selected = shelfSelection.has(book.id) || (!original && tagged);
        const rest = current.filter((tag) => !sameName(tag, name) && !(oldName && sameName(tag, oldName)));
        const nextTags = selected ? [...rest, name] : rest;
        const same = nextTags.length === current.length && nextTags.every((tag, index) => tag === current[index]);
        return same ? [] : [{ book, tags: nextTags }];
      });
      if (changes.length) {
        await updateBookTags(changes);
        await loadBooks();
      }
    }
    setEditingShelfId(shelf.id);
    shelfDialog.dataset.originalName = name;
    // Following turned on again: the shelf is aligned with the source at once.
    if (shelf.follow && !(stored && stored.follow)) {
      setFollowSyncAt(0);
      void syncFollowedShelves();
    }
    return shelf;
  } catch (error) {
    showToast(`Poličku sa nepodarilo uložiť: ${error.message}`);
    return null;
  } finally {
    submit.disabled = false;
  }
}

async function deleteShelf() {
  const original = allCustomShelves().find((shelf) => (shelf.id || shelf.key) === editingShelfId);
  if (!original) return;
  const tagged = original.kind === "tag" ? books.filter((book) => bookTags(book).some((tag) => sameName(tag, original.name))) : [];
  // Shared shelf: the user decides whether the shared link should keep working after the deletion.
  let shared = null;
  if (original.id && !demoMode && currentAccount && navigator.onLine) {
    try {
      if (!ownSharesCache) setOwnSharesCache((await api("/api/shares")).shares || []);
      shared = ownSharesCache.find((share) => share.shelfKey === original.key) || null;
    } catch {
      shared = null;
    }
  }
  const confirmed = await askConfirm({
    title: "Vymazať poličku?",
    message: tagged.length ?
      `Polička „${original.name}“ sa vymaže a ${tagged.length} kníh stratí jej štítok. Knihy v knižnici ostanú.` :
      `Polička „${original.name}“ sa vymaže. Knihy v knižnici ostanú.`,
    confirmLabel: "Vymazať",
    choices: shared ? [
      { value: "stop", label: "Prestať zdieľať", hint: "Zdieľaný odkaz prestane fungovať." },
      { value: "keep", label: "Ponechať zdieľaný odkaz", hint: "Odkaz bude fungovať ďalej. Keď ho otvoríš, poličku môžeš obnoviť." }
    ] : null
  });
  if (!confirmed) return;
  const stopSharing = shared && confirmChoice() === "stop";
  try {
    if (original.id) await saveShelves(customShelves.filter((shelf) => shelf.id !== original.id));
    if (stopSharing) {
      await api(`/api/shares/${encodeURIComponent(shared.id)}`, { method: "DELETE" });
      setOwnSharesCache(null);
    }
    if (tagged.length) {
      await updateBookTags(tagged.map((book) => ({ book, tags: bookTags(book).filter((tag) => !sameName(tag, original.name)) })));
      await loadBooks();
    }
    shelfDialog.close();
    selectShelf("status:Čítam");
    showToast("Polička bola vymazaná.", "ok");
  } catch (error) {
    showToast(`Poličku sa nepodarilo vymazať: ${error.message}`);
  }
}

function updateShelfBooksCount() {
  $("#shelf-books-count").textContent = shelfSelection.size ?
    `Knihy na poličke: ${shelfSelection.size}` : "Zaškrtni knihy, ktoré majú byť na poličke";
}

function renderShelfPicker() {
  const search = foldText($("#shelf-picker-search").value.trim());
  const checked = shelfSelection;
  const list = books.filter((book) => !search || foldText(`${book.title} ${book.author || ""}`).includes(search))
    .sort((left, right) => Number(checked.has(right.id)) - Number(checked.has(left.id)) || left.title.localeCompare(right.title, "sk"));
  $("#shelf-picker-list").innerHTML = list.length ? list.map((book) => {
    const cover = book.cover ? `<img src="${escapeHtml(book.cover)}" alt="" loading="lazy" decoding="async">` : escapeHtml(book.title.trim().slice(0, 1).toLocaleUpperCase("sk") || "✦");
    return `<label class="shelf-pick"><input type="checkbox" data-pick-book="${escapeHtml(book.id)}"${checked.has(book.id) ? " checked" : ""}><span class="shelf-pick-cover" aria-hidden="true">${cover}</span><span class="shelf-pick-copy"><strong>${escapeHtml(book.title)}</strong><small>${escapeHtml(book.author || "Neznámy autor")}</small></span></label>`;
  }).join("") : `<p class="book-details-empty">${books.length ? "Nenašla sa žiadna kniha." : "V knižnici zatiaľ nemáš knihy. Pridaj ich cez odkaz alebo ISBN nižšie."}</p>`;
  updateShelfBooksCount();
}

// A book that is not in the library yet: the book form with the shelf tag, status Chcem čítať
// and a search started right away from what the user entered (link, ISBN or title).
export function addNewBookToShelf(name, value) {
  const query = String(value || "").trim();
  openBook(null);
  $("#tags").value = name || "";
  renderTagSuggestions();
  setChoiceValue("status", "Chcem čítať");
  setChoiceValue("ownership", "Nevlastním");
  updateLoanFields();
  const digits = query.toUpperCase().replace(/[^0-9X]/g, "");
  if (/^https?:\/\//i.test(query)) {
    setAddMethod("link");
    $("#martinusUrl").value = query;
    void importFromMartinus();
  } else if (query && (digits.length === 10 || digits.length === 13) && /^[0-9Xx\s-]+$/.test(query)) {
    setAddMethod("isbn");
    $("#isbn").value = digits;
    void lookupBooks(`isbn:${digits}`, $("#lookup-isbn"));
  } else if (query) {
    setAddMethod("title");
    $("#title").value = query;
    void searchTitleOnMartinus();
  }
}

// "Pridať knihy": the same shelf dialog, straight at the list of books.
function openShelfPicker(name) {
  const shelf = allCustomShelves().find((item) => sameName(item.name, name));
  openShelfDialog(shelf || null, { focusBooks: true });
}

// Tag suggestions in the book form: existing shelves the book does not have yet.
export function renderTagSuggestions() {
  const current = String($("#tags").value || "").split(",").map((tag) => tag.trim()).filter(Boolean);
  const names = allCustomShelves().filter((shelf) => shelf.kind === "tag").map((shelf) => shelf.name)
    .filter((name) => !current.some((tag) => sameName(tag, name))).slice(0, 12);
  $("#tag-suggest").innerHTML = names.map((name) => `<button type="button" data-add-tag="${escapeHtml(name)}">+ ${escapeHtml(name)}</button>`).join("");
}

export function closeShelfFilterPanels() {
  $("#shelf-more-panel").hidden = true;
  $("#shelf-more").setAttribute("aria-expanded", "false");
}

// Name for a shelf taken from a share when the same name is already used (status, filter): adds the author's name or a number.
export function uniqueShelfName(title, ownerName) {
  const base = String(title || "Zdieľaná polička").replace(/\s+/g, " ").trim().slice(0, 40) || "Zdieľaná polička";
  const taken = (name) => [...PRESET_SHELVES, ...MORE_STATUSES, "Požičané", RETURNED_SHELF].some((preset) => sameName(preset, name)) ||
    customShelves.some((shelf) => sameName(shelf.name, name));
  if (!taken(base)) return base;
  if (ownerName) {
    const withOwner = `${base.slice(0, 40 - ownerName.length - 3)} (${ownerName})`;
    if (!taken(withOwner)) return withOwner;
  }
  for (let number = 2; ; number += 1) {
    const numbered = `${base.slice(0, 40 - String(number).length - 1)} ${number}`;
    if (!taken(numbered)) return numbered;
  }
}

export async function searchShelfByIsbn(isbn) {
  const book = books.find((item) => String(item.isbn || "").replace(/\D/g, "") === isbn);
  if (book) {
    showToast(`Našla sa kniha „${book.title}“.`);
    return openBookDetails(book);
  }
  const add = await askConfirm({
    title: "Kniha nie je v knižnici",
    message: `ISBN ${isbn} sa v tvojej knižnici nenašlo. Chceš knihu rovno pridať?`,
    confirmLabel: "Pridať knihu",
    cancelLabel: "Teraz nie",
    tone: "primary"
  });
  if (add) openAddBookWithIsbn(isbn);
}

const shelfDialog = $("#shelf-dialog");

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupShelves() {
  $("#book-grid").addEventListener("click", (event) => {
    // Shelf editing: a book does not open. Decorations: a figure is put behind the tapped book; a tap on a figure removes it.
    // Order: the first tap picks a book, the second (on another book) moves it to that book's place.
    const editing = document.body.classList.contains("shelf-editing");
    const decor = event.target.closest("[data-decor]");
    if (decor && editing) return setShelfDecor(shelfDecorList().filter((item, index) => index !== Number(decor.dataset.decor)));
    const spine = event.target.closest("[data-book3d]");
    if (spine && editing) {
      const id = spine.dataset.book3d;
      if (shelfSheetTab === "decor") {
        if (!shelfFigure) return showToast("Najprv vyber figúrku dole v paneli.");
        return setShelfDecor([...shelfDecorList(), { after: id, type: shelfFigure }]);
      }
      if (shelfSheetTab !== "order") return;
      if (shelfMoveBook && shelfMoveBook !== id) return moveShelfBook(shelfMoveBook, id);
      setShelfMoveBook(shelfMoveBook === id ? "" : id);
      markShelfMoveBook();
      renderShelfSheet();
      return;
    }
    if (spine) return openBook3d(books.find((book) => book.id === spine.dataset.book3d));
    const details = event.target.closest("[data-book-details]");
    if (details) {
      openBookDetails(books.find((book) => book.id === details.dataset.bookDetails));
      return;
    }
    const edit = event.target.closest("[data-edit]");
    if (edit) openBook(books.find((book) => book.id === edit.dataset.edit));
    const martinus = event.target.closest("[data-martinus]");
    if (martinus) {
      const book = books.find((item) => item.id === martinus.dataset.martinus);
      if (book) window.open(externalRating(book, readMartinusInfoCache()).url, "_blank", "noopener,noreferrer");
    }
  });

  $("#shelf-add").addEventListener("click", () => $("#add-button").click());

  $("#shelf-heading-actions").addEventListener("click", (event) => {
    const current = currentShelf();
    if (event.target.closest("[data-shelf-share]")) return void openShareDialog();
    if (event.target.closest("[data-shelf-scan]")) return void startShelfScan("");
    if (!current.shelf) return;
    if (event.target.closest("[data-shelf-pick]")) openShelfPicker(current.shelf.name);
    if (event.target.closest("[data-shelf-edit]")) openShelfDialog(current.shelf);
  });

  $("#shelf-form").addEventListener("submit", saveShelfDialog);

  $("#shelf-delete").addEventListener("click", deleteShelf);

  $("#shelf-dialog-close").addEventListener("click", () => shelfDialog.close());

  $("#shelf-follow").addEventListener("change", applyShelfFollowLock);

  $("#shelf-cancel").addEventListener("click", () => shelfDialog.close());

  document.querySelectorAll("[data-shelf-kind]").forEach((button) => button.addEventListener("click", () => {
    const kind = button.dataset.shelfKind;
    // From filter to hand-picked: the books the filter is showing now get ticked.
    if (kind === "tag" && !$("#shelf-filter-fields").hidden) {
      const filter = {};
      for (const key of ["status", "ownership", "format", "genre", "tag"]) {
        const value = $(`#shelf-filter-${key}`).value;
        if (value) filter[key] = value;
      }
      if (Object.keys(filter).length) {
        books.filter(shelfMatcher({ kind: "filter", filter })).forEach((book) => shelfSelection.add(book.id));
        renderShelfPicker();
      }
    }
    setShelfKind(kind);
  }));

  $("#shelf-picker-search").addEventListener("input", renderShelfPicker);

  $("#shelf-picker-list").addEventListener("change", (event) => {
    const box = event.target.closest("[data-pick-book]");
    if (!box) return;
    if (box.checked) shelfSelection.add(box.dataset.pickBook);
    else shelfSelection.delete(box.dataset.pickBook);
    updateShelfBooksCount();
  });

  // A book that is not in the library yet: the shelf (with the ticked books) is saved
  // and the book form opens with the tag of this shelf.
  $("#shelf-picker-new").addEventListener("click", async () => {
    const value = $("#shelf-picker-link").value;
    setShelfKind("tag");
    const shelf = await commitShelfDialog();
    if (!shelf) return;
    shelfDialog.close();
    setShelfKey(`shelf:${shelf.id}`);
    localStorage.setItem("tycitaj-shelf", shelfKey);
    showView("shelf");
    render();
    addNewBookToShelf(shelf.name, value);
  });

  $("#shelf-picker-scan").addEventListener("click", async () => {
    setShelfKind("tag");
    const shelf = await commitShelfDialog();
    if (!shelf) return;
    shelfDialog.close();
    setShelfKey(`shelf:${shelf.id}`);
    localStorage.setItem("tycitaj-shelf", shelfKey);
    showView("shelf");
    render();
    startShelfScan(shelf.name);
  });

  $("#shelf-picker-link").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    $("#shelf-picker-new").click();
  });

  $("#book-grid").addEventListener("click", (event) => {
    const current = currentShelf();
    if (!current.shelf || current.shelf.kind !== "tag") return;
    if (event.target.closest("[data-empty-pick]")) openShelfPicker(current.shelf.name);
    if (event.target.closest("[data-empty-link]")) {
      openShelfPicker(current.shelf.name);
      $("#shelf-picker-link").scrollIntoView({ block: "center" });
      $("#shelf-picker-link").focus();
    }
  });

  $("#tags").addEventListener("input", renderTagSuggestions);

  $("#tag-suggest").addEventListener("click", (event) => {
    const add = event.target.closest("[data-add-tag]");
    if (!add) return;
    const current = String($("#tags").value || "").split(",").map((tag) => tag.trim()).filter(Boolean);
    $("#tags").value = [...current, add.dataset.addTag].join(", ");
    renderTagSuggestions();
  });

  updateShelfFilterControls();

  $("#shelf-chips").addEventListener("click", (event) => {
    if (event.target.closest("#shelf-more")) {
      const open = $("#shelf-more-panel").hidden;
      $("#shelf-more-panel").hidden = !open;
      $("#shelf-more").setAttribute("aria-expanded", String(open));
      return;
    }
    const chip = event.target.closest("[data-shelf-key]");
    if (chip) selectShelf(chip.dataset.shelfKey);
  });

  $("#shelf-more-panel").addEventListener("click", (event) => {
    if (event.target.closest("[data-shelf-new]")) {
      closeShelfFilterPanels();
      openShelfDialog();
      return;
    }
    const option = event.target.closest("[data-shelf-key]");
    if (option) selectShelf(option.dataset.shelfKey);
  });

  $("#next-reads-all").addEventListener("click", () => {
    selectShelf("status:Chcem čítať");
    showView("shelf");
  });

  $("#next-reads-row").addEventListener("click", (event) => {
    const pick = event.target.closest("[data-feature-book]");
    if (!pick) return;
    setFeaturedBookId(pick.dataset.featureBook);
    renderNowReading();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}
