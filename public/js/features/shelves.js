// Shelf tab: taps on books and buttons, the menu of the shelf, search by ISBN.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { openBook, openBookDetails, render } from "../core/actions.js";
import { askConfirm } from "../core/dialogs.js";
import { $ } from "../core/dom.js";
import { closeDropdowns } from "../core/dropdown.js";
import { books } from "../core/state.js";
import { shelfSpineView } from "../core/synced-settings.js";
import { showToast } from "../core/toast.js";
import { openBook3d } from "./book-3d.js";
import { renderTagSuggestions } from "./book-form-fields.js";
import { openAddBookWithIsbn } from "./book-form.js";
import { readMartinusInfoCache } from "./catalog-sync.js";
import { startShelfScan } from "./isbn-scanner.js";
import { externalRating } from "./ratings.js";
import {
  markShelfMoveBook, moveShelfBook, renderShelfSheet, setShelfDecor, setShelfMoveBook, setShelfOrder, shelfDecorList, shelfFigure,
  shelfMoveBook, shelfSheetTab
} from "./shelf-3d.js";
import { openShelfDialog, openShelfPicker } from "./shelf-dialog.js";
import { closeShelfFilterPanels, selectShelf, updateShelfFilterControls } from "./shelf-chips.js";
import { currentShelf } from "./shelf-model.js";
import { openShareDialog } from "./shelf-sharing.js";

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

function toggleShelfSearch() {
  const open = $("#shelf-view").classList.toggle("is-search-open");
  if (open) return $("#search").focus();
  $("#search").value = "";
  render();
}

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

  $("#shelf-menu-button").addEventListener("click", () => {
    $("#shelf-find-label").textContent = $("#shelf-view").classList.contains("is-search-open") ? "Skryť hľadanie" : "Hľadať v knižnici";
    $("#shelf-menu").showModal();
  });

  // The menu closes before the chosen action runs, because the action may open a window of its own.
  $("#shelf-menu").addEventListener("click", (event) => {
    if (event.target === $("#shelf-menu") || event.target.closest(".shelf-menu-item, .modal-close")) $("#shelf-menu").close();
  }, true);

  $("#shelf-menu").addEventListener("close", () => closeDropdowns());

  $("#shelf-find").addEventListener("click", toggleShelfSearch);

  $("#shelf-find-scan").addEventListener("click", () => $("#scan-shelf").click());

  $("#shelf-sort").addEventListener("change", () => {
    const order = $("#shelf-sort").value;
    $("#shelf-menu").close();
    setShelfOrder(order);
    if (order === "manual" && !shelfSpineView()) showToast("Poradie zmeníš v zobrazení 3D polička: podrž knihu a potiahni ju.", "ok");
  });

  $("#shelf-menu-actions").addEventListener("click", (event) => {
    const current = currentShelf();
    if (event.target.closest("[data-shelf-share]")) return void openShareDialog();
    if (event.target.closest("[data-shelf-scan]")) return void startShelfScan("");
    if (!current.shelf) return;
    if (event.target.closest("[data-shelf-pick]")) openShelfPicker(current.shelf.name);
    if (event.target.closest("[data-shelf-edit]")) openShelfDialog(current.shelf);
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
}
