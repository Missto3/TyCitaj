// Tabs, back button history and overlays.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./render.js"; // load order, see docs/ARCHITECTURE.md
import { $ } from "../core/dom.js";
import { readingScreen } from "../core/elements.js";
import { statsPeriod } from "../core/state.js";
import { showToast } from "../core/toast.js";
import { scrollHeatmapToNow } from "../features/stats.js";
import { closeReadingScreen } from "../features/reading-screen.js";

// Logo vľavo hore vráti na hlavnú stránku (Čítanie).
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

export function showView(view) {
  const button = document.querySelector(`.nav button[data-view="${view}"]`);
  if (button) button.click();
}

document.querySelectorAll(".nav button").forEach((button) => button.addEventListener("click", () => {
  // Smer prechodu medzi záložkami podľa poradia v menu.
  const navOrder = [...document.querySelectorAll(".nav button")];
  document.body.dataset.navDir = navOrder.indexOf(button) < navOrder.findIndex((item) => item.classList.contains("active")) ? "prev" : "next";
  // Štatistiky sa vždy otvoria na roku (kalendár celého roka); mesiac a celé obdobie sú na preklik.
  if (button.dataset.view === "stats" && !button.classList.contains("active") && statsPeriod !== "year") document.querySelector('[data-stats-period="year"]').click();
  document.querySelectorAll(".nav button").forEach((item) => item.classList.toggle("active", item === button));
  document.querySelectorAll(".view-panel").forEach((panel) => panel.classList.toggle("active", panel.id === `${button.dataset.view}-view`));
  $("#app-shell").classList.toggle("reading-view-active", button.dataset.view === "reading");
  $("#app-shell").classList.toggle("shelf-view-active", button.dataset.view === "shelf");
  $("#app-shell").classList.toggle("list-view-active", button.dataset.view === "list");
  $("#app-shell").classList.toggle("stats-view-active", button.dataset.view === "stats");
  if (button.dataset.view === "stats") requestAnimationFrame(scrollHeatmapToNow);
  window.scrollTo({ top: 0, behavior: "smooth" });
}));

// Gesto alebo tlačidlo späť zatvorí najvrchnejšie okno (dialóg alebo režim čítania).
// Kým je nejaké okno otvorené, v histórii je jeden záznam navyše; späť ho spotrebuje namiesto opustenia appky.
const backStack = [];

let ignoredPops = 0;

let backSyncQueued = false;

function isOverlayOpen(element) {
  return element === readingScreen ? !element.hidden : element.open;
}

// Mimo okien: späť z inej záložky vráti na domovskú záložku Čítanie. V Android appke na Čítaní
// prvé späť len upozorní a až druhé do 2 sekúnd appku zavrie (neodhlási).
const backExitsApp = Boolean(window.TycitajAndroid);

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
}

const overlayObserver = new MutationObserver((records) => {
  records.forEach((record) => trackOverlay(record.target));
});

document.querySelectorAll("dialog").forEach((dialog) => overlayObserver.observe(dialog, { attributes: true, attributeFilter: ["open"] }));

overlayObserver.observe(readingScreen, { attributes: true, attributeFilter: ["hidden"] });

// Prepnutie záložky alebo prihlásenie mení, či má späť čo vrátiť.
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
  // Ak okno ostalo otvorené (napr. čaká na odpoveď), záznam v histórii sa vráti.
  queueBackSync();
});
