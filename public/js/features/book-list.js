// All books list: filters, selection and bulk edit.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { loadBooks, openBook, openBookDetails, render } from "../core/actions.js";
import { api } from "../core/api.js";
import {
  bookActivityTime, bookCompletedTime, bookGenres, bookLastReadTime, bookNotes, bookTags, foldText, loanInfo,
  matchesOwnership, sameName
} from "../core/book-model.js";
import { askConfirm, confirmChoice } from "../core/dialogs.js";
import { $, escapeHtml } from "../core/dom.js";
import { withLibraryBatch } from "../core/drive-sync.js";
import { syncDropdown } from "../core/dropdown.js";
import { formatBookCount } from "../core/format.js";
import { createLocalId } from "../core/local-book.js";
import { books, customShelves } from "../core/state.js";
import { shelfSpineView } from "../core/synced-settings.js";
import { showToast } from "../core/toast.js";
import { setShelfOrder } from "./shelf-3d.js";
import { saveShelves, updateBookTags } from "./shelf-model.js";

export let listFilters = { search: "", status: "", genre: "", ownership: "", format: "", sort: "activity" };

// More filters by book details (loans, rating, year finished, notes); they are collapsed in the panel.
const LIST_EXTRA_FILTERS = [["list-filter-person", "person"], ["list-filter-due", "due"], ["list-filter-rating", "rating"], ["list-filter-year", "year"], ["list-filter-notes", "notes"]];

// Whether a book matches the All books filters; "skip" leaves one filter out (for the counts next to its options).
function listBookMatcher(skip = "") {
  const search = foldText(listFilters.search.trim());
  return (book) => {
    if (listFilters.status && book.status !== listFilters.status) return false;
    if (!matchesOwnership(book, listFilters.ownership)) return false;
    if (listFilters.format && book.format !== listFilters.format) return false;
    if (skip !== "genre" && (listFilters.genre === "__none__" ? bookGenres(book).length : listFilters.genre && !bookGenres(book).includes(listFilters.genre))) return false;
    if (skip !== "tag" && listFilters.tag && !bookTags(book).some((tag) => sameName(tag, listFilters.tag))) return false;
    if (listFilters.person || listFilters.due) {
      const loan = loanInfo(book);
      if (!loan) return false;
      if (listFilters.person && `${loan.kind}:${loan.who}` !== listFilters.person) return false;
      if (listFilters.due) {
        if (loan.days === null) return false;
        if (listFilters.due === "late" && loan.days >= 0) return false;
        if (listFilters.due === "week" && (loan.days < 0 || loan.days > 7)) return false;
        if (listFilters.due === "month") {
          const due = new Date(`${loan.due}T00:00:00`);
          const today = new Date();
          if (due.getFullYear() !== today.getFullYear() || due.getMonth() !== today.getMonth()) return false;
        }
      }
    }
    if (listFilters.rating) {
      const rating = Number(book.rating) || 0;
      if (listFilters.rating === "rated" ? rating <= 0 : listFilters.rating === "unrated" ? rating > 0 : rating < Number(listFilters.rating)) return false;
    }
    if (listFilters.year && !(book.status === "Prečítané" && book.completedAt && String(new Date(book.completedAt).getFullYear()) === listFilters.year)) return false;
    if (listFilters.notes && Boolean(String(bookNotes(book) || "").trim()) !== (listFilters.notes === "yes")) return false;
    if (!search) return true;
    return foldText(`${book.title} ${book.author || ""} ${book.isbn || ""} ${bookGenres(book).join(" ")} ${book.loanFrom || ""} ${book.lentTo || ""} ${book.series || ""}`).includes(search);
  };
}

