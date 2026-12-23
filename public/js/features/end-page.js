// Dialog that asks for the last page when a reading is saved.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { timerBookCover } from "../core/book-markup.js";
import { $ } from "../core/dom.js";
import { createRuler } from "../core/ruler.js";

// A reading is not saved without a page: either where it ended is recorded, or that the whole book is read.
let endPageResolve = null;

let endPageContext = null;

function closeEndPageDialog(result) {
  const resolve = endPageResolve;
  endPageResolve = null;
  endPageContext = null;
  if ($("#end-page-dialog").open) $("#end-page-dialog").close();
  if (resolve) resolve(result);
}

// Returns { page, finished }, or null when the dialog was closed without a choice.
export function askEndPage({ book, start, allowLower = false }) {
  const total = Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  endPageContext = { start, total, allowLower };
  $("#end-page-message").textContent = `Čítanie sa začalo na strane ${start}.`;
  $("#end-page-cover").innerHTML = timerBookCover(book);
  $("#end-page-input").value = String(start);
  // The page ruler starts at the start page; without a page count it is open ahead.
  const rulerMax = total || Math.max(300, Math.ceil((start + 150) / 100) * 100);
  if (total) $("#end-page-input").max = String(total);
  else $("#end-page-input").removeAttribute("max");
  $("#end-page-total").textContent = total ? `/ ${total}` : "";
  $("#end-page-error").hidden = true;
  return new Promise((resolve) => {
    endPageResolve = resolve;
    $("#end-page-dialog").showModal();
    // A reading only goes forward: the ruler starts on the start page and cannot be dragged below it.
    const rulerMin = allowLower ? 0 : Math.min(start, rulerMax);
    endPageRuler().set(start, rulerMax, true, rulerMin);
    endPageContext.rulerMax = rulerMax;
    endPageContext.rulerMin = rulerMin;
    $("#end-page-input").min = String(allowLower ? 1 : start + 1);
  });
}

function endPageRuler() {
  return endPageRuler.ruler || (endPageRuler.ruler = createRuler($("#end-page-ruler"), $("#end-page-ticks"), {
    unit: 10, labelEvery: 10,
    onInput: (page) => {
      $("#end-page-error").hidden = true;
      $("#end-page-input").value = String(page);
    }
  }));
}

function submitEndPage(event) {
  event.preventDefault();
  if (!endPageContext) return;
  const { start, total, allowLower } = endPageContext;
  const page = Number($("#end-page-input").value);
  const error = !$("#end-page-input").value || !Number.isInteger(page) || page < 1 ? "Zadaj číslo strany." :
    total && page > total ? `Kniha má iba ${total} strán.` :
      page === start || (page < start && !allowLower) ? `Zadaj vyššiu stranu než ${start}.` : "";
  $("#end-page-error").textContent = error;
  $("#end-page-error").hidden = !error;
  if (error) return;
  closeEndPageDialog({ page, finished: Boolean(total) && page >= total });
}

function finishWholeBook() {
  if (!endPageContext) return;
  closeEndPageDialog({ page: endPageContext.total || endPageContext.start, finished: true });
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupEndPage() {
  $("#end-page-form").addEventListener("submit", submitEndPage);

  $("#end-page-all").addEventListener("click", finishWholeBook);

  $("#end-page-close").addEventListener("click", () => closeEndPageDialog(null));

  $("#end-page-input").addEventListener("input", () => {
    $("#end-page-error").hidden = true;
    const page = Number.parseInt($("#end-page-input").value, 10);
    if (endPageContext && Number.isInteger(page) && page >= 0) endPageRuler().set(Math.max(endPageContext.rulerMin, Math.min(page, endPageContext.rulerMax)), endPageContext.rulerMax, true, endPageContext.rulerMin);
  });

  $("#end-page-dialog").addEventListener("close", () => closeEndPageDialog(null));

  $("#end-page-dialog").addEventListener("click", (event) => {
    if (event.target === $("#end-page-dialog")) closeEndPageDialog(null);
  });
}
