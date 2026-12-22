// Reading tab: current book hero, today, next reads.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { uiLanguage } from "../core/i18n.js";
import { books, timer } from "../core/state.js";
import { ARROW_ICON, PAUSE_ICON, PLAY_ICON, PLUS_ICON } from "../core/icons.js";
import { formatBookCount, formatDayCount, formatReadingDuration, relativeDayLabel } from "../core/format.js";
import { showToast } from "../core/toast.js";
import { bookActivityTime, bookLastSessionTime, progress } from "../core/book-model.js";
import { coverHeroStyle } from "./cover-color.js";
import { getReadingStreaks } from "./stats.js";
import { setSkipReadingScreenOnStart, startReadingBook } from "./reading-timer.js";
import { timerBooksForSelection } from "./timer-book-picker.js";
import { openReadingSession } from "./reading-sessions.js";
import { openBookDetails } from "./book-details.js";
import { openBook } from "./book-form.js";

export let featuredBookId = "";

// Pace in pages per hour: from this book first, otherwise from the whole library.
export function readingPace(book) {
  const collect = (list) => {
    let pages = 0;
    let minutes = 0;
    for (const item of list) {
      for (const session of Array.isArray(item.sessions) ? item.sessions : []) {
        if (session.startPage === undefined || session.startPage === null || session.startPage === "") continue;
        const start = Number(session.startPage);
        const end = Number(session.page);
        const sessionMinutes = Number(session.minutes);
        if (Number.isFinite(start) && Number.isFinite(end) && end > start && sessionMinutes > 0) {
          pages += end - start;
          minutes += sessionMinutes;
        }
      }
    }
    return minutes > 0 ? (pages * 60) / minutes : 0;
  };
  return (book && collect([book])) || collect(books);
}

export function timeLeftLabel(book, page, pace) {
  const total = book && Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  if (!total || !pace) return "";
  const left = Math.max(0, total - page);
  if (!left) return "dočítané";
  return `~${formatReadingDuration(Math.max(1, Math.round((left * 60) / pace)))}`;
}

function weekReadingMinutes() {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, () => 0);
  for (const book of books) {
    for (const session of Array.isArray(book.sessions) ? book.sessions : []) {
      const date = new Date(session.date);
      const minutes = Number(session.minutes) || 0;
      if (!Number.isFinite(date.getTime()) || minutes <= 0) continue;
      const index = Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - monday) / 86400000);
      if (index >= 0 && index < 7) days[index] += minutes;
    }
  }
  return { days, todayIndex: (now.getDay() + 6) % 7 };
}