export function filteredListBooks() {
  const filtered = books.filter(listBookMatcher());
  const byText = (key) => (left, right) => String(left[key] || "").localeCompare(String(right[key] || ""), "sk");
  // Books without a due date go last.
  const dueRank = (book) => {
    const loan = loanInfo(book);
    return loan && loan.days !== null ? loan.days : 1e9;
  };
  const sorters = {
    activity: (left, right) => bookActivityTime(right) - bookActivityTime(left),
    read: (left, right) => bookLastReadTime(right) - bookLastReadTime(left) || byText("title")(left, right),
    title: byText("title"),
    author: (left, right) => byText("author")(left, right) || byText("title")(left, right),
    added: (left, right) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0),
    completed: (left, right) => bookCompletedTime(right) - bookCompletedTime(left),
    pages: (left, right) => (Number(right.totalPages) || 0) - (Number(left.totalPages) || 0),
    due: (left, right) => dueRank(left) - dueRank(right) || byText("title")(left, right)
  };
  return filtered.sort(sorters[listFilters.sort] || sorters.activity);
}

export function renderListFilterOptions() {
  // Counts respect the other active filters: the number in brackets = how many books will show after the choice.
  const counts = new Map();
  let withoutGenre = 0;
  const genreExists = new Set();
  const matchesOtherThanGenre = listBookMatcher("genre");
  for (const book of books) {
    const genres = bookGenres(book);
    for (const genre of genres) genreExists.add(genre);
    if (!matchesOtherThanGenre(book)) continue;
    if (!genres.length) withoutGenre += 1;
    for (const genre of genres) counts.set(genre, (counts.get(genre) || 0) + 1);
  }
  if (listFilters.genre && listFilters.genre !== "__none__" && !genreExists.has(listFilters.genre)) listFilters.genre = "";
  // The chosen genre stays in the list even when the other filters left it no book.
  if (listFilters.genre && listFilters.genre !== "__none__" && !counts.has(listFilters.genre)) counts.set(listFilters.genre, 0);
  const options = [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], "sk"));
  const html = `<option value="">Všetky žánre</option>${options.map(([genre, count]) =>
        `<option value="${escapeHtml(genre)}">${escapeHtml(genre)} (${count})</option>`).join("")}${withoutGenre || listFilters.genre === "__none__" ? `<option value="__none__">Bez žánru (${withoutGenre})</option>` : ""}`;
  const select = $("#list-filter-genre");
  if (select.renderedHtml !== html) {
    select.renderedHtml = html;
    select.innerHTML = html;
  }
  select.value = listFilters.genre;
  const tagCounts = new Map();
  const tagExists = new Set();
  const matchesOtherThanTag = listBookMatcher("tag");
  for (const book of books) {
    const matches = matchesOtherThanTag(book);
    for (const tag of bookTags(book)) {
      tagExists.add(tag);
      if (matches) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }
  const selectedTag = listFilters.tag ? [...tagExists].find((tag) => sameName(tag, listFilters.tag)) : "";
  if (listFilters.tag && !selectedTag) listFilters.tag = "";
  if (selectedTag && ![...tagCounts.keys()].some((tag) => sameName(tag, selectedTag))) tagCounts.set(selectedTag, 0);
  const tagHtml = `<option value="">Všetky štítky</option>${[...tagCounts.entries()].sort((left, right) => left[0].localeCompare(right[0], "sk"))
        .map(([tag, count]) => `<option value="${escapeHtml(tag)}">${escapeHtml(tag)} (${count})</option>`).join("")}`;
  const tagSelect = $("#list-filter-tag");
  if (tagSelect.renderedHtml !== tagHtml) {
    tagSelect.renderedHtml = tagHtml;
    tagSelect.innerHTML = tagHtml;
  }
  tagSelect.value = listFilters.tag || "";
  tagSelect.closest(".list-filter").hidden = !tagExists.size;
  // More filters: people from current loans and years finished from the books in the library.
  const fillOptions = (selector, first, entries) => {
    const optionsHtml = `<option value="">${first}</option>${entries.map(([value, text]) => `<option value="${escapeHtml(value)}">${escapeHtml(text)}</option>`).join("")}`;
    const element = $(selector);
    if (element.renderedHtml !== optionsHtml) {
      element.renderedHtml = optionsHtml;
      element.innerHTML = optionsHtml;
    }
  };
  const people = new Map();
  for (const book of books) {
    const loan = loanInfo(book);
    if (loan && loan.who) people.set(`${loan.kind}:${loan.who}`, loan.kind === "borrowed" ? `Od: ${loan.who}` : `Komu: ${loan.who}`);
  }
  if (listFilters.person && !people.has(listFilters.person)) listFilters.person = "";
  fillOptions("#list-filter-person", "Všetci", [...people.entries()].sort((left, right) => left[1].localeCompare(right[1], "sk")));
  $("#list-filter-person").closest(".list-filter").hidden = !people.size;
  const years = [...new Set(books.filter((book) => book.status === "Prečítané" && book.completedAt)
    .map((book) => String(new Date(book.completedAt).getFullYear())).filter((year) => /^\d{4}$/.test(year)))].sort().reverse();
  if (listFilters.year && !years.includes(listFilters.year)) listFilters.year = "";
  fillOptions("#list-filter-year", "Všetky roky", years.map((year) => [year, year]));
  $("#list-filter-year").closest(".list-filter").hidden = !years.length;
  for (const [id, key] of LIST_EXTRA_FILTERS) {
    $(`#${id}`).value = listFilters[key] || "";
    $(`#${id}`).classList.toggle("is-active", Boolean(listFilters[key]));
    syncDropdown($(`#${id}`));
  }
  // An active extra filter must not stay hidden in the collapsed part.
  if (LIST_EXTRA_FILTERS.some(([, key]) => listFilters[key])) $("#list-filters").classList.add("is-more");
  $("#list-more-toggle").setAttribute("aria-expanded", String($("#list-filters").classList.contains("is-more")));
  $("#list-filter-status").value = listFilters.status;
  $("#list-filter-ownership").value = listFilters.ownership;
  $("#list-filter-format").value = listFilters.format;
  $("#list-sort").value = listFilters.sort;
  for (const [id, key] of [["list-filter-status", "status"], ["list-filter-genre", "genre"], ["list-filter-ownership", "ownership"], ["list-filter-format", "format"], ["list-filter-tag", "tag"]]) {
    $(`#${id}`).classList.toggle("is-active", Boolean(listFilters[key]));
  }
  $("#list-filter-reset").hidden = !(listFilters.search || listFilters.status || listFilters.genre || listFilters.ownership || listFilters.format || listFilters.tag || LIST_EXTRA_FILTERS.some(([, key]) => listFilters[key]));
  // Filters are collapsed behind a button; the number of active ones shows in the collapsed state too.
  const activeFilters = ["status", "genre", "ownership", "format", "tag", ...LIST_EXTRA_FILTERS.map(([, key]) => key)].filter((key) => listFilters[key]).length;
  $("#list-filter-count").hidden = !activeFilters;
  $("#list-filter-count").textContent = activeFilters ? String(activeFilters) : "";
  $("#list-filter-toggle").classList.toggle("is-active", Boolean(activeFilters));
  ["list-filter-status", "list-filter-genre", "list-filter-ownership", "list-filter-format", "list-filter-tag", "list-sort"].forEach((id) => syncDropdown($(`#${id}`)));
}

