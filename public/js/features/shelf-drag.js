// Dragging on the 3D shelf while its look is edited: a book to a new place, a figure along the shelf, a figure from
// the look sheet onto the shelf. ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "../core/dom.js";
import { SHELF_FIGURES } from "./shelf-figures.js";
import { placeShelfBook, setShelfDecor, shelfDecorList, shelfSheetTab } from "./shelf-3d.js";

// A finger also scrolls the shelf, so a touch picks a thing up only after it rests on it for a moment; a mouse picks
// it up as soon as it moves. A tap without a move stays a tap (the older way: choose, then tap the place).
const HOLD_MS = 220;
const MOVE_START = 6;
const HOLD_SLACK = 9;

// The drag in progress: { kind: "book" | "decor" | "figure", source, id, index, type, pointerId, touch, startX, startY,
// x, y, active, timer, ghost, mark, grabX, grabY, drop, frame }.
let drag = null;
let suppressClick = false;

function shelf() {
  return document.querySelector("#book-grid .spine-shelf");
}

// Where the dragged thing would land: between which two things on the shelf. Null when the pointer is off the shelf.
function dropAt(x, y) {
  const board = shelf();
  if (!board) return null;
  const area = board.getBoundingClientRect();
  if (x < area.left - 30 || x > area.right + 30 || y < area.top - 30 || y > area.bottom + 30) return null;
  const sheet = $("#shelf-sheet").getBoundingClientRect();
  if (y > sheet.top) return null;
  const items = [...board.children].filter((item) => item !== drag.source && item.matches(".spine, .shelf-decor"));
  if (!items.length) return { items, position: 0, left: area.left + 18, bottom: area.top + 200 };
  let best = null;
  for (const item of items) {
    const box = item.getBoundingClientRect();
    // A row is the band above the board the thing stands on; the nearest row counts more than the nearest thing.
    const above = Math.max(0, box.bottom - 190 - y);
    const below = Math.max(0, y - box.bottom - 22);
    const score = (above + below) * 5 + Math.abs(x - (box.left + box.width / 2));
    if (!best || score < best.score) best = { item, box, score };
  }
  const after = x > best.box.left + best.box.width / 2;
  return { items, position: items.indexOf(best.item) + (after ? 1 : 0), left: after ? best.box.right + 1 : best.box.left - 3, bottom: best.box.bottom };
}

function showDrop() {
  drag.drop = dropAt(drag.x, drag.y);
  const board = shelf();
  if (!drag.drop || !board) {
    if (drag.mark) drag.mark.hidden = true;
    return;
  }
  if (!drag.mark || drag.mark.parentNode !== board) {
    if (drag.mark) drag.mark.remove();
    drag.mark = document.createElement("i");
    drag.mark.className = "shelf-drop-mark";
    board.appendChild(drag.mark);
  }
  const area = board.getBoundingClientRect();
  drag.mark.hidden = false;
  drag.mark.style.transform = `translate(${Math.round(drag.drop.left - area.left - board.clientLeft)}px, ${Math.round(drag.drop.bottom - area.top - board.clientTop - 150)}px)`;
}

function moveGhost() {
  drag.ghost.style.transform = `translate(${Math.round(drag.x - drag.grabX)}px, ${Math.round(drag.y - drag.grabY)}px)`;
}

// The thing under the finger: a copy that follows the pointer. It lives in a bare stand-in of the shelf, so the copy
// of a book keeps the look the shelf's styles give it.
function pickUp() {
  clearTimeout(drag.timer);
  drag.active = true;
  const box = drag.source.getBoundingClientRect();
  const holder = document.createElement("div");
  holder.className = "spine-shelf shelf-drag-ghost";
  let copy;
  if (drag.kind === "figure") {
    copy = document.createElement("span");
    const figure = SHELF_FIGURES.find(([id]) => id === drag.type);
    copy.className = `shelf-decor${figure[3] === "sit" ? " is-sitting" : ""}`;
    copy.innerHTML = figure[1];
    if (drag.source.dataset.glow !== undefined) {
      copy.dataset.glow = "";
      copy.style.setProperty("--glow", drag.source.style.getPropertyValue("--glow"));
    }
    copy.dataset.size = drag.source.dataset.size || "m";
    // Held by its foot: the middle of its width, a little above its bottom edge (its size is known once it is drawn).
    drag.grabX = null;
  } else {
    copy = drag.source.cloneNode(true);
    copy.removeAttribute("data-book3d");
    copy.removeAttribute("data-decor");
    copy.classList.remove("is-moving");
    copy.style.width = `${box.width}px`;
    copy.style.height = `${box.height}px`;
    drag.grabX = drag.startX - box.left;
    drag.grabY = drag.startY - box.top;
  }
  copy.style.margin = "0";
  copy.classList.add("shelf-drag-copy");
  holder.appendChild(copy);
  document.body.appendChild(holder);
  drag.ghost = holder;
  if (drag.grabX === null) {
    drag.grabX = copy.offsetWidth / 2;
    drag.grabY = copy.offsetHeight * .82;
  }
  drag.source.classList.add("is-dragged");
  document.body.classList.add("shelf-dragging");
  if (drag.touch && navigator.vibrate) navigator.vibrate(10);
  moveGhost();
  showDrop();
  drag.frame = requestAnimationFrame(autoScroll);
}

