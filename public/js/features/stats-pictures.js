// Pictures of the statistics: every number has a small drawing that says how much it is (stack of paper, dial, piles of books,
// bubbles, podium). Only markup is made here; what is counted is in stats.js.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { escapeHtml } from "../core/dom.js";
import { formatBookCount, formatDayCount, formatReadingDuration } from "../core/format.js";
import { uiLocale } from "../core/i18n.js";
import { spineCoverStyle } from "./spine-style.js";

const bookColor = (book) => spineCoverStyle(book).base;

const svg = (body, box = "0 0 24 24") => `<svg viewBox="${box}" aria-hidden="true">${body}</svg>`;

const ICONS = {
  flame: svg('<path d="M12.5 3.5c1.2 3.4-.6 4.6-.6 4.6s-.4-1.7-2.1-2.6C10 9 6.5 10 6.5 14a5.5 5.5 0 0 0 11 0c0-3.5-2.1-6-5-10.5Z"/>'),
  trophy: svg('<path d="M7 4.5h10v4.5a5 5 0 0 1-10 0zM7 6H4v1.5A3.5 3.5 0 0 0 7.5 11M17 6h3v1.5a3.5 3.5 0 0 1-3.5 3.5M12 14v3.5M8.5 19.5h7"/>'),
  hourglass: svg('<path d="M7 3.5h10M7 20.5h10M8 3.5c0 5 8 5.5 8 8.500s-8 3.5-8 8.500M16 3.5c0 5-8 5.5-8 8.500s8 3.5 8 8.5"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2m9-9h-2M5 12H3m15.4-6.4-1.5 1.500M7.1 16.900l-1.5 1.500m12.8 0-1.5-1.500M7.1 7.1 5.6 5.6"/>'),
  ruler: svg('<path d="M4 15.5 15.5 4 20 8.5 8.5 20zM7.5 12l2 2M10.5 9l2.5 2.500M13.5 6l2 2"/>'),
  pause: svg('<circle cx="12" cy="12" r="8.5"/><path d="M10 9v6M14 9v6"/>'),
  closed: svg('<path d="M6.5 4h11v16h-11A1.5 1.5 0 0 1 5 18.500v-13A1.5 1.5 0 0 1 6.5 4zM9 4v16M12 9h3"/>'),
  calendar: svg('<path d="M7 3v3M17 3v3M4 10h16M6.5 5h11A2.5 2.5 0 0 1 20 7.500v10a2.5 2.5 0 0 1-2.5 2.500h-11A2.5 2.5 0 0 1 4 17.500v-10A2.5 2.5 0 0 1 6.5 5z"/>')
};

const WEEKDAYS = ["Po", "Ut", "St", "Št", "Pi", "So", "Ne"];

const plural = (count, one, few, many) => count === 1 ? one : count < 5 ? few : many;

// The cover of a book, or a cover in its colour with the first letter.
function coverPicture(book) {
  if (!book) return "";
  return book.cover ? `<span class="stat-cover"><img src="${escapeHtml(book.cover)}" alt="" loading="lazy"></span>` :
    `<span class="stat-cover" style="background:${bookColor(book)}">${escapeHtml(book.title.trim().slice(0, 1).toLocaleUpperCase("sk"))}</span>`;
}

// Books standing next to each other; a thicker book for more pages.
function standingBooks(list, limit) {
  const shown = list.slice(0, limit);
  return `${shown.map((book) => {
    const pages = Math.max(80, Math.min(900, Number(book.totalPages) || 300));
    return `<i style="background:${bookColor(book)};width:${Math.round(14 + pages / 30)}px;height:${72 + (book.title.length * 7) % 25}%"></i>`;
  }).join("")}${list.length > limit ? `<b>+${list.length - limit}</b>` : ""}`;
}

function timeNote(minutes) {
  const days = Math.floor(minutes / 1440);
  if (days >= 3) return plural(days, "", `To sú ${days} celé dni aj noci s knihou.`, `To je ${days} celých dní aj nocí s knihou.`);
  const films = Math.floor(minutes / 120);
  if (films) return plural(films, "Za ten čas by prešiel jeden film.", `Za ten čas by prešli ${films} filmy.`, `Za ten čas by prešlo ${films} filmov.`);
  return minutes ? "Dobrý začiatok, príbeh sa rozbieha." : "Kniha už čaká, stačí zapnúť stopky.";
}

// Measured on a real book, not on office paper: the pages of a 1000-page book, without the covers, are 5.5 cm thick.
function paperNote(pages) {
  if (!pages) return "Zo záznamov s rozsahom strán.";
  const centimetres = pages * 0.0055;
  if (centimetres < 0.1) return "Prvé listy sú otočené.";
  const meters = centimetres >= 100;
  const height = (meters ? centimetres / 100 : centimetres).toLocaleString(uiLocale(), { maximumFractionDigits: 1 });
  return meters ? `Stoh papiera vysoký asi ${height} m.` : `Stoh papiera vysoký asi ${height} cm.`;
}