// ---- Bulk edit in All books and on a shelf: pick books, then change their status, shelf or tag, or delete them ----
export let listSelect = null;

// Books on screen where the picking runs, in their order ("select all" means these).
let selectVisible = [];

let bulkMode = "add";

function setListSelect(on, firstId = "") {
  if (!on && !listSelect) return;
  listSelect = on ? new Set(firstId ? [firstId] : []) : null;
  // One bar for both tabs: it stands above the books that are being picked.
  if (on) ($("#shelf-view").classList.contains("active") ? $("#book-grid") : $("#book-list")).before($("#list-select-bar"));
  render();
}

// Another tab or another shelf: the picked books would no longer be on screen, so the picking ends.
export function endListSelect() {
  setListSelect(false);
}

export function renderListSelectBar(visible = selectVisible) {
  selectVisible = visible;
  const on = Boolean(listSelect);
  $("#list-select-bar").hidden = !on;
  for (const toggle of [$("#list-select-toggle"), $("#shelf-select-toggle")]) {
    toggle.setAttribute("aria-pressed", String(on));
    toggle.classList.toggle("is-active", on);
  }
  if (!on) return;
  const known = new Set(books.map((book) => book.id));
  for (const id of [...listSelect]) if (!known.has(id)) listSelect.delete(id);
  $("#list-select-count").textContent = `Označených: ${listSelect.size}`;
  $("#list-select-all").textContent = visible.length && visible.every((book) => listSelect.has(book.id)) ? "Zrušiť výber" : "Označiť všetky";
  document.querySelectorAll(".list-select-actions button").forEach((button) => { button.disabled = !listSelect.size; });
}

