// Reader level and the reader's path dialog.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "../core/dom.js";
import { books } from "../core/state.js";
import { formatReadingDuration } from "../core/format.js";

// Reader level from the total reading time. Level N is reached after (N − 1)² × 2 hours: 2 h, 8 h, 18 h, 32 h…
const READER_LEVEL_NAMES = ["Začínajúci čitateľ", "Zvedavý čitateľ", "Pravidelný čitateľ", "Knihomoľ", "Pohlcovač príbehov", "Majster strán", "Strážca knižnice", "Legenda knižnice"];

function readerLevelState() {
  const minutes = books.reduce((sum, book) => sum + (Array.isArray(book.sessions) ? book.sessions : []).reduce((part, session) => part + (Number(session.minutes) || 0), 0), 0);
  const hours = minutes / 60;
  const level = Math.floor(Math.sqrt(hours / 2)) + 1;
  const from = (level - 1) ** 2 * 2;
  const to = level ** 2 * 2;
  return { minutes, hours, level, to, rank: Math.min(READER_LEVEL_NAMES.length - 1, Math.floor((level - 1) / 2)), percent: Math.round(((hours - from) / (to - from)) * 100),
    next: `Do úrovne ${level + 1} chýba ${formatReadingDuration(Math.max(1, Math.ceil((to - hours) * 60)))} čítania.` };
}

export function renderReaderLevel() {
  const state = readerLevelState();
  const text = (selector, value) => { if ($(selector).textContent !== value) $(selector).textContent = value; };
  text("#reader-level-number", String(state.level));
  text("#reader-level-name", READER_LEVEL_NAMES[state.rank]);
  text("#reader-level-next", state.next);
  $("#reader-level-fill").style.width = `${state.percent}%`;
}

// Reader's path: all ranks with their limits in hours. A rank has two levels and starts after 8 × (position)² hours.
function openLevelDialog() {
  const state = readerLevelState();
  const lock = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
  $("#level-body").innerHTML = `<div class="level-now"><span class="reader-level-badge">${state.level}</span><div><strong>${escapeHtml(READER_LEVEL_NAMES[state.rank])}</strong><small>${escapeHtml(`Celkový čas čítania: ${formatReadingDuration(Math.round(state.minutes))}`)}</small></div></div>
        <ol class="level-path">${READER_LEVEL_NAMES.map((name, index) => {
          const last = index === READER_LEVEL_NAMES.length - 1;
          const step = index < state.rank ? "done" : index === state.rank ? "now" : "locked";
          const levels = last ? `Úroveň ${index * 2 + 1} a vyššie` : `Úroveň ${index * 2 + 1} až ${index * 2 + 2}`;
          const since = index ? `od ${8 * index * index} h čítania` : "od prvej minúty";
          // Every level of the rank with the hours it needs: reached ones are ticked, so the whole road so far is seen.
          const first = index * 2 + 1;
          const rankLevels = last ? Array.from({ length: Math.max(2, state.level - first + 2) }, (_, offset) => first + offset) : [first, first + 1];
          const chips = rankLevels.map((level) => {
            const hours = (level - 1) ** 2 * 2;
            const kind = level < state.level ? "done" : level === state.level ? "now" : "locked";
            return `<span class="level-chip is-${kind}">${kind === "done" ? '<b aria-hidden="true">✓</b>' : ""}<span>${escapeHtml(`Úroveň ${level}`)}</span><small>${escapeHtml(hours ? `${hours} h` : "štart")}</small></span>`;
          }).join("");
          return `<li class="level-step is-${step}"><span class="level-node">${step === "done" ? "✓" : step === "now" ? state.level : lock}</span><div><strong>${escapeHtml(name)}</strong><small>${escapeHtml(levels)} · ${escapeHtml(since)}</small><div class="level-chips">${chips}</div>${step === "now" ?
            `<div class="reader-level-bar"><span style="width: ${state.percent}%"></span></div><small>${escapeHtml(state.next)}</small>` : ""}</div></li>`;
        }).join("")}</ol>
        <p class="level-rule">Úroveň rastie s časom, ktorý stráviš čítaním. Každá ďalšia chce o trochu viac hodín.</p>`;
  $("#level-dialog").showModal();
  // The current rank is what the reader came to see.
  const current = $("#level-body .level-step.is-now");
  if (current) current.scrollIntoView({ block: "center" });
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupReaderLevel() {
  $("#reader-level").addEventListener("click", openLevelDialog);

  $("#reader-level").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openLevelDialog();
  });

  $("#level-close").addEventListener("click", () => $("#level-dialog").close());

  $("#level-dialog").addEventListener("click", (event) => { if (event.target === $("#level-dialog")) $("#level-dialog").close(); });
}
