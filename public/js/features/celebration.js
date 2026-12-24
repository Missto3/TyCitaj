// Full-screen celebration of a streak or a finished book.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { timerBookCover } from "../core/book-markup.js";
import { $, escapeHtml } from "../core/dom.js";
import { formatBookCount, formatDayCount, localDayNumber } from "../core/format.js";
import { uiLocale } from "../core/i18n.js";
import { books } from "../core/state.js";
import { isReadingClosing, isReadingOpen, whenReadingClosed } from "./reading-state.js";
import { readingDayNumbers } from "./reading-streaks.js";

const STREAK_MILESTONES = {
  3: ["Tri dni v rade!", "Z troch dní sa rodí zvyk. Drž sa ho."],
  7: ["Celý týždeň čítania!", "Sedem dní v rade. Knihy sa stávajú súčasťou každého dňa."],
  14: ["Dva týždne bez prestávky!", "Štrnásť dní za sebou. Toto je už poriadna čitateľská disciplína."],
  21: ["Tri týždne v rade!", "Hovorí sa, že 21 dní stačí na nový zvyk. Tento je tvoj."],
  30: ["Mesiac každodenného čítania!", "Tridsať dní v rade. Klobúk dole."],
  50: ["50 dní v rade!", "Polstovka. Málokto vydrží tak dlho."],
  100: ["100 dní v rade!", "Sto dní s knihou. Výnimočná vytrvalosť."],
  200: ["200 dní v rade!", "Dvesto dní. Čítanie je u teba samozrejmosť."],
  365: ["Celý rok čítania každý deň!", "365 dní v rade. Toto je legendárna séria."]
};

function renderCelebrationWeek() {
  const days = readingDayNumbers();
  const today = localDayNumber(new Date());
  $("#celebrate-week").innerHTML = Array.from({ length: 7 }, (_, index) => {
    const day = today - 6 + index;
    const date = new Date(day * 86400000);
    const label = new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()).toLocaleDateString(uiLocale(), { weekday: "narrow" });
    return `<span class="celebrate-day${days.has(day) ? " is-read" : ""}${day === today ? " is-today" : ""}"><i></i>${escapeHtml(label)}</span>`;
  }).join("");
}

// Fireworks: where each one goes off (percent of the screen), when, and how big it is.
const FIREWORKS = [{ x: 50, y: 36, delay: 0, size: 1 }, { x: 22, y: 24, delay: 0.4, size: 0.75 }, { x: 78, y: 28, delay: 0.75, size: 0.8 }];

const PIECES = 30;

// Confetti goes off like fireworks: it shoots from one point to all sides, slows down, then sinks a little and fades.
function launchConfetti(layer = $("#celebrate-confetti"), colors = ["gold", "cream", "leaf", "white"]) {
  layer.innerHTML = "";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const reach = Math.min(window.innerWidth, window.innerHeight, 900) * 0.46;
  for (const { x, y, delay, size } of FIREWORKS) {
    for (let index = 0; index < PIECES; index += 1) {
      const piece = document.createElement("span");
      const angle = ((index + Math.random() * 0.8) / PIECES) * Math.PI * 2;
      const distance = reach * size * (0.35 + Math.random() * 0.65);
      piece.className = `confetti-piece is-${colors[index % colors.length]}`;
      piece.style.left = `${x}%`;
      piece.style.top = `${y}%`;
      piece.style.animationDelay = `${delay}s`;
      piece.style.animationDuration = `${1.7 + Math.random() * 0.7}s`;
      piece.style.setProperty("--dx", `${Math.round(Math.cos(angle) * distance)}px`);
      piece.style.setProperty("--dy", `${Math.round(Math.sin(angle) * distance)}px`);
      piece.style.setProperty("--fall", `${Math.round(60 + Math.random() * 90)}px`);
      piece.style.setProperty("--spin", `${Math.round(Math.random() * 720 - 360)}deg`);
      layer.append(piece);
    }
  }
}

