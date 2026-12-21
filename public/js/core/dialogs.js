// Confirmation dialog (askConfirm).
// Classic script: top-level names are shared by all files in js/. See docs/ARCHITECTURE.md.

// choices: voliteľné možnosti [{ value, label, hint }], prvá je predvolená; zvolenú vráti confirmChoice().
function askConfirm({ title, message, confirmLabel = "Potvrdiť", cancelLabel = "Zrušiť", tone = "danger", choices = null }) {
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

function confirmChoice() {
  const picked = document.querySelector('#confirm-choices input[name="confirm-choice"]:checked');
  return picked ? picked.value : "";
}

$("#confirm-accept").addEventListener("click", () => confirmDialog.close("yes"));

$("#confirm-cancel").addEventListener("click", () => confirmDialog.close("no"));

$("#confirm-close").addEventListener("click", () => confirmDialog.close("no"));

confirmDialog.addEventListener("click", (event) => {
  if (event.target === confirmDialog) confirmDialog.close("no");
});
