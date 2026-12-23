// The row of shelves above the books, and its order: hold a shelf and drag it to its place. The order belongs to the account
// and travels with the library. ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { writeAccountSetting } from "../core/account-settings.js";
import { render } from "../core/actions.js";
import { isLoanKind } from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { books, demoMode, setShelfKey } from "../core/state.js";
import { readAccountSetting } from "../core/synced-settings.js";
import { showToast } from "../core/toast.js";
import { endListSelect } from "./book-list.js";
import {
  allCustomShelves, currentShelf, isReturnedBook, MORE_STATUSES, PRESET_SHELVES, RETURNED_SHELF, shelfMatcher
} from "./shelf-model.js";

// The row also scrolls under a finger, so a touch picks a shelf up only after a short hold; a mouse as soon as it moves.
const HOLD_MS = 350;

const MOVE_START = 6;

const HOLD_SLACK = 9;

const EDGE = 44;

// The drag in progress: { chip, pointerId, touch, startX, startY, x, grab, active, timer, frame }.
let drag = null;

let suppressClick = false;

function savedChipOrder() {
  try {
    const saved = JSON.parse(readAccountSetting("tycitaj-shelf-chips") || "[]");
    return Array.isArray(saved) ? saved.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}

// Keys of the shelves in the order the reader chose; a shelf without a place stays behind the one it follows by default,
// the reader's own shelves go to the end.
function orderChips(keys) {
  const saved = savedChipOrder();
  const result = saved.filter((key) => keys.includes(key));
  if (!result.length) return keys;
  keys.forEach((key, index) => {
    if (result.includes(key)) return;
    const before = key.startsWith("shelf:") ? -1 : result.indexOf(keys[index - 1]);
    if (before < 0) result.push(key);
    else result.splice(before + 1, 0, key);
  });
  return result;
}

const chipKeys = () => [...$("#shelf-chips").querySelectorAll("[data-shelf-key]")].map((chip) => chip.dataset.shelfKey);

function saveChipOrder() {
  const next = chipKeys();
  // A shelf that is not in the row right now (nothing is lent) keeps its place behind the one it followed.
  const saved = savedChipOrder();
  const own = new Set(allCustomShelves().map((shelf) => shelf.key));
  saved.forEach((key, index) => {
    if (next.includes(key) || (key.startsWith("shelf:") && !own.has(key))) return;
    next.splice(index ? next.indexOf(saved[index - 1]) + 1 : 0, 0, key);
  });
  writeAccountSetting("tycitaj-shelf-chips", JSON.stringify(next.slice(0, 200)));
}

// The other shelf jumps over the dragged one. The dragged chip itself never leaves the page, a finger would lose it.
function hop(other, before) {
  const from = other.getBoundingClientRect().left;
  if (before) drag.chip.before(other);
  else drag.chip.after(other);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  other.animate([{ transform: `translateX(${from - other.getBoundingClientRect().left}px)` }, { transform: "none" }], { duration: 180, easing: "ease-out" });
}

function follow() {
  const row = $("#shelf-chips");
  const { chip } = drag;
  const place = () => chip.offsetLeft - row.offsetLeft - row.scrollLeft + row.getBoundingClientRect().left;
  const left = drag.x - drag.grab;
  const right = left + chip.offsetWidth;
  // The front edge of the held shelf passes the middle of its neighbour: that is when they change places.
  const isShelf = (item) => item && item.matches("[data-shelf-key]");
  const centre = (item) => item.offsetLeft - row.offsetLeft - row.scrollLeft + row.getBoundingClientRect().left + item.offsetWidth / 2;
  while (isShelf(chip.nextElementSibling) && right > centre(chip.nextElementSibling)) hop(chip.nextElementSibling, true);
  while (isShelf(chip.previousElementSibling) && left < centre(chip.previousElementSibling)) hop(chip.previousElementSibling, false);
  chip.style.transform = `translateX(${Math.round(left - place())}px) scale(1.05)`;
}

// Runs while a shelf is held: at the edge of the row the row scrolls by itself.
function run() {
  if (!drag || !drag.active) return;
  const row = $("#shelf-chips");
  const box = row.getBoundingClientRect();
  if (drag.x > box.right - EDGE) row.scrollLeft += 7;
  else if (drag.x < box.left + EDGE) row.scrollLeft -= 7;
  follow();
  drag.frame = requestAnimationFrame(run);
}

function pickUp() {
  if (!drag || drag.active) return;
  drag.active = true;
  drag.grab = drag.startX - drag.chip.getBoundingClientRect().left;
  try { drag.chip.setPointerCapture(drag.pointerId); } catch { /* the pointer is already gone, pointerup ends it */ }
  drag.chip.classList.add("is-dragged");
  if (drag.touch && navigator.vibrate) navigator.vibrate(12);
  run();
}

const isDraggingChip = () => Boolean(drag && drag.active);

function letGo(keep) {
  if (!drag) return;
  const { active, chip, timer, frame } = drag;
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  drag = null;
  if (!active) return;
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 60);
  chip.classList.remove("is-dragged");
  chip.style.transform = "";
  if (keep) saveChipOrder();
  $("#shelf-chips").renderedHtml = "";
  updateShelfFilterControls();
}

