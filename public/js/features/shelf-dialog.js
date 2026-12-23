// Dialog of an own shelf: name, kind, filter, picking of books, deleting.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { loadBooks, openBook, render, showView } from "../core/actions.js";
import { api } from "../core/api.js";
import { bookGenres, bookTags, foldText, sameName } from "../core/book-model.js";
import { askConfirm, confirmChoice } from "../core/dialogs.js";
import { $, escapeHtml } from "../core/dom.js";
import { syncDropdown } from "../core/dropdown.js";
import { createLocalId } from "../core/local-book.js";
import {
  books, currentAccount, customShelves, demoMode, editingShelfId, setEditingShelfId, setShelfKey, setShelfSelection,
  shelfKey, shelfSelection
} from "../core/state.js";
import { showToast } from "../core/toast.js";
import { renderTagSuggestions, setAddMethod, setChoiceValue, updateLoanFields } from "./book-form-fields.js";
import { importFromMartinus, lookupBooks, searchTitleOnMartinus } from "./book-lookup.js";
import { startShelfScan } from "./isbn-scanner.js";
import { selectShelf } from "./shelf-chips.js";
import {
  allCustomShelves, MORE_STATUSES, PRESET_SHELVES, RETURNED_SHELF, saveShelves, shelfMatcher, updateBookTags
} from "./shelf-model.js";
import { ownSharesCache, setFollowSyncAt, setOwnSharesCache, syncFollowedShelves } from "./shelf-sharing.js";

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

export function openShelfDialog(shelf = null, options = {}) {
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

// "Pridať knihy": the same shelf dialog, straight at the list of books.
export function openShelfPicker(name) {
  const shelf = allCustomShelves().find((item) => sameName(item.name, name));
  openShelfDialog(shelf || null, { focusBooks: true });
}

const shelfDialog = $("#shelf-dialog");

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

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupShelfDialog() {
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
}
