// Did-not-finish dialog.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { bookDetailsDialog, dnfDialog } from "../core/elements.js";
import { books } from "../core/state.js";
import { showToast } from "../core/toast.js";
import { api } from "../core/api.js";
import { openBookDetails } from "./book-details.js";
import { loadBooks } from "../app/render.js";

// ---- Did not finish: reasons, page and note ----
const DNF_REASONS = ["Nezaujala ma", "Pomalé tempo", "Štýl písania", "Postavy", "Príliš náročná", "Ťažká téma", "Nie je na ňu nálada", "Iný formát by sadol viac", "Iné"];

let dnfBookId = "";

export function openDnfDialog(book) {
  dnfBookId = book.id;
  const already = book.status === "Nedočítané";
  const picked = new Set(Array.isArray(book.dnfReasons) ? book.dnfReasons : []);
  const total = Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  $("#dnf-title").textContent = book.title;
  $("#dnf-lead").textContent = already ? "Uprav, prečo kniha ostala nedočítaná." :
    "Kniha sa presunie medzi nedočítané. Pokrok aj čítacie záznamy ostanú.";
  $("#dnf-reasons").innerHTML = [...new Set([...DNF_REASONS, ...picked])].map((reason) =>
    `<button type="button" data-dnf-reason="${escapeHtml(reason)}" aria-pressed="${picked.has(reason)}">${escapeHtml(reason)}</button>`).join("");
  $("#dnf-page").value = String(already && Number(book.dnfPage) ? book.dnfPage : Number(book.currentPage) || 0);
  if (total) $("#dnf-page").max = String(total);
  else $("#dnf-page").removeAttribute("max");
  $("#dnf-total").textContent = total ? `/ ${total}` : "";
  $("#dnf-note").value = book.dnfNote || "";
  $("#dnf-hint").hidden = already;
  dnfDialog.showModal();
}

async function saveDnf(event) {
  event.preventDefault();
  const book = books.find((item) => item.id === dnfBookId);
  if (!book) return dnfDialog.close();
  const total = Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  const pageValue = Number.parseInt($("#dnf-page").value, 10);
  const dnfPage = Number.isInteger(pageValue) && pageValue >= 0 ? pageValue : Number(book.currentPage) || 0;
  if (total && dnfPage > total) return showToast(`Kniha má iba ${total} strán.`);
  const dnfReasons = [...$("#dnf-reasons").querySelectorAll('[aria-pressed="true"]')].map((button) => button.dataset.dnfReason);
  const already = book.status === "Nedočítané";
  const submit = $("#dnf-form button[type='submit']");
  submit.disabled = true;
  try {
    await api(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...book,
        status: "Nedočítané",
        dnfAt: already && book.dnfAt ? book.dnfAt : new Date().toISOString(),
        dnfReasons,
        dnfNote: $("#dnf-note").value.trim().slice(0, 500),
        dnfPage,
        currentPage: dnfPage
      })
    });
    dnfDialog.close();
    await loadBooks();
    if (already) {
      const updated = books.find((item) => item.id === book.id);
      if (updated && bookDetailsDialog.open) openBookDetails(updated);
      showToast("Dôvod bol uložený.", "ok");
    } else {
      bookDetailsDialog.close();
      showToast(`„${book.title}“ je medzi nedočítanými.`, "ok");
    }
  } catch (error) {
    showToast(`Stav knihy sa nepodarilo zmeniť: ${error.message}`);
  } finally {
    submit.disabled = false;
  }
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupDnf() {
  $("#dnf-form").addEventListener("submit", saveDnf);

  $("#dnf-close").addEventListener("click", () => dnfDialog.close());

  $("#dnf-cancel").addEventListener("click", () => dnfDialog.close());

  dnfDialog.addEventListener("click", (event) => { if (event.target === dnfDialog) dnfDialog.close(); });

  $("#dnf-reasons").addEventListener("click", (event) => {
    const reason = event.target.closest("[data-dnf-reason]");
    if (reason) reason.setAttribute("aria-pressed", String(reason.getAttribute("aria-pressed") !== "true"));
  });
}