export function selectShelf(key) {
  setShelfKey(key);
  localStorage.setItem("tycitaj-shelf", key);
  endListSelect();
  closeShelfFilterPanels();
  render();
}

export function updateShelfFilterControls() {
  const current = currentShelf();
  const count = (matches) => books.filter(matches).length;
  const chip = (key, name, matches, extraClass = "") =>
    `<button class="shelf-chip${extraClass}" type="button" data-shelf-key="${escapeHtml(key)}" aria-pressed="${key === current.key}">${escapeHtml(name)}<span>${count(matches)}</span></button>`;
  const custom = allCustomShelves();
  // In the row: three own shelves, every one the reader gave a place to, and the open one (so that it can be given a place).
  const placed = savedChipOrder();
  const rowCustom = custom.filter((shelf) => placed.includes(shelf.key));
  for (const shelf of custom) if (!rowCustom.includes(shelf) && (rowCustom.length < 3 || shelf.key === current.key)) rowCustom.push(shelf);
  const chips = new Map([
    ...PRESET_SHELVES.map((status) => [`status:${status}`, chip(`status:${status}`, status, (book) => book.status === status)]),
    ["loan", chip("loan", "Mám požičané", (book) => isLoanKind(book, "borrowed"))],
    ...(current.key === "lent" || books.some((book) => isLoanKind(book, "lent")) ? [["lent", chip("lent", "Požičané niekomu", (book) => isLoanKind(book, "lent"))]] : []),
    ...rowCustom.map((shelf) => [shelf.key, chip(shelf.key, shelf.name, shelfMatcher(shelf), " is-custom")])
  ]);
  const hiddenSelected = !chips.has(current.key);
  const moreIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6"></circle><circle cx="12" cy="12" r="1.6"></circle><circle cx="18.5" cy="12" r="1.6"></circle></svg>';
  const chipsHtml = [
    ...orderChips([...chips.keys()]).map((key) => chips.get(key)),
    `<button class="shelf-chip shelf-more${hiddenSelected ? " has-active" : ""}" id="shelf-more" type="button" aria-expanded="${!$("#shelf-more-panel").hidden}" aria-controls="shelf-more-panel" aria-label="Ďalšie poličky" title="Ďalšie poličky">${moreIcon}</button>`
  ].join("");
  // Not under the finger that is just moving a shelf; the end of the drag draws the row again.
  if (!isDraggingChip() && $("#shelf-chips").renderedHtml !== chipsHtml) {
    $("#shelf-chips").renderedHtml = chipsHtml;
    $("#shelf-chips").innerHTML = chipsHtml;
  }
  const option = (key, name, matches) =>
    `<button type="button" data-shelf-key="${escapeHtml(key)}" aria-pressed="${key === current.key}">${escapeHtml(name)}<span>${count(matches)}</span></button>`;
  const panelHtml = `<div class="shelf-more-group"><small>Moje poličky</small><div class="shelf-more-options">${custom.map((shelf) =>
        option(shelf.key, shelf.name, shelfMatcher(shelf))).join("")}<button class="shelf-new" type="button" data-shelf-new>+ Nová polička</button></div></div>` +
    `<div class="shelf-more-group"><small>Ďalšie stavy</small><div class="shelf-more-options">${MORE_STATUSES.map((status) =>
          option(`status:${status}`, status, (book) => book.status === status)).join("")}${option("returned", RETURNED_SHELF, isReturnedBook)}</div></div>` +
    `<p class="shelf-more-hint">Podrž poličku v hornom rade a potiahni ju, kam chceš.${placed.length ? ' <button type="button" data-chips-reset>Pôvodné poradie</button>' : ""}</p>`;
  if ($("#shelf-more-panel").renderedHtml !== panelHtml) {
    $("#shelf-more-panel").renderedHtml = panelHtml;
    $("#shelf-more-panel").innerHTML = panelHtml;
  }
  const actionIcon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>`;
  const shareAction = demoMode ? "" : `<button class="button quiet" type="button" data-shelf-share>${actionIcon("M12 15V4M8 8l4-4 4 4M5 13v6h14v-6")}Zdieľať</button>`;
  // Chcem čítať: bookshop, book in hand. ISBN scanner straight from there, several books in a row too.
  const scanAction = current.key === "status:Chcem čítať" ? `<button class="button quiet" type="button" data-shelf-scan>${actionIcon("M4 8V5h4M16 5h4v3M20 16v3h-4M8 19H4v-3M7 9v6m3-6v6m3-6v6m3-6v6")}Načítať ISBN</button>` : "";
  const actions = scanAction + (current.shelf ? `${current.shelf.kind === "tag" ? `<button class="button primary" type="button" data-shelf-pick>${actionIcon("M12 5v14M5 12h14")}Pridať knihy</button>` : ""}<button class="button quiet" type="button" data-shelf-edit>${actionIcon("M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z")}Upraviť</button>` : "") + shareAction;
  if ($("#shelf-heading-actions").renderedHtml !== actions) {
    $("#shelf-heading-actions").renderedHtml = actions;
    $("#shelf-heading-actions").innerHTML = actions;
  }
  $("#shelf-title").textContent = current.shelf || current.key === "loan" || current.key === "lent" || current.key === "returned" || current.key.startsWith("status:") ? current.name : "Moja polička";
  $(".shelf-heading").classList.toggle("is-custom-shelf", Boolean(current.shelf && current.shelf.kind === "tag"));
  return current;
}

export function closeShelfFilterPanels() {
  $("#shelf-more-panel").hidden = true;
  $("#shelf-more").setAttribute("aria-expanded", "false");
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupShelfChips() {
  const row = $("#shelf-chips");

  row.addEventListener("pointerdown", (event) => {
    const chip = event.target.closest("[data-shelf-key]");
    if (!chip || drag || !event.isPrimary || event.button) return;
    const touch = event.pointerType !== "mouse";
    drag = { chip, pointerId: event.pointerId, touch, startX: event.clientX, startY: event.clientY, x: event.clientX, active: false };
    if (touch) drag.timer = setTimeout(pickUp, HOLD_MS);
  });

  window.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    if (drag.active) return;
    const moved = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (drag.touch && moved > HOLD_SLACK) letGo(false);
    else if (!drag.touch && moved > MOVE_START) pickUp();
  });

  window.addEventListener("pointerup", (event) => { if (drag && event.pointerId === drag.pointerId) letGo(true); });
  window.addEventListener("pointercancel", (event) => { if (drag && event.pointerId === drag.pointerId) letGo(false); });

  // A held shelf moves, the row under it does not scroll.
  row.addEventListener("touchmove", (event) => { if (isDraggingChip() && event.cancelable) event.preventDefault(); }, { passive: false });
  row.addEventListener("contextmenu", (event) => { if (drag) event.preventDefault(); });

  // The click after a drag must not open the shelf.
  row.addEventListener("click", (event) => {
    if (!suppressClick) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  // From the keyboard: Alt and an arrow.
  row.addEventListener("keydown", (event) => {
    const chip = event.target.closest("[data-shelf-key]");
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!chip || !step || !event.altKey) return;
    event.preventDefault();
    const other = step < 0 ? chip.previousElementSibling : chip.nextElementSibling;
    if (!other || !other.matches("[data-shelf-key]")) return;
    if (step < 0) chip.after(other);
    else chip.before(other);
    saveChipOrder();
    row.renderedHtml = "";
    updateShelfFilterControls();
    row.querySelector(`[data-shelf-key="${CSS.escape(chip.dataset.shelfKey)}"]`).focus();
  });

  $("#shelf-more-panel").addEventListener("click", (event) => {
    if (!event.target.closest("[data-chips-reset]")) return;
    writeAccountSetting("tycitaj-shelf-chips", null);
    updateShelfFilterControls();
    showToast("Poličky sú v pôvodnom poradí.", "ok");
  });
}