function paperStack(pages) {
  const sheets = pages ? Math.max(1, Math.min(14, Math.round(Math.sqrt(pages) / 2.2))) : 0;
  return `<span class="stat-paper" aria-hidden="true">${Array.from({ length: sheets }, (unused, index) => `<i style="--i:${index};--x:${(index * 5) % 7 - 3}px"></i>`).join("")}</span>`;
}

function dial(pace) {
  const share = Math.min(1, pace / 100);
  return `<span class="stat-dial" aria-hidden="true">${svg(`<path class="is-track" pathLength="100" d="M10 56a46 46 0 0 1 92 0"/><path class="is-value" pathLength="100" stroke-dasharray="${Math.round(share * 100)} 200" d="M10 56a46 46 0 0 1 92 0"/><g class="is-hand" style="--turn:${Math.round(share * 180 - 90)}deg"><path d="M56 56V22"/></g><circle cx="56" cy="56" r="5"/>`, "0 0 112 64")}</span>`;
}

function clock(minutes) {
  return `<span class="stat-clock" aria-hidden="true">${svg(`<circle class="is-face" cx="32" cy="32" r="29"/><circle class="is-value" cx="32" cy="32" r="14.5" pathLength="60" stroke-dasharray="${Math.min(60, minutes)} 60" transform="rotate(-90 32 32)"/><path class="is-ticks" d="M32 6v4M32 54v4M6 32h4M54 32h4"/>`, "0 0 64 64")}</span>`;
}

function dayDots(month) {
  return `<span class="stat-dots" aria-hidden="true">${month.map((state) => `<i class="is-${state}"></i>`).join("")}</span>`;
}

function dayRing(share) {
  return `<span class="stat-ring" aria-hidden="true">${svg(`<circle class="is-track" cx="32" cy="32" r="26"/><circle class="is-value" cx="32" cy="32" r="26" pathLength="100" stroke-dasharray="${Math.round(share * 100)} 100" transform="rotate(-90 32 32)"/>`, "0 0 64 64")}<b>${Math.round(share * 100)} %</b></span>`;
}

// The overview: data = { minutes, count, pages, pace, days, average, completed, covers, streaks, week, month, dayShare, label }.
export function overviewMarkup(data) {
  const { streaks } = data;
  const tile = (key, kind, label, value, note, picture) => {
    const tag = key ? "button" : "article";
    return `<${tag} class="reading-stat is-${kind}"${key ? ` type="button" data-stat-detail="${key}" aria-haspopup="dialog"` : ""}><span class="reading-stat-label">${escapeHtml(label)}</span>${picture}<strong class="reading-stat-value">${escapeHtml(value)}</strong><small class="reading-stat-note">${escapeHtml(note)}</small></${tag}>`;
  };
  const missing = streaks.longest - streaks.current;
  const record = !streaks.longest ? "Rekord sa ešte len začne písať." : missing > 0 ? `Na nový rekord ešte ${formatDayCount(missing + 1)}.` : "Práve teraz padá rekord.";
  const books = data.completed.length;
  return [
    tile("time", "time", "Čas s knihou", formatReadingDuration(data.minutes), timeNote(data.minutes),
      `<span class="stat-fan" aria-hidden="true">${data.covers.slice(0, 4).map(coverPicture).join("")}</span>`),
    tile("", "streak", "Aktuálna séria", formatDayCount(streaks.current), streaks.current ? "Oheň horí, nenechaj ho zhasnúť." : "Stačí dnes chvíľu čítať a oheň sa zapáli.",
      `<span class="stat-flame${streaks.current ? "" : " is-out"}" aria-hidden="true">${ICONS.flame}</span><span class="stat-week" aria-hidden="true">${data.week.map((day) => `<i class="${day.read ? "is-read" : ""}${day.today ? " is-today" : ""}">${WEEKDAYS[day.weekday]}</i>`).join("")}</span>`),
    tile("", "record", "Najdlhšia séria", formatDayCount(streaks.longest), record, `<span class="stat-trophy" aria-hidden="true">${ICONS.trophy}</span>`),
    tile("pages", "pages", "Prečítané strany", String(data.pages), paperNote(data.pages), paperStack(data.pages)),
    tile("pace", "pace", "Tempo čítania", `${data.pace} str./h`, data.pace ? `Kniha s 300 stranami zaberie asi ${formatReadingDuration(Math.max(10, Math.round(1800 / data.pace) * 10))}.` : "Pri záznamoch so známym rozsahom strán.", dial(data.pace)),
    tile("books", "books", "Prečítané knihy", String(books), books ? data.label : "Miesto na poličke je pripravené.", `<span class="stat-books" aria-hidden="true">${standingBooks(data.completed, 12)}</span>`),
    tile("days", "days", "Čitateľské dni", String(data.days), data.month ? "Každá bodka je jeden deň." : "Podiel dní s knihou.", data.month ? dayDots(data.month) : dayRing(data.dayShare)),
    tile("average", "average", "Priemer na deň", formatReadingDuration(data.average), "V dňoch, keď sa čítalo.", clock(data.average))
  ].join("");
}