// Near the top of the screen or just above the look sheet the page scrolls, so a far place can be reached.
function autoScroll() {
  if (!drag || !drag.active) return;
  const sheetTop = $("#shelf-sheet").getBoundingClientRect().top;
  const step = drag.y < 96 ? -Math.ceil((96 - drag.y) / 6) : drag.y > sheetTop - 56 && drag.y < sheetTop ? Math.ceil((drag.y - sheetTop + 56) / 6) : 0;
  if (step) {
    const before = window.scrollY;
    window.scrollBy(0, step);
    if (window.scrollY !== before) showDrop();
  }
  drag.frame = requestAnimationFrame(autoScroll);
}

function endDrag(commit) {
  const ended = drag;
  drag = null;
  clearTimeout(ended.timer);
  cancelAnimationFrame(ended.frame);
  if (!ended.active) return;
  ended.ghost.remove();
  if (ended.mark) ended.mark.remove();
  ended.source.classList.remove("is-dragged");
  document.body.classList.remove("shelf-dragging");
  // The click that follows the release belongs to the drag, not to what lies under the pointer.
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 60);
  if (!commit) return;
  const drop = ended.drop;
  if (!drop) {
    // A figure let go over the look sheet leaves the shelf.
    if (ended.kind === "decor" && ended.y > $("#shelf-sheet").getBoundingClientRect().top) {
      setShelfDecor(shelfDecorList().filter((item, index) => index !== ended.index));
    }
    return;
  }
  const booksBefore = drop.items.slice(0, drop.position).filter((item) => item.matches(".spine"));
  if (ended.kind === "book") return placeShelfBook(ended.id, booksBefore.length);
  const after = booksBefore.length ? booksBefore[booksBefore.length - 1].dataset.book3d : "";
  const list = shelfDecorList();
  if (ended.kind === "figure") return setShelfDecor([...list, { after, type: ended.type }]);
  // A figure moved along the shelf keeps its place among the figures and stands behind another book.
  if (list[ended.index] && list[ended.index].after !== after) {
    setShelfDecor(list.map((item, index) => index === ended.index ? { ...item, after } : item));
  }
}

function startTracking(event, details) {
  if (drag || (event.pointerType === "mouse" && event.button !== 0)) return;
  drag = { ...details, pointerId: event.pointerId, touch: event.pointerType === "touch", startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false };
  if (drag.touch) drag.timer = setTimeout(() => { if (drag && !drag.active) pickUp(); }, HOLD_MS);
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupShelfDrag() {
  $("#book-grid").addEventListener("pointerdown", (event) => {
    if (!document.body.classList.contains("shelf-editing")) return;
    const decor = event.target.closest(".shelf-decor[data-decor]");
    if (decor) return startTracking(event, { kind: "decor", source: decor, index: Number(decor.dataset.decor) });
    const spine = event.target.closest(".spine[data-book3d]");
    if (spine && shelfSheetTab === "order") startTracking(event, { kind: "book", source: spine, id: spine.dataset.book3d });
  });

  $("#shelf-sheet-body").addEventListener("pointerdown", (event) => {
    const figure = event.target.closest("[data-figure]");
    if (figure) startTracking(event, { kind: "figure", source: figure, type: figure.dataset.figure });
  });

  document.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    const moved = Math.hypot(drag.x - drag.startX, drag.y - drag.startY);
    if (!drag.active) {
      // A finger that moves before the hold is over is scrolling; a mouse that moves is dragging.
      if (drag.touch) {
        if (moved > HOLD_SLACK) endDrag(false);
        return;
      }
      if (moved < MOVE_START) return;
      pickUp();
    }
    moveGhost();
    showDrop();
  });

  document.addEventListener("pointerup", (event) => {
    if (drag && event.pointerId === drag.pointerId) endDrag(true);
  });
  document.addEventListener("pointercancel", (event) => {
    if (drag && event.pointerId === drag.pointerId) endDrag(false);
  });

  // While a thing is carried the finger must not scroll the page or open the long-press menu.
  document.addEventListener("touchmove", (event) => {
    if (drag && drag.active) event.preventDefault();
  }, { passive: false });
  document.addEventListener("contextmenu", (event) => {
    if (drag) event.preventDefault();
  });
  document.addEventListener("click", (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.stopPropagation();
    event.preventDefault();
  }, true);
}