// Confetti over whatever is on screen, with nothing to close: taps go through it and it cleans up after itself.
export function burstConfetti() {
  if (document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const layer = document.createElement("div");
  layer.className = "confetti-burst";
  layer.setAttribute("aria-hidden", "true");
  document.body.append(layer);
  launchConfetti(layer, ["gold", "leaf", "deep", "blush"]);
  setTimeout(() => layer.remove(), 3600);
}

// Celebrations that came while another one was on screen; they follow one after another.
const waitingCelebrations = [];

let celebratedWaiters = [];

// Resolves when no celebration is on screen or waiting.
export function whenCelebrated() {
  if (!$("#celebrate-dialog").open && !waitingCelebrations.length) return Promise.resolve();
  return new Promise((resolve) => celebratedWaiters.push(resolve));
}

function showNextCelebration() {
  if ($("#celebrate-dialog").open) return;
  const next = waitingCelebrations.shift();
  if (next) return showCelebration(next);
  const waiters = celebratedWaiters;
  celebratedWaiters = [];
  waiters.forEach((resolve) => resolve());
}

function showCelebration({ kind, eyebrow, badge, title, message }) {
  const dialog = $("#celebrate-dialog");
  // Reading mode and the book on its way to the shelf are not covered; the celebration comes after them.
  if (dialog.open || isReadingOpen() || isReadingClosing()) {
    waitingCelebrations.push({ kind, eyebrow, badge, title, message });
    if (!dialog.open) void whenReadingClosed().then(showNextCelebration);
    return;
  }
  dialog.dataset.kind = kind;
  $("#celebrate-eyebrow").textContent = eyebrow;
  $("#celebrate-badge").innerHTML = badge;
  $("#celebrate-title").textContent = title;
  $("#celebrate-message").textContent = message;
  renderCelebrationWeek();
  if (!dialog.open) dialog.showModal();
  launchConfetti();
  if (navigator.vibrate) navigator.vibrate([40, 60, 90]);
  $("#celebrate-close").focus();
}

export function celebrateStreak(days, newRecord) {
  const milestone = STREAK_MILESTONES[days];
  const [title, message] = milestone || (days === 2 ?
    ["Druhý deň v rade!", "Séria sa začala. Zajtra pokračuj a nechaj ju rásť."] :
    newRecord ? [`${days} dní v rade!`, "Ešte nikdy nebola tvoja séria taká dlhá. Nový osobný rekord."] :
    ["Séria pokračuje!", `Už ${formatDayCount(days)} v rade s knihou. Takto ďalej.`]);
  showCelebration({
    kind: "streak",
    eyebrow: newRecord ? "Nový osobný rekord" : milestone ? "Míľnik série" : "Séria čítania",
    badge: `<strong>${days}</strong><span>${escapeHtml(days === 1 ? "deň" : days < 5 ? "dni v rade" : "dní v rade")}</span>`,
    title,
    message
  });
}

export function celebrateFinishedBook(book, streakDays) {
  const year = new Date().getFullYear();
  const readThisYear = books.filter((item) => item.status === "Prečítané" && item.completedAt && new Date(item.completedAt).getFullYear() === year).length;
  const parts = [`„${book.title}“ pribudla medzi prečítané.`];
  if (readThisYear > 0) parts.push(`Tento rok máš prečítané: ${formatBookCount(readThisYear)}.`);
  if (streakDays) parts.push(`Séria čítania: ${formatDayCount(streakDays)}.`);
  showCelebration({
    kind: "book",
    eyebrow: "Dočítané",
    badge: timerBookCover(book),
    title: "Kniha dočítaná!",
    message: parts.join(" ")
  });
}

// A new level or a new badge (features/reader-level.js).
export function celebrateReward({ eyebrow, badge, title, message }) {
  showCelebration({ kind: "reward", eyebrow, badge, title, message });
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupCelebration() {
  $("#celebrate-close").addEventListener("click", () => $("#celebrate-dialog").close());

  $("#celebrate-dialog").addEventListener("close", () => {
    $("#celebrate-confetti").innerHTML = "";
    setTimeout(showNextCelebration, 250);
  });
}
