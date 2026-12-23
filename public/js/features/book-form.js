// Add and edit book form, lookup by title, ISBN or link.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { loadBooks, openBookDetails } from "../core/actions.js";
import { api } from "../core/api.js";
import {
  bookDescription, bookGenres, bookNotes, bookTags, completedDateFromInput, completedDateInputValue
} from "../core/book-model.js";
import { askConfirm } from "../core/dialogs.js";
import { $ } from "../core/dom.js";
import { dialog, form } from "../core/elements.js";
import { translateUi } from "../core/i18n.js";
import { books, coverData, editingId, setCoverData, setEditingId } from "../core/state.js";
import { showToast } from "../core/toast.js";
import {
  renderTagSuggestions, setAddMethod, setChoiceValue, syncChoiceControls, syncChoiceGroup, updateCompletionDateField,
  updateCoverPreview, updateLoanFields, updatePageFields, updateReleaseField
} from "./book-form-fields.js";
import {
  lookupBooks, pendingBookMeta, searchTitleOnMartinus, setLookupStatus, setPendingBookMeta
} from "./book-lookup.js";
import { nativeOcrAvailable, openBarcodeScanner, scanSeries, setScanSeries, startShelfScan } from "./isbn-scanner.js";
import { cleanSeriesName, cleanSeriesNumber, manualSeriesFields } from "./series-lookup.js";

export function openAddBookWithIsbn(isbn) {
  openBook();
  setAddMethod("isbn");
  $("#isbn").value = isbn;
  void lookupBooks(`isbn:${isbn}`, $("#lookup-isbn"));
}

// A volume missing from a series: the search by title starts at once, the series and the number are already filled in.
export function openAddVolume({ title, author, series, seriesNumber }) {
  openBook();
  setAddMethod("title");
  $("#title").value = title;
  $("#author").value = author || "";
  $("#series").value = series || "";
  $("#seriesNumber").value = Number(seriesNumber) > 0 ? String(seriesNumber) : "";
  void searchTitleOnMartinus();
}

let reopenDetailsId = "";

let savingBookForm = false;

export function openBook(book) {
  setScanSeries(null);
  form.reset();
  form.dataset.stage = book ? "details" : "find";
  setPendingBookMeta(null);
  reopenDetailsId = "";
  setAddMethod("isbn");
  $("#title-results").hidden = true;
  ["martinus-status", "title-catalog-status", "isbn-catalog-status"].forEach((id) => setLookupStatus(id, ""));
  setEditingId(book ? book.id : null);
  // form.reset() does not clear a hidden field: a new book would otherwise get the ID of the last edited book.
  form.elements.namedItem("id").value = book ? book.id : "";
  setCoverData(book ? book.cover || "" : "");
  $("#modal-title").textContent = book ? book.title : "Pridať knihu";
  $("#modal-eyebrow").textContent = book ? "Úprava knihy" : "Nová kniha";
  $("#delete-book").hidden = !book;
  for (const [key, value] of Object.entries(book || {})) {
    const field = form.elements.namedItem(key);
    if (field && field.type !== "file" && key !== "completedAt") field.value = value ?? "";
  }
  $("#completedAt").value = completedDateInputValue(book && book.completedAt);
  $("#genres").value = book ? bookGenres(book).join(", ") : "";
  $("#tags").value = book ? bookTags(book).join(", ") : "";
  renderTagSuggestions();
  $("#description").value = book ? bookDescription(book) : "";
  if (book) $("#notes").value = bookNotes(book);
  syncChoiceControls();
  updateCoverPreview();
  $("#lentOut").value = "true";
  $("#lentOut").checked = Boolean(book && book.lentOut === true);
  updateLoanFields();
  updateReleaseField();
  updateCompletionDateField();
  updatePageFields();
  dialog.showModal();
}