// The yearly challenge as a shelf: one place for every book of the goal.
export function challengeShelfMarkup(finished, goal) {
  if (goal > 40) return "";
  return Array.from({ length: goal }, (unused, index) => {
    const book = finished[index];
    return book ? `<i style="background:${bookColor(book)};height:${76 + (book.title.length * 7) % 25}%"></i>` : '<i class="is-free"></i>';
  }).join("");
}

// Room for the highest pile with its number; a year with a book a month needs no tall empty chart.
export const pilesHeight = (columns) => Math.min(190, 62 + 20 * Math.max(1, ...columns.map((column) => column.books.length)));

// Finished books of each month (or year) lying on a pile.
export function pilesMarkup(columns) {
  const most = Math.max(1, ...columns.map((column) => column.books.length));
  const thickness = Math.min(20, Math.floor(1280 / most) / 10);
  return columns.map(({ label, books }) => {
    const tip = books.length ? `${label}: ${formatBookCount(books.length)} – ${books.map((book) => book.title).join(", ")}` : `${label}: žiadna dočítaná kniha`;
    const pile = books.map((book, index) => `<i style="--i:${Math.min(index, 14)};background:${bookColor(book)};width:${80 + (book.title.length * 7) % 21}%"></i>`).join("");
    return `<button class="stats-bar" type="button" data-tip="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}"><span class="stats-bar-track"><span class="stats-bar-value">${books.length || ""}</span><span class="stats-pile" style="--thick:${thickness}px">${pile}</span></span><span class="stats-bar-label">${escapeHtml(label)}</span></button>`;
  }).join("");
}

const rankAttributes = (kind, item) => {
  const amount = `${formatBookCount(item.books)}${item.minutes ? ` · ${formatReadingDuration(item.minutes)}` : ""}`;
  return `type="button" data-rank-kind="${kind}" data-rank-key="${escapeHtml(item.key)}" aria-haspopup="dialog" title="${escapeHtml(amount)}"`;
};

// What the items are compared by: reading time, or the number of books when no time is known.
const measureOf = (items) => items.some((item) => item.minutes) ? "minutes" : "books";

const rankValue = (item) => item.minutes ? formatReadingDuration(item.minutes) : formatBookCount(item.books);

// Genres as bubbles: the area follows the reading time.
export function bubblesMarkup(items) {
  const measure = measureOf(items);
  const most = Math.max(1, ...items.map((item) => item[measure]));
  return items.map((item, index) => {
    const size = Math.round(Math.max(88, 156 * Math.sqrt(item[measure] / most)));
    return `<button class="stats-bubble" ${rankAttributes("genre", item)} style="--size:${size}px;--i:${index}"><strong>${escapeHtml(item.key)}</strong><span>${escapeHtml(rankValue(item))}</span>${size >= 116 ? `<span>${escapeHtml(formatBookCount(item.books))}</span>` : ""}</button>`;
  }).join("");
}

// Authors on a podium, the others in a row under it. Every item carries its most read book in "book".
export function podiumMarkup(items) {
  const measure = measureOf(items);
  const most = Math.max(1, ...items.map((item) => item[measure]));
  const place = (item, index) => `<button class="stats-place is-${index + 1}" ${rankAttributes("author", item)}>${coverPicture(item.book)}<strong>${escapeHtml(item.key)}</strong><span>${escapeHtml(rankValue(item))}</span><span>${escapeHtml(formatBookCount(item.books))}</span><b class="stats-step-block" style="height:${Math.round(34 + 70 * (item[measure] / most))}px">${index + 1}</b></button>`;
  const rest = items.slice(3).map((item, index) => `<button class="stats-runner" ${rankAttributes("author", item)}><b>${index + 4}</b>${coverPicture(item.book)}<strong>${escapeHtml(item.key)}</strong><span>${escapeHtml(rankValue(item))}</span></button>`).join("");
  return `<div class="stats-podium">${items.slice(0, 3).map(place).join("")}</div>${rest}`;
}

// Records as cards to collect: a cover, a drawing or the seven days of the week.
export function recordsMarkup(records) {
  return records.map(({ label, value, note, book, icon, week }) => {
    const top = week ? Math.max(1, ...week) : 1;
    const picture = book ? coverPicture(book) : week ?
      `<span class="stat-weekdays">${week.map((minutes, index) => `<i class="${minutes === top ? "is-top" : ""}"><u style="height:${Math.max(6, Math.round((minutes / top) * 100))}%"></u>${WEEKDAYS[index]}</i>`).join("")}</span>` :
      `<span class="stat-medal">${ICONS[icon] || ICONS.closed}</span>`;
    const body = `<span class="stats-record-picture" aria-hidden="true">${picture}</span><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong><span class="stats-record-note">${escapeHtml(note)}</span>`;
    return book ? `<button class="stats-record" type="button" data-book-details="${escapeHtml(book.id)}">${body}</button>` : `<div class="stats-record">${body}</div>`;
  }).join("");
}
