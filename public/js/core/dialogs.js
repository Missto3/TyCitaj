// Confirmation dialog (askConfirm).
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "./dom.js";
import { translateUi } from "./i18n.js";
import { confirmDialog } from "./elements.js";

// choices: optional choices [{ value, label, hint }], the first is the default; confirmChoice() returns the chosen one.
export function askConfirm({ title, message, confirmLabel = "Potvrdiť", cancelLabel = "Zrušiť", tone = "danger", choices = null }) {
  const choiceBox = $("#confirm-choices");
  choiceBox.hidden = !choices;
  choiceBox.innerHTML = choices ? choices.map((choice, index) => `<label class="confirm-choice"><input type="radio" name="confirm-choice" value="${escapeHtml(choice.value)}"${index === 0 ? " checked" : ""}><span><strong>${escapeHtml(translateUi(choice.label))}</strong><small>${escapeHtml(translateUi(choice.hint || ""))}</small></span></label>`).join("") : "";
  confirmDialog.dataset.tone = tone;
  $("#confirm-accept").className = tone === "primary" ? "button primary" : "button danger-fill";
  $("#confirm-title").textContent = title;
  $("#confirm-message").textContent = message;
  $("#confirm-accept").textContent = confirmLabel;
  $("#confirm-cancel").textContent = cancelLabel;
  confirmDialog.returnValue = "";
  return new Promise((resolve) => {
    confirmDialog.addEventListener("close", () => resolve(confirmDialog.returnValue === "yes"), { once: true });
    confirmDialog.showModal();
  });
}

export function confirmChoice() {
  const picked = document.querySelector('#confirm-choices input[name="confirm-choice"]:checked');
  return picked ? picked.value : "";
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupDialogs() {
  $("#confirm-accept").addEventListener("click", () => confirmDialog.close("yes"));

  $("#confirm-cancel").addEventListener("click", () => confirmDialog.close("no"));

  $("#confirm-close").addEventListener("click", () => confirmDialog.close("no"));

  confirmDialog.addEventListener("click", (event) => {
    if (event.target === confirmDialog) confirmDialog.close("no");
  });
}
