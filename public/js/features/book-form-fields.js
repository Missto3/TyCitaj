// Fields of the book form that depend on each other: cover, loan, release, pages, date, choices, tags.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { completedDateInputValue, sameName } from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { form } from "../core/elements.js";
import { dateFieldValue } from "../core/format.js";
import { books, coverData, editingId } from "../core/state.js";
import { allCustomShelves } from "./shelf-model.js";

export function setAddMethod(method) {
  form.dataset.method = method;
  document.querySelectorAll("[data-add-method]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.addMethod === method));
  });
}

export function updateCoverPreview() {
  $("#form-hero-cover").innerHTML = coverData ? `<img src="${escapeHtml(coverData)}" alt=""><span class="form-hero-cover-hint">Zmeniť</span>` : "<span>+ Pridať obálku</span>";
  $("#remove-cover").hidden = !coverData;
  const img = $("#cover-preview");
  img.hidden = !coverData;
  if (coverData) img.src = coverData;
  else img.removeAttribute("src");
}

// Loan fields by ownership: borrowed from someone, or an owned book lent to someone.
export function updateLoanFields(fillDates = false) {
  const ownership = $("#ownership").value;
  const lentOut = ownership === "Vlastním" && $("#lentOut").checked;
  $("#loan-borrowed-fields").hidden = ownership !== "Požičané";
  $("#loan-lent-fields").hidden = ownership !== "Vlastním";
  $("#loan-lent-grid").hidden = !lentOut;
  if (!fillDates) return;
  if (ownership === "Požičané" && !$("#loanDate").value) $("#loanDate").value = dateFieldValue("");
  if (lentOut && !$("#lentDate").value) $("#lentDate").value = dateFieldValue("");
}

export function updateReleaseField() {
  $(".release-field").hidden = $("#status").value !== "Čaká na vydanie";
}

// A read book has no current page (it equals the page count), so the field is not offered.
export function updatePageFields() {
  $("#currentPage-field").hidden = $("#status").value === "Prečítané";
  $("#currentPage").setCustomValidity("");
}

export function updateCompletionDateField() {
  const completed = $("#status").value === "Prečítané";
  $(".completion-date-field").hidden = !completed;
  // Today's date is offered only when the book is being marked as read now. A book that is already read and has no
  // date (an import, for example) keeps no date; otherwise every edit would move it into this month's statistics.
  const existing = editingId ? books.find((book) => book.id === editingId) : null;
  const alreadyRead = Boolean(existing && existing.status === "Prečítané");
  if (completed && !$("#completedAt").value && !alreadyRead) {
    $("#completedAt").value = completedDateInputValue(new Date().toISOString());
  }
}

export function syncChoiceGroup(name) {
  const source = $(`#${name}`);
  const group = form.querySelector(`[data-choice-group="${name}"]`);
  group.querySelectorAll(".choice-button").forEach((button) => {
    const selected = button.dataset.choiceValue === source.value;
    button.setAttribute("aria-checked", String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
}

export function syncChoiceControls() {
  ["format", "ownership", "status"].forEach(syncChoiceGroup);
}

export function setChoiceValue(name, value) {
  const source = $(`#${name}`);
  if (!Array.from(source.options).some((option) => option.value === value)) return;
  source.value = value;
  source.dispatchEvent(new Event("change", { bubbles: true }));
}

// Tag suggestions in the book form: existing shelves the book does not have yet.
export function renderTagSuggestions() {
  const current = String($("#tags").value || "").split(",").map((tag) => tag.trim()).filter(Boolean);
  const names = allCustomShelves().filter((shelf) => shelf.kind === "tag").map((shelf) => shelf.name)
    .filter((name) => !current.some((tag) => sameName(tag, name))).slice(0, 12);
  $("#tag-suggest").innerHTML = names.map((name) => `<button type="button" data-add-tag="${escapeHtml(name)}">+ ${escapeHtml(name)}</button>`).join("");
}