function selectedListBooks() {
  return books.filter((book) => listSelect && listSelect.has(book.id));
}

const BULK_STATUSES = ["Čítam", "Chcem čítať", "Prečítané", "Pozastavené", "Nedočítané", "Čaká na vydanie"];

function openBulkDialog(mode) {
  bulkMode = mode;
  if (mode === "status") {
    const picked = selectedListBooks();
    $("#bulk-title").textContent = "Zmeniť stav";
    $("#bulk-options").innerHTML = `<div class="bulk-group"><small>${escapeHtml(`Označených: ${picked.length}`)}</small><div class="bulk-chips">${BULK_STATUSES.map((status) =>
      `<button class="bulk-chip" type="button" data-bulk-status="${status}" aria-pressed="${picked.every((book) => book.status === status)}">${status}</button>`).join("")}</div></div>`;
    $("#bulk-new").hidden = true;
    $("#bulk-dialog").showModal();
    return;
  }
  const byName = (left, right) => left.localeCompare(right, "sk");
  const shelfNames = customShelves.filter((shelf) => shelf.kind === "tag").map((shelf) => shelf.name);
  const isShelf = (name) => shelfNames.some((shelf) => sameName(shelf, name));
  const source = mode === "add" ? [...shelfNames, ...books.flatMap(bookTags)] : selectedListBooks().flatMap(bookTags);
  const names = source.filter((name, index) => source.findIndex((other) => sameName(other, name)) === index);
  const group = (title, list) => list.length ? `<div class="bulk-group"><small>${escapeHtml(title)}</small><div class="bulk-chips">${list.sort(byName).map((name) =>
        `<button class="bulk-chip" type="button" data-bulk-tag="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join("")}</div></div>` : "";
  $("#bulk-title").textContent = mode === "add" ? "Pridať štítok alebo poličku" : "Odobrať štítok alebo poličku";
  $("#bulk-options").innerHTML = group("Poličky", names.filter(isShelf)) + group("Štítky", names.filter((name) => !isShelf(name))) ||
    `<p class="field-help">${escapeHtml(mode === "add" ? "Zatiaľ nemáš žiadne štítky ani poličky. Napíš nový názov." : "Označené knihy nemajú žiadny štítok.")}</p>`;
  $("#bulk-new").hidden = mode !== "add";
  $("#bulk-name").value = "";
  $("#bulk-dialog").showModal();
}

async function applyBulkTag(rawName, createShelf = false) {
  const name = String(rawName || "").replace(/\s+/g, " ").replace(/,/g, " ").trim().slice(0, 60);
  if (!name) return;
  const changes = [];
  for (const book of selectedListBooks()) {
    const tags = bookTags(book);
    const has = tags.some((tag) => sameName(tag, name));
    if (bulkMode === "add" && !has) changes.push({ book, tags: [...tags, name] });
    if (bulkMode === "remove" && has) changes.push({ book, tags: tags.filter((tag) => !sameName(tag, name)) });
  }
  $("#bulk-dialog").close();
  try {
    if (bulkMode === "add" && createShelf && !customShelves.some((shelf) => shelf.kind === "tag" && sameName(shelf.name, name))) {
      await saveShelves([...customShelves, { id: createLocalId(), name, kind: "tag" }]);
    }
    if (!changes.length) {
      showToast(bulkMode === "add" ? `Všetky označené knihy už „${name}“ majú.` : `Žiadna z označených kníh „${name}“ nemá.`, "ok");
      return;
    }
    // One save and one redraw for the whole batch.
    await withLibraryBatch(() => updateBookTags(changes));
    await loadBooks();
    showToast(bulkMode === "add" ? `„${name}“ pridané ku knihám: ${changes.length}.` : `„${name}“ odobrané z kníh: ${changes.length}.`, "ok");
  } catch (error) {
    showToast(error.message || "Hromadnú úpravu sa nepodarilo uložiť.", "warn");
  }
}

