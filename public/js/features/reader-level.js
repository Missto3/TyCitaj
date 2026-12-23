// Reader level, badges and the reader's path dialog.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { books } from "../core/state.js";
import { formatReadingDuration } from "../core/format.js";
import { celebrateReward } from "./celebration.js";
import { getReadingStreaks } from "./reading-streaks.js";

// How the rewards work (2026-12-22). They follow what holds up in habit apps: progress that is always visible,
// rewards that are earned by real reading and never given for nothing, a next goal that is close, and a moment of
// celebration when something is reached.
//  - Level: from the total reading time. Level N is reached after (N − 1)² × 2 hours: 2 h, 8 h, 18 h, 32 h…
//    Every level has its own name; no two levels share one.
//  - Badges: milestones in books, hours, pages and streaks, and a few for a way of reading (a long session, a late
//    night). A locked badge shows how far it is.
const READER_LEVEL_NAMES = ["Nový čitateľ", "Listovač", "Zvedavý čitateľ", "Večerný čitateľ", "Pravidelný čitateľ", "Lovec príbehov", "Knihomoľ",
  "Pohlcovač príbehov", "Znalec kapitol", "Majster strán", "Zberateľ svetov", "Sprievodca knižnicou", "Strážca knižnice", "Kronikár", "Mudrc z čitárne",
  "Veľmajster príbehov", "Knižný alchymista", "Archivár vekov", "Hrdina tisícich strán", "Legenda knižnice"];

const levelName = (level) => READER_LEVEL_NAMES[Math.min(level, READER_LEVEL_NAMES.length) - 1];

const levelHours = (level) => (level - 1) ** 2 * 2;

