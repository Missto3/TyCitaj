// Tabs, back button history and overlays.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { renderPendingView, syncSystemBars } from "../core/actions.js";
import { $ } from "../core/dom.js";
import { readingScreen } from "../core/elements.js";
import { statsPeriod } from "../core/state.js";
import { showToast } from "../core/toast.js";
import { endListSelect } from "../features/book-list.js";
import { closeReadingScreen } from "../features/reading-screen.js";
import { scrollHeatmapToNow } from "../features/stats.js";

export function showView(view) {
  const button = document.querySelector(`.nav button[data-view="${view}"]`);
  if (button) button.click();
}

// After a reload that the app asked for itself (change of language) the reader is put back where they were: the same
// tab, the profile open and scrolled to the same place, with no opening animation. Returns what was saved, or null.
export function resumeAfterReload() {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem("tycitaj-resume") || "null"); } catch { saved = null; }
  sessionStorage.removeItem("tycitaj-resume");
  if (!saved) return null;
  const shell = $("#app-shell");
  const restore = () => {
    document.documentElement.classList.add("is-resuming");
    if (saved.view && saved.view !== "reading") showView(saved.view);
    if (saved.profile) {
      $("#profile-button").click();
      $("#profile-dialog .profile-content").scrollTop = saved.scroll || 0;
      // Opened without a touch, the dialog would show a keyboard focus ring on its close button.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }
    setTimeout(() => document.documentElement.classList.remove("is-resuming"), 400);
  };
  if (!shell.hidden) restore();
  else {
    const shown = new MutationObserver(() => {
      if (shell.hidden) return;
      shown.disconnect();
      restore();
    });
    shown.observe(shell, { attributes: true, attributeFilter: ["hidden"] });
  }
  return saved;
}

// The back gesture or button closes the topmost dialog or reading mode.
// While a dialog is open there is one extra history entry; back uses it up instead of leaving the app.
const backStack = [];

let ignoredPops = 0;

let backSyncQueued = false;

function isOverlayOpen(element) {
  return element === readingScreen ? !element.hidden : element.open;
}

// Outside dialogs: back from another tab returns to the home tab Reading. In the Android app, on Reading,
// the first back only warns and a second one within 2 seconds closes the app (without signing out).
let backExitsApp;

let exitGuard = true;

function activeView() {
  const button = document.querySelector(".nav button.active");
  return button ? button.dataset.view : "reading";
}

function wantsBackEntry() {
  if ($("#app-shell").hidden) return backStack.length > 0;
  return backStack.length > 0 || activeView() !== "reading" || (backExitsApp && exitGuard);
}

function syncBackHistory() {
  backSyncQueued = false;
  const armed = Boolean(history.state && history.state.tycitajOverlay);
  const wanted = wantsBackEntry();
  if (wanted && !armed) {
    history.pushState({ ...(history.state || {}), tycitajOverlay: true }, "");
  } else if (!wanted && armed) {
    ignoredPops += 1;
    history.back();
  }
}

function queueBackSync() {
  if (backSyncQueued) return;
  backSyncQueued = true;
  setTimeout(syncBackHistory, 0);
}

function trackOverlay(element) {
  const open = isOverlayOpen(element);
  const index = backStack.indexOf(element);
  if (open && index === -1) backStack.push(element);
  if (!open && index !== -1) backStack.splice(index, 1);
  queueBackSync();
  syncSystemBars();
}

let overlayObserver;

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupNavigation() {
  // The logo at the top left returns to the main page (Reading).
  {
    const brand = document.querySelector(".brand[role=button]");
    const goHome = () => document.querySelector('.nav button[data-view="reading"]').click();
    brand.addEventListener("click", goHome);
    brand.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        goHome();
      }
    });
  }

  // The last item of the menu is the profile: it opens a dialog and is no tab, so it has no data-view.
  document.querySelectorAll(".nav button[data-view]").forEach((button) => button.addEventListener("click", () => {
    // Direction of the transition between tabs by their order in the menu.
    const navOrder = [...document.querySelectorAll(".nav button[data-view]")];
    document.body.dataset.navDir = navOrder.indexOf(button) < navOrder.findIndex((item) => item.classList.contains("active")) ? "prev" : "next";
    // Statistics always open on the current month; year and whole period are one tap away.
    if (button.dataset.view === "stats" && !button.classList.contains("active") && statsPeriod !== "month") document.querySelector('[data-stats-period="month"]').click();
    document.querySelectorAll(".nav button[data-view]").forEach((item) => item.classList.toggle("active", item === button));
    document.querySelectorAll(".view-panel").forEach((panel) => panel.classList.toggle("active", panel.id === `${button.dataset.view}-view`));
    endListSelect();
    // A tab that changed while it was hidden is drawn now.
    renderPendingView(button.dataset.view);
    $("#app-shell").classList.toggle("reading-view-active", button.dataset.view === "reading");
    $("#app-shell").classList.toggle("shelf-view-active", button.dataset.view === "shelf");
    $("#app-shell").classList.toggle("list-view-active", button.dataset.view === "list");
    $("#app-shell").classList.toggle("stats-view-active", button.dataset.view === "stats");
    if (button.dataset.view === "stats") requestAnimationFrame(scrollHeatmapToNow);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));
  backExitsApp = Boolean(window.TycitajAndroid);
  overlayObserver = new MutationObserver((records) => {
    records.forEach((record) => trackOverlay(record.target));
  });

  document.querySelectorAll("dialog").forEach((dialog) => overlayObserver.observe(dialog, { attributes: true, attributeFilter: ["open"] }));

  overlayObserver.observe(readingScreen, { attributes: true, attributeFilter: ["hidden"] });

  // Switching the tab or signing in changes whether back has anything to return to.
  new MutationObserver(queueBackSync).observe($("#app-shell"), { attributes: true, attributeFilter: ["class", "hidden"] });

  window.addEventListener("popstate", () => {
    if (ignoredPops) {
      ignoredPops -= 1;
      return;
    }
    backSyncQueued = false;
    const top = backStack[backStack.length - 1];
    if (!top) {
      if ($("#app-shell").hidden) return;
      if (activeView() !== "reading") {
        document.querySelector('.nav button[data-view="reading"]').click();
      } else if (backExitsApp && exitGuard) {
        exitGuard = false;
        showToast("Pre ukončenie stlač Späť ešte raz.", "ok");
        setTimeout(() => {
          exitGuard = true;
          queueBackSync();
        }, 2000);
      }
      queueBackSync();
      return;
    }
    if (top === readingScreen) {
      closeReadingScreen();
    } else {
      const cancel = new Event("cancel", { cancelable: true });
      if (top.dispatchEvent(cancel) && top.open) top.close();
    }
    // If a dialog stayed open (for example waiting for an answer), the history entry is put back.
    queueBackSync();
  });
}