// A new status for all picked books. The page follows the status the same way as in the book form.
async function applyBulkStatus(status) {
  const changing = selectedListBooks().filter((book) => book.status !== status);
  $("#bulk-dialog").close();
  if (!changing.length) return showToast(`Všetky označené knihy už majú stav „${status}“.`, "ok");
  let completedAt = "";
  if (status === "Prečítané") {
    // Books read long ago must not all count as finished today, so the date is asked for.
    const confirmed = await askConfirm({
      title: "Označiť ako prečítané?",
      message: `Počet kníh: ${changing.length}. Kedy boli dočítané?`,
      confirmLabel: "Označiť",
      tone: "primary",
      choices: [
        { value: "none", label: "Už dávnejšie", hint: "Bez dátumu dočítania; v ročnej výzve sa nezapočítajú." },
        { value: "today", label: "Dnes", hint: "Dostanú dnešný dátum dočítania." }
      ]
    });
    if (!confirmed) return;
    if (confirmChoice() === "today") completedAt = new Date().toISOString();
  }
  await saveBulk(changing, (book) => {
    const total = Number(book.totalPages) || 0;
    const page = Number(book.currentPage) || 0;
    const currentPage = status === "Prečítané" ? total || page : total > 0 && page >= total ? 0 : page;
    return api(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...book, status, currentPage, completedAt })
    });
  }, `Stav zmenený na „${status}“: ${formatBookCount(changing.length)}.`);
}

async function deleteSelectedBooks() {
  const picked = selectedListBooks();
  if (!picked.length) return;
  const names = picked.slice(0, 3).map((book) => `„${book.title}“`).join(", ");
  const confirmed = await askConfirm({
    title: picked.length === 1 ? "Odstrániť knihu?" : "Odstrániť označené knihy?",
    message: `${names}${picked.length > 3 ? ` a ďalšie (${picked.length - 3})` : ""}. Odstránia sa z knižnice aj so všetkými čítacími záznamami.`,
    confirmLabel: `Odstrániť (${picked.length})`
  });
  if (!confirmed) return;
  await saveBulk(picked, (book) => api(`/api/books/${encodeURIComponent(book.id)}`, { method: "DELETE" }),
    `Odstránené z knižnice: ${formatBookCount(picked.length)}.`);
}

// One save and one redraw for the whole batch; when it is done, the picking ends.
async function saveBulk(picked, change, done) {
  try {
    await withLibraryBatch(async () => { for (const book of picked) await change(book); });
    listSelect = null;
    await loadBooks();
    showToast(done, "ok");
  } catch (error) {
    await loadBooks().catch(() => {});
    showToast(error.message || "Hromadnú úpravu sa nepodarilo uložiť.", "warn");
  }
}

// Holding a finger or the mouse on a book starts the picking with that book.
const HOLD_MS = 520;

// An imported variable is read-only: other files change these through the functions below.
export function setListFilters(value) {
  listFilters = value;
}