export function renderNowReading() {
  const reading = books.filter((book) => book.status === "Čítam")
    .sort((left, right) => bookActivityTime(right) - bookActivityTime(left));
  const activeId = timer.startedAt || timer.elapsed ? timer.bookId : "";
  const selectable = timerBooksForSelection();
  if (selectable.some((book) => book.id === activeId)) featuredBookId = activeId;
  if (!selectable.some((book) => book.id === featuredBookId)) featuredBookId = reading.length ? reading[0].id : "";
  const featured = selectable.find((book) => book.id === featuredBookId);
  $("#now-reading-title").textContent = featured ? (featured.status === "Čítam" ? "Práve čítam" : "Vybraná kniha") : "Začni čítať";
  $("#now-reading-count").textContent = reading.length > 1 ? `${formatBookCount(reading.length)} naraz` : "";

  const coverOf = (book) => book.cover ? `<img src="${escapeHtml(book.cover)}" alt="">` :
    `<span aria-hidden="true">${escapeHtml(book.title.trim().slice(0, 1).toLocaleUpperCase("sk") || "✦")}</span>`;
  const week = weekReadingMinutes();
  const weekTotal = week.days.reduce((total, minutes) => total + minutes, 0);
  const weekMax = Math.max(30, ...week.days);
  const weekHtml = `<div class="today-week" role="img" aria-label="Čítanie v tomto týždni: ${formatReadingDuration(weekTotal)}" title="Tento týždeň: ${escapeHtml(formatReadingDuration(weekTotal))}">
        ${(uiLanguage === "en" ? ["M", "T", "W", "T", "F", "S", "S"] : ["P", "U", "S", "Š", "P", "S", "N"]).map((label, index) =>
          `<span class="now-week-day${index === week.todayIndex ? " is-today" : ""}" title="${week.days[index]} min"><i><b style="height:${Math.round((week.days[index] / weekMax) * 100)}%"></b></i>${label}</span>`
        ).join("")}
      </div>`;

  let html = "";
  if (featured) {
    const total = Number(featured.totalPages) > 0 ? Number(featured.totalPages) : 0;
    const page = Number(featured.currentPage) || 0;
    const pc = progress(featured);
    const live = featured.id === activeId;
    const left = timeLeftLabel(featured, page, readingPace(featured));
    const last = relativeDayLabel(bookLastSessionTime(featured));
    const facts = [
      total ? `Zostáva <b>${Math.max(0, total - page)} strán</b>` : "",
      left ? `Do konca <b>${escapeHtml(left)}</b>` : "",
      last ? `Naposledy <b>${escapeHtml(last)}</b>` : "Ešte bez záznamu"
    ].filter(Boolean).map((fact) => `<span>${fact}</span>`).join("");
    const readLabel = `${PLAY_ICON}<span>${featured.status === "Čítam" ? "Čítať teraz" : "Začať čítať"}</span>`;
    const actionsMarkup = live ?
      `<div class="now-live${timer.startedAt ? " is-running" : " is-paused"}">
              <div class="now-live-clock"><span class="now-live-dot" aria-hidden="true"></span><div><strong id="now-live-time" role="timer">00:00:00</strong><small>${timer.startedAt ? "Stopky bežia" : "Stopky sú pozastavené"}</small></div></div>
              <div class="now-live-buttons">
                <button class="button now-live-toggle" type="button" data-live-toggle aria-label="${timer.startedAt ? "Pozastaviť stopky" : "Pokračovať v čítaní"}" title="${timer.startedAt ? "Pozastaviť stopky" : "Pokračovať v čítaní"}">${timer.startedAt ? PAUSE_ICON : PLAY_ICON}</button>
                <button class="button primary" type="button" data-read-now="${escapeHtml(featured.id)}"><span>Otvoriť čítanie</span>${ARROW_ICON}</button>
              </div>
            </div>` :
      `<div class="now-hero-actions">
              <button class="button primary" type="button" data-read-now="${escapeHtml(featured.id)}">${readLabel}</button>
              <button class="button" type="button" data-log-session="${escapeHtml(featured.id)}">${PLUS_ICON}<span>Zapísať čítanie</span></button>
            </div>`;
    html += `<article class="now-hero is-cover${live ? (timer.startedAt ? " is-live" : " is-paused") : ""}"${coverHeroStyle(featured)}>
          <button class="now-hero-cover" type="button" data-book-details="${escapeHtml(featured.id)}" aria-label="Zobraziť podrobnosti knihy ${escapeHtml(featured.title)}">${coverOf(featured)}</button>
          <div class="now-hero-copy">
            <span class="now-hero-eyebrow">${live ? "Práve teraz" : featured.status === "Čítam" ? "Pokračuj tam, kde príbeh prestal" : "Pripravená na čítanie"}</span>
            <h3 title="${escapeHtml(featured.title)}">${escapeHtml(featured.title)}</h3>
            <p>${escapeHtml(featured.author || "Neznámy autor")}</p>
            <div class="now-hero-meter">
              ${total ? `<div class="now-hero-bar" role="progressbar" aria-label="Pokrok v čítaní" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pc}"><span style="width:${pc ? `calc(10px + (100% - 20px) * ${pc / 100})` : "0"}"></span><i style="left:calc(10px + (100% - 20px) * ${pc / 100})"></i></div>` : ""}
              <div class="now-hero-meter-copy"><strong>Strana ${escapeHtml(page)}${total ? ` z ${escapeHtml(total)}` : ""}</strong>${total ? `<span>${pc} % knihy</span>` : ""}</div>
            </div>
            <div class="now-hero-facts">${facts}</div>
            ${actionsMarkup}
          </div>
        </article>`;
  } else {
    html += `<div class="now-empty"><div><strong>Čo budeš čítať?</strong><p>Vyber knihu z poličky alebo pridaj novú a spusti prvú čitateľskú chvíľu.</p></div><div class="now-hero-actions"><button class="button primary" type="button" data-pick-book>Vybrať knihu</button><button class="button" type="button" data-add-book>${PLUS_ICON}<span>Pridať knihu</span></button></div></div>`;
  }
  const shelf = reading.length > (featured && featured.status === "Čítam" ? 1 : 0) ? `<div class="now-shelf" role="group" aria-label="Ďalšie rozčítané knihy">${reading.map((book) =>
        `<button class="now-mini" type="button" data-feature-book="${escapeHtml(book.id)}" aria-pressed="${book.id === featuredBookId}" aria-label="${escapeHtml(book.title)}, ${progress(book)} %" title="${escapeHtml(book.title)}"><span class="now-mini-cover">${coverOf(book)}</span><span class="now-mini-bar"><i style="width:${progress(book)}%"></i></span></button>`
      ).join("")}</div>` : "<div></div>";
  html += `<div class="now-side">${shelf}</div>`;
  renderReadingToday(week, weekHtml);

  const row = $("#now-reading-row");
  if (row.renderedHtml !== html) {
    row.renderedHtml = html;
    row.innerHTML = html;
  }
  fitNowHero();
}

// On a phone the whole card of the book ends above the bottom menu, whatever sits above it (a return reminder,
// the demo note, a sync message): the cover takes the room that is left.
function fitNowHero() {
  const row = $("#now-reading-row");
  const hero = row.querySelector(".now-hero");
  const cover = hero && hero.querySelector(".now-hero-cover");
  if (!cover || !hero.offsetHeight) return;
  if (!window.matchMedia("(max-width: 860px)").matches) return row.style.removeProperty("--now-cover-h");
  const menu = document.querySelector(".nav").getBoundingClientRect();
  const bottom = menu.height ? menu.top : window.innerHeight;
  const top = hero.getBoundingClientRect().top + window.scrollY;
  const rest = hero.offsetHeight - cover.offsetHeight;
  const height = Math.round(Math.max(150, Math.min(480, bottom - 12 - top - rest)));
  if (row.style.getPropertyValue("--now-cover-h") !== `${height}px`) row.style.setProperty("--now-cover-h", `${height}px`);
}

// Reading tab: streak and today's time.
function renderReadingToday(week, weekHtml = "") {
  const streaks = getReadingStreaks();
  const today = week.days[week.todayIndex] || 0;
  const html = `<span class="today-stat${streaks.current ? " is-on" : ""}" title="Séria čítania"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.5 3.5c1.2 3.4-.6 4.6-.6 4.6s-.4-1.7-2.1-2.6C10 9 6.5 10 6.5 14a5.5 5.5 0 0 0 11 0c0-3.5-2.6-5.6-5-10.5z"></path></svg><strong>${escapeHtml(formatDayCount(streaks.current))}</strong><span>séria</span></span>
        <span class="today-stat" title="Dnes"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7.5"></circle><path d="M12 9v4l2.5 1.5M10 3h4"></path></svg><strong>${escapeHtml(formatReadingDuration(today))}</strong><span>dnes</span></span>
        ${weekHtml}`;
  const box = $("#reading-today");
  if (box.renderedHtml !== html) {
    box.renderedHtml = html;
    box.innerHTML = html;
  }
}

// An imported variable is read-only: other files change these through the functions below.
export function setFeaturedBookId(value) {
  featuredBookId = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupNowReading() {
  window.addEventListener("resize", fitNowHero);
  const fitWatcher = new ResizeObserver(fitNowHero);
  ["#now-reading", "#demo-bar", "#sync-banner"].forEach((selector) => fitWatcher.observe($(selector)));

  $("#now-reading-row").addEventListener("click", (event) => {
    if (event.target.closest("[data-add-book]")) return openBook();
    const readNow = event.target.closest("[data-read-now]");
    if (readNow) return startReadingBook(readNow.dataset.readNow);
    const logSession = event.target.closest("[data-log-session]");
    if (logSession) return openReadingSession(logSession.dataset.logSession);
    const details = event.target.closest("[data-book-details]");
    if (details) openBookDetails(books.find((book) => book.id === details.dataset.bookDetails));
  });

  $("#now-reading-row").addEventListener("click", (event) => {
    const feature = event.target.closest("[data-feature-book]");
    if (feature) {
      featuredBookId = feature.dataset.featureBook;
      renderNowReading();
      return;
    }
    if (event.target.closest("[data-pick-book]")) {
      if (!timerBooksForSelection().length) return showToast("Najprv pridaj knihu alebo nastav knihe stav „Chcem čítať“.");
      $("#timer-book-trigger").click();
    }
  });

  $("#now-reading-row").addEventListener("click", (event) => {
    if (!event.target.closest("[data-live-toggle]")) return;
    setSkipReadingScreenOnStart(true);
    $("#timer-start").click();
    setSkipReadingScreenOnStart(false);
  });
}