const icon = (paths) => `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const BADGE_ICONS = {
  book: icon('<path d="M4.5 5.5c2.8-1 5.3-.5 7.5 1.5 2.2-2 4.7-2.5 7.5-1.5v12c-2.8-1-5.3-.5-7.5 1.5-2.2-2-4.7-2.5-7.5-1.5zM12 7v12"></path>'),
  clock: icon('<circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path>'),
  flame: icon('<path d="M12.5 3.5c1.2 3.4-.6 4.6-.6 4.6s-.4-1.7-2.1-2.6C10 9 6.5 10 6.5 14a5.5 5.5 0 0 0 11 0c0-3.5-2.6-5.6-5-10.5z"></path>'),
  pages: icon('<path d="M7 3.5h7l4 4v13H7zM14 3.5v4h4M10 12h5M10 16h5"></path>'),
  bolt: icon('<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"></path>'),
  moon: icon('<path d="M20.5 13.4A8.5 8.5 0 1 1 10.6 3.5a6.7 6.7 0 0 0 9.9 9.9z"></path>'),
  sun: icon('<circle cx="12" cy="12" r="4"></circle><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"></path>'),
  stack: icon('<path d="M12 3.5 3.5 8l8.5 4.5L20.5 8zM3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5"></path>'),
  compass: icon('<circle cx="12" cy="12" r="8.5"></circle><path d="m15.5 8.5-2 5-5 2 2-5z"></path>')
};

// [id, icon, name, what it takes, which number it counts, how much of it is needed]
const BADGES = [
  ["book-1", "book", "Prvá dočítaná", "Dočítaj prvú knihu", "finished", 1],
  ["book-5", "book", "Päť kníh", "Dočítaj 5 kníh", "finished", 5],
  ["book-10", "book", "Desiatka", "Dočítaj 10 kníh", "finished", 10],
  ["book-25", "book", "Štvrťstovka", "Dočítaj 25 kníh", "finished", 25],
  ["book-50", "book", "Polstovka", "Dočítaj 50 kníh", "finished", 50],
  ["book-100", "book", "Stovka kníh", "Dočítaj 100 kníh", "finished", 100],
  ["hours-10", "clock", "Desať hodín", "Čítaj spolu 10 hodín", "hours", 10],
  ["hours-50", "clock", "Päťdesiat hodín", "Čítaj spolu 50 hodín", "hours", 50],
  ["hours-100", "clock", "Sto hodín", "Čítaj spolu 100 hodín", "hours", 100],
  ["hours-250", "clock", "Štvrť tisícky hodín", "Čítaj spolu 250 hodín", "hours", 250],
  ["streak-3", "flame", "Tri dni v rade", "Čítaj 3 dni po sebe", "streak", 3],
  ["streak-7", "flame", "Týždeň v rade", "Čítaj 7 dní po sebe", "streak", 7],
  ["streak-14", "flame", "Dva týždne v rade", "Čítaj 14 dní po sebe", "streak", 14],
  ["streak-30", "flame", "Mesiac v rade", "Čítaj 30 dní po sebe", "streak", 30],
  ["streak-100", "flame", "Sto dní v rade", "Čítaj 100 dní po sebe", "streak", 100],
  ["pages-1000", "pages", "Tisíc strán", "Prečítaj 1 000 strán", "pages", 1000],
  ["pages-5000", "pages", "Päťtisíc strán", "Prečítaj 5 000 strán", "pages", 5000],
  ["pages-10000", "pages", "Desaťtisíc strán", "Prečítaj 10 000 strán", "pages", 10000],
  ["marathon", "bolt", "Maratónec", "Čítaj 2 hodiny na jedno posedenie", "longest", 120],
  ["night", "moon", "Nočná sova", "Čítaj po jedenástej večer", "night", 1],
  ["early", "sun", "Ranné vtáča", "Čítaj pred siedmou ráno", "early", 1],
  ["thick", "stack", "Hrubokniha", "Dočítaj knihu so 600 a viac stranami", "thick", 1],
  ["genres", "compass", "Cestovateľ žánrami", "Dočítaj knihy z 5 žánrov", "genres", 5]
];

// Everything the level and the badges are counted from, in one pass over the library.
function readerNumbers() {
  const numbers = { minutes: 0, finished: 0, pages: 0, longest: 0, night: 0, early: 0, thick: 0 };
  const genres = new Set();
  for (const book of books) {
    const read = book.status === "Prečítané";
    const total = Number(book.totalPages) || 0;
    numbers.pages += read ? total : Math.min(Number(book.currentPage) || 0, total || Infinity);
    if (read) {
      numbers.finished += 1;
      if (total >= 600) numbers.thick = 1;
      for (const genre of Array.isArray(book.genres) ? book.genres : []) genres.add(genre);
    }
    for (const session of Array.isArray(book.sessions) ? book.sessions : []) {
      const minutes = Number(session.minutes) || 0;
      if (minutes <= 0) continue;
      numbers.minutes += minutes;
      numbers.longest = Math.max(numbers.longest, minutes);
      const hour = new Date(session.date).getHours();
      if (hour >= 23 || hour < 4) numbers.night = 1;
      if (hour >= 4 && hour < 7) numbers.early = 1;
    }
  }
  numbers.hours = numbers.minutes / 60;
  numbers.genres = genres.size;
  numbers.streak = getReadingStreaks().longest;
  return numbers;
}

function readerLevelState() {
  const numbers = readerNumbers();
  const level = Math.floor(Math.sqrt(numbers.hours / 2)) + 1;
  const from = levelHours(level);
  const to = levelHours(level + 1);
  const badges = BADGES.map(([id, picture, name, hint, key, goal]) => {
    const value = Math.min(goal, Math.floor(numbers[key] || 0));
    return { id, picture, name, hint, key, goal, value, earned: value >= goal, share: value / goal };
  });
  // The nearest goal: the locked badge that is closest to done.
  const nextBadge = badges.filter((badge) => !badge.earned).sort((left, right) => right.share - left.share)[0] || null;
  return { ...numbers, level, to, name: levelName(level), percent: Math.round(((numbers.hours - from) / (to - from)) * 100), badges, nextBadge,
    earned: badges.filter((badge) => badge.earned).length,
    next: `Do úrovne ${level + 1} chýba ${formatReadingDuration(Math.max(1, Math.ceil((to - numbers.hours) * 60)))} čítania.` };
}

// Badges of one kind form a ladder: [number they count, name of the ladder, icon, what the number is].
const BADGE_FAMILIES = [["finished", "Knihy", "book", "Dočítané knihy"], ["hours", "Hodiny", "clock", "Hodiny čítania"], ["streak", "Série", "flame", "Najdlhšia séria dní"],
  ["pages", "Strany", "pages", "Prečítané strany"]];

const shortNumber = (value) => value >= 1000 ? `${value / 1000}k` : String(value);

const badgeMarkup = (badge, small = false) =>
  `<span class="reward-badge${badge.earned ? " is-earned" : ""}${small ? " is-small" : ""}" title="${escapeHtml(badge.name)}">${BADGE_ICONS[badge.picture]}</span>`;

export function renderReaderLevel() {
  const state = readerLevelState();
  const text = (selector, value) => { if ($(selector).textContent !== value) $(selector).textContent = value; };
  text("#reader-level-number", String(state.level));
  text("#reader-level-name", state.name);
  text("#reader-level-next", state.next);
  $("#reader-level-fill").style.width = `${state.percent}%`;
  const earned = state.badges.filter((badge) => badge.earned).slice(-4);
  const next = state.nextBadge;
  const html = `<div class="reward-row">${earned.map((badge) => badgeMarkup(badge, true)).join("")}<span class="reward-count">${escapeHtml(`Odznaky ${state.earned} z ${state.badges.length}`)} ›</span></div>${next ?
    `<div class="reward-next"><span>${escapeHtml(`Najbližší odznak: ${next.name}`)}</span><b>${next.value} / ${next.goal}</b></div>` : ""}`;
  if ($("#reader-level-badges").renderedHtml !== html) {
    $("#reader-level-badges").renderedHtml = html;
    $("#reader-level-badges").innerHTML = html;
  }
}

// A new level or badge is celebrated once. What was already reached is remembered in the device; on a new device
// (or right after this feature arrived) everything reached so far is taken as seen, so nothing floods the screen.
export function checkRewards() {
  if (!books.length) return;
  const state = readerLevelState();
  const earnedIds = state.badges.filter((badge) => badge.earned).map((badge) => badge.id);
  let seen = null;
  try {
    seen = JSON.parse(localStorage.getItem("tycitaj-rewards-seen") || "null");
  } catch { /* damaged note: start again from what is reached now */ }
  const remember = (level, ids) => localStorage.setItem("tycitaj-rewards-seen", JSON.stringify({ level, badges: ids }));
  if (!seen || !Array.isArray(seen.badges)) return remember(state.level, earnedIds);
  const fresh = state.badges.filter((badge) => badge.earned && !seen.badges.includes(badge.id));
  const levelUp = state.level > (Number(seen.level) || 1);
  if (!fresh.length && !levelUp) return;
  remember(Math.max(state.level, Number(seen.level) || 1), [...new Set([...seen.badges, ...earnedIds])]);
  if (levelUp) {
    celebrateReward({ eyebrow: "Nová úroveň", badge: `<strong>${state.level}</strong><span>${escapeHtml("úroveň")}</span>`, title: state.name,
      message: `Dosiahol si úroveň ${state.level}. Spolu máš načítané ${formatReadingDuration(Math.round(state.minutes))}.` });
  }
  for (const badge of fresh) {
    celebrateReward({ eyebrow: "Nový odznak", badge: `<span class="celebrate-icon">${BADGE_ICONS[badge.picture]}</span>`, title: badge.name, message: `${badge.hint}: splnené.` });
  }
}

const badgeLine = (badge) => `<span><b>${escapeHtml(badge.name)}</b> · ${escapeHtml(badge.hint)}</span>${badge.earned ? `<i class="reward-done">${escapeHtml("Získaný")}</i>` :
  `<i>${badge.value} / ${badge.goal}</i>`}`;

// Badges: one ladder for each kind of milestone (the medals in a row, the next one with its progress) and the single ones.
function openBadgesDialog() {
  const state = readerLevelState();
  const families = BADGE_FAMILIES.map(([key, name, picture, label]) => {
    const steps = state.badges.filter((badge) => badge.key === key);
    const next = steps.find((badge) => !badge.earned);
    const shown = next || steps[steps.length - 1];
    const reached = steps.filter((badge) => badge.earned).length;
    return `<section class="reward-family"><header><span class="reward-family-icon">${BADGE_ICONS[picture]}</span><strong>${escapeHtml(name)}</strong><small><span>${escapeHtml(label)}</span> <b>${Math.floor(state[key] || 0)}</b></small></header>
        <ol class="reward-ladder" style="--reached: ${Math.max(0, reached - 1 + (next ? next.share : 0)) / Math.max(1, steps.length - 1)}">${steps.map((badge) =>
          `<li><button class="reward-medal${badge.earned ? " is-earned" : badge === next ? " is-next" : ""}" type="button" data-badge="${badge.id}" aria-pressed="${badge === shown}" aria-label="${escapeHtml(badge.name)}">${shortNumber(badge.goal)}</button></li>`).join("")}</ol>
        <p class="reward-line" aria-live="polite">${badgeLine(shown)}</p></section>`;
  }).join("");
  const singles = state.badges.filter((badge) => !BADGE_FAMILIES.some(([key]) => key === badge.key)).map((badge) =>
    `<li class="reward-card${badge.earned ? " is-earned" : ""}">${badgeMarkup(badge)}<div><strong>${escapeHtml(badge.name)}</strong><small>${escapeHtml(badge.hint)}</small>${badge.earned || badge.goal === 1 ? "" :
      `<small class="reward-progress">${badge.value} / ${badge.goal}</small>`}</div></li>`).join("");
  $("#level-title").textContent = "Odznaky";
  $("#level-body").innerHTML = `<div class="reward-summary"><strong>${state.earned}</strong><span>${escapeHtml(`z ${state.badges.length} odznakov`)}</span><div class="reader-level-bar"><span style="width: ${Math.round((state.earned / state.badges.length) * 100)}%"></span></div></div>
        ${families}
        <section class="reward-family"><header><span class="reward-family-icon">${BADGE_ICONS.bolt}</span><strong>Zvláštne</strong><small>${escapeHtml("Za spôsob čítania")}</small></header><ul class="reward-singles">${singles}</ul></section>
        <p class="level-rule">Odznaky sú za knihy, hodiny, strany a série dní. Ťukni na medailu a uvidíš, čo treba.</p>`;
  $("#level-dialog").dataset.kind = "badges";
  $("#level-dialog").showModal();
  $("#level-body").scrollTop = 0;
}

// Reader's path: where the reader is and every level with the hours it takes.
function openLevelDialog() {
  const state = readerLevelState();
  const lock = icon('<path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z"></path>');
  const shown = Math.max(READER_LEVEL_NAMES.length, state.level + 1);
  const levels = Array.from({ length: shown }, (_, index) => index + 1).map((level) => {
    const step = level < state.level ? "done" : level === state.level ? "now" : "locked";
    const hours = levelHours(level);
    return `<li class="level-step is-${step}"><span class="level-node">${step === "done" ? "✓" : step === "now" ? level : lock}</span><div><strong>${escapeHtml(levelName(level))}</strong><small>${escapeHtml(`Úroveň ${level}`)} · ${escapeHtml(hours ? `od ${hours} h čítania` : "od prvej minúty")}</small>${step === "now" ?
      `<div class="reader-level-bar"><span style="width: ${state.percent}%"></span></div><small>${escapeHtml(state.next)}</small>` : ""}</div></li>`;
  }).join("");
  $("#level-body").innerHTML = `<div class="level-now"><span class="reader-level-badge">${state.level}</span><div><strong>${escapeHtml(state.name)}</strong><small>${escapeHtml(`Celkový čas čítania: ${formatReadingDuration(Math.round(state.minutes))}`)}</small><div class="reader-level-bar"><span style="width: ${state.percent}%"></span></div><small>${escapeHtml(state.next)}</small></div></div>
        <ol class="level-path">${levels}</ol>
        <p class="level-rule">Úroveň rastie s časom, ktorý stráviš čítaním. Každá ďalšia chce o trochu viac hodín.</p>`;
  $("#level-title").textContent = "Cesta čitateľa";
  $("#level-dialog").dataset.kind = "levels";
  $("#level-dialog").showModal();
  // The path opens on the level the reader is at, not on level 1.
  const now = $("#level-body").querySelector(".level-step.is-now");
  $("#level-body").scrollTop = now ? Math.max(0, now.offsetTop - $("#level-body").offsetTop - 150) : 0;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupReaderLevel() {
  // The card has two doors: the level (number, name, progress) opens the path, the row of badges opens the badges.
  $("#reader-level").addEventListener("click", (event) => event.target.closest("#reader-level-badges") ? openBadgesDialog() : openLevelDialog());

  $("#reader-level").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (event.target.closest("#reader-level-badges")) openBadgesDialog();
    else openLevelDialog();
  });

  // A tapped medal tells what it is for.
  $("#level-body").addEventListener("click", (event) => {
    const medal = event.target.closest("[data-badge]");
    if (!medal) return;
    const badge = readerLevelState().badges.find((item) => item.id === medal.dataset.badge);
    const family = medal.closest(".reward-family");
    family.querySelectorAll("[data-badge]").forEach((item) => item.setAttribute("aria-pressed", String(item === medal)));
    family.querySelector(".reward-line").innerHTML = badgeLine(badge);
  });

  $("#level-close").addEventListener("click", () => $("#level-dialog").close());

  $("#level-dialog").addEventListener("click", (event) => { if (event.target === $("#level-dialog")) $("#level-dialog").close(); });
}