// An imported variable is read-only: other files change these through the functions below.
export function setReopenDetailsId(value) {
  reopenDetailsId = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupBookForm() {
  $("#add-button").addEventListener("click", () => openBook());

  dialog.querySelector(".modal-close").addEventListener("click", () => dialog.close());

  $("#cancel-form").addEventListener("click", () => dialog.close());

  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });

  ["format", "ownership", "status"].forEach((name) => {
    $(`#${name}`).addEventListener("change", () => {
      syncChoiceGroup(name);
      if (name === "status") {
        updateReleaseField();
        updateCompletionDateField();
        updatePageFields();
      }
      if (name === "ownership") updateLoanFields(true);
    });
    const group = form.querySelector(`[data-choice-group="${name}"]`);
    group.addEventListener("click", (event) => {
      const option = event.target.closest(".choice-button");
      if (option) setChoiceValue(name, option.dataset.choiceValue);
    });
    group.addEventListener("keydown", (event) => {
      const options = [...group.querySelectorAll(".choice-button")];
      const current = options.indexOf(event.target.closest(".choice-button"));
      if (current < 0) return;
      let next = current;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (current + 1) % options.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (current - 1 + options.length) % options.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = options.length - 1;
      else return;
      event.preventDefault();
      const option = options[next];
      setChoiceValue(name, option.dataset.choiceValue);
      option.focus();
    });
  });

  $("#coverFile").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return showToast("Vyber obrázkový súbor.");
    if (file.size > 7 * 1024 * 1024) return showToast("Obálka musí mať najviac 7 MB.");
    const reader = new FileReader();
    reader.onload = () => { setCoverData(reader.result); updateCoverPreview(); };
    reader.onerror = () => showToast("Obrázok sa nepodarilo načítať.");
    reader.readAsDataURL(file);
  });

  $("#remove-cover").addEventListener("click", () => { setCoverData(""); $("#coverFile").value = ""; updateCoverPreview(); });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    data.totalPages = Number(data.totalPages) || 0;
    data.currentPage = Number(data.currentPage) || 0;
    if (data.status === "Prečítané") {
      if (data.totalPages > 0) data.currentPage = data.totalPages;
    } else if (data.totalPages > 0 && data.currentPage > data.totalPages) {
      const pageMessage = "Aktuálna strana nemôže byť väčšia než počet strán.";
      showToast(pageMessage, "warn");
      $("#currentPage").setCustomValidity(translateUi(pageMessage));
      $("#currentPage").reportValidity();
      return;
    }
    data.cover = coverData;
    data.series = cleanSeriesName(data.series);
    data.seriesNumber = data.series ? cleanSeriesNumber(data.seriesNumber) : 0;
    data.genres = String(data.genres || "").split(",").map((genre) => genre.trim()).filter(Boolean).slice(0, 10);
    data.tags = String(data.tags || "").split(",").map((tag) => tag.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 30);
    Object.assign(data, manualSeriesFields(books.find((book) => book.id === editingId), data.series));
    if (pendingBookMeta) Object.assign(data, pendingBookMeta);
    // The description from the form wins over catalogue data (the user may have edited it).
    data.description = $("#description").value.trim();
    if (!editingId) delete data.id;
    const existing = books.find((book) => book.id === editingId);
    data.sessions = existing ? existing.sessions || [] : [];
    data.lentOut = data.ownership === "Vlastním" && $("#lentOut").checked;
    if (data.ownership !== "Požičané") data.loanFrom = data.loanDate = data.loanDue = "";
    if (!data.lentOut) data.lentTo = data.lentDate = data.lentDue = "";
    // A book in progress on its last page is finished.
    if (data.status === "Čítam" && data.totalPages > 0 && data.currentPage >= data.totalPages) data.status = "Prečítané";
    data.completedAt = data.status === "Prečítané" ?
      completedDateFromInput($("#completedAt").value) ||
        (existing && existing.status === "Prečítané" ? existing.completedAt || "" : new Date().toISOString()) : "";
    try {
      const endpoint = editingId ? `/api/books/${encodeURIComponent(editingId)}` : "/api/books";
      await api(endpoint, { method: editingId ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      // A return reminder needs notifications allowed; the app asks only with the first due date.
      if ((data.loanDue || data.lentDue) && window.TycitajAndroid && window.TycitajAndroid.isNative) {
        window.TycitajAndroid.requestNotificationPermission().catch(() => {});
      }
      savingBookForm = true;
      dialog.close();
      await loadBooks();
      savingBookForm = false;
      showToast(editingId ? "Kniha bola upravená." : "Kniha bola pridaná do knižnice.");
      const series = editingId ? null : scanSeries;
      setScanSeries(null);
      if (series) {
        const next = await askConfirm({
          title: "Naskenovať ďalšiu knihu?",
          message: translateUi(series.name ? `Kniha je na poličke „${series.name}“ v stave Chcem čítať.` : "Kniha je v stave Chcem čítať."),
          confirmLabel: "Skenovať ďalšiu",
          cancelLabel: "Hotovo",
          tone: "primary"
        });
        if (next) startShelfScan(series.name);
      }
      if (reopenDetailsId) {
        const updated = books.find((book) => book.id === reopenDetailsId);
        reopenDetailsId = "";
        if (updated) openBookDetails(updated);
      }
    } catch (error) { showToast(error.message); }
  });

  $("#fab-add").addEventListener("click", () => openBook());

  $("#form-hero-cover").addEventListener("click", () => $("#coverFile").click());

  dialog.addEventListener("close", () => {
    if (!reopenDetailsId || savingBookForm) return;
    const book = books.find((item) => item.id === reopenDetailsId);
    reopenDetailsId = "";
    if (book) openBookDetails(book);
  });

  ["totalPages", "currentPage"].forEach((id) => $("#" + id).addEventListener("input", () => $("#currentPage").setCustomValidity("")));

  $("#add-chooser").addEventListener("click", (event) => {
    const method = event.target.closest("[data-add-method]");
    if (!method) return;
    setAddMethod(method.dataset.addMethod);
    // ISBN or scanner: where the device can, the camera opens right away.
    const canScan = window.isSecureContext && (typeof window.BarcodeDetector === "function" || nativeOcrAvailable()) && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
    if (method.dataset.addMethod === "isbn" && canScan) return openBarcodeScanner("add");
    const focusTarget = { isbn: "#isbn", title: "#title", link: "#martinusUrl" }[method.dataset.addMethod];
    if (focusTarget) $(focusTarget).focus();
  });

  $("#add-manual").addEventListener("click", () => {
    form.dataset.stage = "details";
    $("#title").focus();
  });

  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || form.dataset.stage !== "find" || event.target.tagName !== "INPUT") return;
    event.preventDefault();
    const trigger = { isbn: "#lookup-isbn", title: "#lookup-title", link: "#martinus-import" }[form.dataset.method];
    if (trigger) $(trigger).click();
  });
}