function setupHoldToSelect(list) {
  let hold = null;
  let held = false;
  const stop = () => {
    clearTimeout(hold && hold.timer);
    hold = null;
  };
  list.addEventListener("pointerdown", (event) => {
    held = false;
    stop();
    const target = event.target.closest("[data-book-details]");
    if (!target || listSelect || event.button !== 0) return;
    hold = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
      hold = null;
      held = true;
      if (navigator.vibrate) navigator.vibrate(12);
      setListSelect(true, target.dataset.bookDetails);
    }, HOLD_MS) };
  });
  list.addEventListener("pointermove", (event) => {
    if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 9) stop();
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) list.addEventListener(type, stop);
  // The phone opens its own menu for a held picture.
  list.addEventListener("contextmenu", (event) => { if (hold || held) event.preventDefault(); });
  // Lifting the finger is a click on the freshly drawn book: it must not cancel the pick.
  list.addEventListener("click", (event) => {
    if (!held) return;
    held = false;
    event.stopPropagation();
    event.preventDefault();
  }, true);
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupBookList() {
  $("#book-list").addEventListener("click", (event) => {
    const details = event.target.closest("[data-book-details]");
    if (details) {
      openBookDetails(books.find((book) => book.id === details.dataset.bookDetails));
      return;
    }
    const edit = event.target.closest("[data-edit]");
    if (edit) openBook(books.find((book) => book.id === edit.dataset.edit));
  });

  $("#list-select-toggle").addEventListener("click", () => setListSelect(!listSelect));

  $("#list-select-done").addEventListener("click", () => setListSelect(false));

  $("#shelf-select-toggle").addEventListener("click", () => setListSelect(!listSelect));

  $("#shelf-sort").addEventListener("change", () => {
    const order = $("#shelf-sort").value;
    setShelfOrder(order);
    if (order === "manual" && !shelfSpineView()) showToast("Poradie zmeníš v zobrazení 3D polička: podrž knihu a potiahni ju.", "ok");
  });

  for (const list of [$("#book-list"), $("#book-grid")]) setupHoldToSelect(list);

  $("#list-select-all").addEventListener("click", () => {
    if (!listSelect) return;
    const visible = selectVisible;
    const all = visible.length && visible.every((book) => listSelect.has(book.id));
    for (const book of visible) all ? listSelect.delete(book.id) : listSelect.add(book.id);
    render();
  });

  for (const list of [$("#book-list"), $("#book-grid")]) list.addEventListener("click", (event) => {
    const target = event.target.closest("[data-select-book]");
    if (!target || !listSelect) return;
    const id = target.dataset.selectBook;
    if (listSelect.has(id)) listSelect.delete(id);
    else listSelect.add(id);
    target.closest(".book-list-card, .book-card").classList.toggle("is-selected", listSelect.has(id));
    renderListSelectBar();
  });

  $("#list-select-status").addEventListener("click", () => openBulkDialog("status"));

  $("#list-select-delete").addEventListener("click", () => { void deleteSelectedBooks(); });

  $("#list-select-add").addEventListener("click", () => openBulkDialog("add"));

  $("#list-select-remove").addEventListener("click", () => openBulkDialog("remove"));

  $("#bulk-close").addEventListener("click", () => $("#bulk-dialog").close());

  $("#bulk-options").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-bulk-tag]");
    if (chip) void applyBulkTag(chip.dataset.bulkTag);
    const status = event.target.closest("[data-bulk-status]");
    if (status) void applyBulkStatus(status.dataset.bulkStatus);
  });

  $("#bulk-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void applyBulkTag($("#bulk-name").value, $("#bulk-shelf").checked);
  });

  $("#list-search").addEventListener("input", () => {
    listFilters.search = $("#list-search").value;
    render();
  });

  for (const [id, key] of [["list-filter-status", "status"], ["list-filter-genre", "genre"], ["list-filter-ownership", "ownership"], ["list-filter-format", "format"], ["list-filter-tag", "tag"], ["list-sort", "sort"]]) {
    $(`#${id}`).addEventListener("change", () => {
      listFilters[key] = $(`#${id}`).value;
      render();
    });
  }

  for (const [id, key] of LIST_EXTRA_FILTERS) {
    $(`#${id}`).addEventListener("change", () => {
      listFilters[key] = $(`#${id}`).value;
      render();
    });
  }

  $("#list-more-toggle").addEventListener("click", () => {
    const open = !$("#list-filters").classList.contains("is-more");
    $("#list-filters").classList.toggle("is-more", open);
    $("#list-more-toggle").setAttribute("aria-expanded", String(open));
  });

  $("#list-filter-toggle").addEventListener("click", () => {
    const toolbar = $(".list-toolbar");
    const open = !toolbar.classList.contains("is-filters-open");
    toolbar.classList.toggle("is-filters-open", open);
    $("#list-filter-toggle").setAttribute("aria-expanded", String(open));
  });

  $("#list-filter-reset").addEventListener("click", () => {
    listFilters = { search: "", status: "", genre: "", ownership: "", format: "", sort: listFilters.sort };
    $("#list-search").value = "";
    render();
  });
}
