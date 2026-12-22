// Toast messages.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "./dom.js";
import { setToastTimeout, toastTimeout } from "./state.js";

const TOAST_ICONS = {
  ok: '<svg viewBox="0 0 24 24"><path d="M5 12.5 9.5 17 19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"></path></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 7v6M12 16.8v.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"></path></svg>'
};

// Tone of the message: "ok" confirmation, "warn" something needs fixing. Without a tone it is guessed from the text.
export function showToast(message, tone = "") {
  const toast = $("#toast");
  const kind = tone || (/nepodaril|zlyhal|neplatn|nenašl|najprv|zadaj|vyber |musí|iba |príliš|vyžaduje|neodpoved|nepodporuje|failed|could not|first |enter |choose /i.test(String(message)) ? "warn" : "ok");
  toast.dataset.tone = kind;
  toast.innerHTML = `<span class="toast-icon" aria-hidden="true">${TOAST_ICONS[kind] || TOAST_ICONS.ok}</span><span class="toast-text">${escapeHtml(message)}</span>`;
  toast.classList.add("show");
  if (typeof toast.showPopover === "function") {
    if (!toast.matches(":popover-open")) toast.showPopover();
  } else {
    const openDialogs = [...document.querySelectorAll("dialog[open]")];
    const activeDialog = openDialogs[openDialogs.length - 1];
    (activeDialog || document.body).appendChild(toast);
  }
  clearTimeout(toastTimeout);
  setToastTimeout(setTimeout(() => {
    toast.classList.remove("show");
    if (typeof toast.hidePopover === "function" && toast.matches(":popover-open")) toast.hidePopover();
  }, 4500));
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupToast() {
  if (typeof $("#toast").showPopover !== "function") {
    document.querySelectorAll("dialog").forEach((openDialog) => {
      openDialog.addEventListener("close", () => {
        const toast = $("#toast");
        if (!toast.classList.contains("show")) return;
        const remainingDialogs = [...document.querySelectorAll("dialog[open]")];
        (remainingDialogs[remainingDialogs.length - 1] || document.body).appendChild(toast);
      });
    });
  }
}
