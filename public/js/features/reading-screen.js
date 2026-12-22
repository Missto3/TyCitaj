// Full-screen reading mode and its opening, closing and shelving animations.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "../core/dom.js";
import { confirmDialog, readingScreen, timerChangeDialog, timerEditDialog } from "../core/elements.js";
import { books, timer } from "../core/state.js";
import { MOON_ICON, SUN_ICON } from "../core/icons.js";
import { hslToHex, isDarkMode } from "../core/appearance.js";
import { syncSystemBars } from "../core/android-bridge.js";
import { coverColorKey, coverColors, loadCoverColor } from "./cover-color.js";
import { spineCoverStyle, spineLabel } from "./shelf-3d.js";
import { fillBook3d } from "./book-3d.js";
import { syncReadingGoalChips } from "./reading-goal.js";
import { releaseScreenWakeLock, requestScreenWakeLock, updateTimerDisplay } from "./reading-timer.js";

// "Čítať teraz": the cover moves from the picture to the centre, the book opens and reading mode grows from its middle.
// "Otvoriť čítanie" (the timer already runs): reading mode grows straight from the button, without a book.
let animateReadingOpen = "";

let readingOpenSource = null;

let lastPressed = { element: null, time: 0 };

// Remembers where the reading is opened from (the button and the book cover next to it) while they are still on screen.
export function captureReadingOpenSource() {
  const button = Date.now() - lastPressed.time < 800 ? lastPressed.element : null;
  if (!button || !button.isConnected) return (readingOpenSource = null);
  const scope = button.closest(".now-hero, .now-shelf-item, article, dialog, li");
  const image = scope ? [...scope.querySelectorAll("img")].find((item) => item.getBoundingClientRect().width > 20) : null;
  readingOpenSource = { button: button.getBoundingClientRect(), image: image || null, imageRect: image ? image.getBoundingClientRect() : null };
  return readingOpenSource;
}

// Reading mode grows from a rectangle (the button or the open book) to the full screen, and back.
// It runs on transform and opacity only, so on the graphics chip and without repaints (clip-path and shadows stuttered on the phone):
// the screen shrinks into the rectangle and its content gets exactly the opposite transform, so it stands still and the screen only uncovers it.
function animateReadingRect(rect, duration, opening, hold) {
  const box = readingScreen.getBoundingClientRect();
  const vw = box.width || window.innerWidth;
  const vh = box.height || window.innerHeight;
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(vw, rect.right);
  const bottom = Math.min(vh, rect.bottom);
  const sx = Math.min(1, Math.max(24, right - left) / vw);
  const sy = Math.min(1, Math.max(24, bottom - top) / vh);
  const cx = (left + right) / 2 - vw / 2;
  const cy = (top + bottom) / 2 - vh / 2;
  const ease = (time) => time < .5 ? 4 * time * time * time : 1 - Math.pow(-2 * time + 2, 3) / 2;
  const steps = 32;
  const outer = [];
  const inner = [];
  for (let index = 0; index <= steps; index += 1) {
    const time = index / steps;
    const grown = opening ? ease(time) : 1 - ease(time);
    const kx = sx + (1 - sx) * grown;
    const ky = sy + (1 - sy) * grown;
    const tx = cx * (1 - grown);
    const ty = cy * (1 - grown);
    const opacity = opening ? Math.min(1, .2 + (time / .3) * .8) : time <= hold ? 1 : Math.max(0, 1 - (time - hold) / (1 - hold));
    outer.push({ transform: `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${kx.toFixed(5)}, ${ky.toFixed(5)})`, opacity, offset: time });
    inner.push({ transform: `scale(${(1 / kx).toFixed(5)}, ${(1 / ky).toFixed(5)}) translate(${(-tx).toFixed(2)}px, ${(-ty).toFixed(2)}px)`, offset: time });
  }
  const timing = { duration, easing: "linear", fill: opening ? "none" : "forwards" };
  // The app behind the screen dims slightly (depth), also through opacity only.
  const depth = document.createElement("div");
  depth.setAttribute("aria-hidden", "true");
  depth.style.cssText = "position:fixed;inset:0;z-index:69;pointer-events:none;background:rgba(0,0,0,.28);will-change:opacity;";
  document.body.append(depth);
  // On opening the dimming is gone again before the screen is full. The screen slows down at the end, so for the
  // last fifth of the time it stood almost full with a dark rim and round corners around it, and both vanished in
  // one frame: that was the blink at the end. Without the dimming the rim has the colour of the screen itself.
  const parts = [depth.animate(opening ? [{ opacity: 0 }, { opacity: 1, offset: .4 }, { opacity: 0, offset: .82 }, { opacity: 0 }] : [{ opacity: 1 }, { opacity: 0 }], { duration, easing: opening ? "linear" : "ease", fill: "forwards" })];
  const children = [...readingScreen.children];
  children.forEach((child) => {
    const childBox = child.getBoundingClientRect();
    child.style.transformOrigin = `${(vw / 2 - (childBox.left - box.left)).toFixed(1)}px ${(vh / 2 - (childBox.top - box.top)).toFixed(1)}px`;
    child.style.willChange = "transform";
    parts.push(child.animate(inner, timing));
  });
  readingScreen.style.overflow = "hidden";
  readingScreen.style.borderRadius = "28px";
  // The shadow would be cut off in the same frame as the corners, so only the closing screen has one.
  readingScreen.style.boxShadow = opening ? "" : "0 30px 90px rgba(0, 0, 0, .5)";
  readingScreen.style.willChange = "transform, opacity";
  const main = readingScreen.animate(outer, timing);
  let cleaned = false;
  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    parts.forEach((part) => part.cancel());
    depth.remove();
    children.forEach((child) => {
      child.style.transformOrigin = "";
      child.style.willChange = "";
    });
    ["overflow", "borderRadius", "boxShadow", "willChange"].forEach((name) => { readingScreen.style[name] = ""; });
  };
  // On closing, the clean-up comes after the animation is cancelled (the caller hides the screen first), otherwise the content would jump for a moment.
  main.addEventListener(opening ? "finish" : "cancel", clean);
  if (opening) main.addEventListener("cancel", clean);
  return main;
}

// With a running reading the screen opens from the pressed button and closes back into it as one piece: the whole
// screen grows and fades in from the button. (Uncovering it through a growing window, as the open book does, showed
// cut-outs of the screen flashing by, because a button is far smaller than a book.)
function zoomReadingScreen(rect, duration, opening) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const originX = (Math.max(0, rect.left) + Math.min(vw, rect.right)) / 2;
  const originY = (Math.max(0, rect.top) + Math.min(vh, rect.bottom)) / 2;
  const small = { transform: "scale(.24)", opacity: 0, borderRadius: "90px" };
  const full = { transform: "scale(1)", opacity: 1, borderRadius: "0px" };
  const depth = document.createElement("div");
  depth.setAttribute("aria-hidden", "true");
  depth.style.cssText = "position:fixed;inset:0;z-index:69;pointer-events:none;background:rgba(0,0,0,.28);will-change:opacity;";
  document.body.append(depth);
  const fade = depth.animate(opening ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], { duration, easing: "ease", fill: "forwards" });
  readingScreen.style.transformOrigin = `${originX.toFixed(1)}px ${originY.toFixed(1)}px`;
  readingScreen.style.overflow = "hidden";
  readingScreen.style.willChange = "transform, opacity";
  const main = readingScreen.animate(
    opening ? [small, { opacity: 1, offset: .5 }, full] : [full, { opacity: 1, offset: .45 }, small],
    { duration, easing: opening ? "cubic-bezier(.2, .85, .25, 1)" : "cubic-bezier(.55, 0, .8, .35)", fill: opening ? "none" : "forwards" }
  );
  let cleaned = false;
  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    fade.cancel();
    depth.remove();
    ["transformOrigin", "overflow", "willChange"].forEach((name) => { readingScreen.style[name] = ""; });
  };
  // On closing, the clean-up comes after the animation is cancelled (the caller hides the screen first).
  main.addEventListener(opening ? "finish" : "cancel", clean);
  if (opening) main.addEventListener("cancel", clean);
  return main;
}

function growReadingScreen(rect, radius, duration, after) {
  readingScreen.style.visibility = "";
  readingScreen.style.zIndex = "70";
  const grow = animateReadingRect(rect, duration, true, 0);
  const finish = () => {
    readingScreen.style.zIndex = "";
    if (after) after();
  };
  grow.onfinish = finish;
  grow.oncancel = finish;
}

// Closing mirrors opening. "hold" is the moment until which the screen stays opaque.
function shrinkScreenTo(rect, radius, duration, hold) {
  return animateReadingRect(rect, duration, false, hold);
}

function playBookOpening(book, done, quick = false) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const source = readingOpenSource;
  readingOpenSource = null;
  if (!book || reduced || !readingScreen.animate) return done();
  if (quick) {
    done();
    if (!source) return;
    readingScreen.style.zIndex = "70";
    const zoom = zoomReadingScreen(source.button, 440, true);
    zoom.onfinish = zoom.oncancel = () => { readingScreen.style.zIndex = ""; };
    return;
  }
  const layer = document.createElement("div");
  // is-placing: until the book is placed on the cover it must not animate (it would first fly out of the centre).
  layer.className = "book-open-anim is-placing";
  layer.setAttribute("aria-hidden", "true");
  layer.innerHTML = '<div class="b3-book"></div>';
  const node = layer.firstChild;
  const look = fillBook3d(node, book);
  document.body.append(layer);
  // Reading mode is prepared at once (hidden), so that it is ready when the book opens.
  done();
  readingScreen.style.visibility = "hidden";
  const screenStyle = getComputedStyle(readingScreen);
  const animBg = isDarkMode() ? (screenStyle.getPropertyValue("--bk-dim-bg").trim() || look.dark) : (screenStyle.getPropertyValue("--bk-bg").trim() || "#f5f2eb");
  layer.classList.toggle("is-light", !isDarkMode());
  layer.style.setProperty("--anim-bg", animBg);
  // The book starts exactly where the clicked cover is and moves to the centre from there.
  // The cover position was measured at the click; the picture may have been redrawn since (book status change), so both
  // the original and the new cover picture in "Práve čítam" are hidden.
  const image = source && source.image ? source.image : null;
  if (source && source.imageRect && source.imageRect.width) {
    document.body.classList.add("book-returning");
    const rect = source.imageRect;
    const scale = rect.height / (node.offsetHeight || 294);
    layer.style.setProperty("--fx", `${rect.left + rect.width / 2 - window.innerWidth / 2}px`);
    layer.style.setProperty("--fy", `${rect.top + rect.height / 2 - window.innerHeight / 2}px`);
    layer.style.setProperty("--fs", String(scale));
    layer.style.setProperty("--frx", "0deg");
    layer.style.setProperty("--fry", "0deg");
    if (image) image.style.visibility = "hidden";
  }
  if (quick) layer.classList.add("is-quick");
  void node.offsetWidth;
  layer.classList.remove("is-placing");
  void node.offsetWidth;
  requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add("is-in")));
  if (!quick) setTimeout(() => layer.classList.add("is-opening"), 900);
  // Open book: reading mode grows from the middle of the book (from both pages at once).
  setTimeout(() => {
    const pageRect = node.querySelector(".b3-page").getBoundingClientRect();
    const insideRect = node.querySelector(".b3-inside").getBoundingClientRect();
    const left = Math.min(pageRect.left, insideRect.left);
    const right = Math.max(pageRect.right, insideRect.right);
    const top = Math.min(pageRect.top, insideRect.top);
    const bottom = Math.max(pageRect.bottom, insideRect.bottom);
    growReadingScreen({ left, right, top, bottom }, 8, 800, () => {
      layer.remove();
      if (image) image.style.visibility = "";
      document.body.classList.remove("book-returning");
    });
  }, quick ? 1080 : 2150);
}

// Closing reading mode: the mode shrinks into the open book, the book closes and returns to its place
// (the cover in "Práve čítam"); when that is not there, the book closes and disappears.
let readingClosing = false;

function spreadRect(node) {
  const pageRect = node.querySelector(".b3-page").getBoundingClientRect();
  const insideRect = node.querySelector(".b3-inside").getBoundingClientRect();
  return {
    left: Math.min(pageRect.left, insideRect.left), right: Math.max(pageRect.right, insideRect.right),
    top: Math.min(pageRect.top, insideRect.top), bottom: Math.max(pageRect.bottom, insideRect.bottom)
  };
}

function playBookClosing(book, finish, shelve = false) {
  readingClosing = true;
  const layer = document.createElement("div");
  layer.className = "book-open-anim is-in is-open-static";
  layer.setAttribute("aria-hidden", "true");
  layer.innerHTML = '<div class="b3-book"></div>';
  const node = layer.firstChild;
  const look = fillBook3d(node, book);
  const screenStyle = getComputedStyle(readingScreen);
  layer.classList.toggle("is-light", !isDarkMode());
  layer.style.setProperty("--anim-bg", isDarkMode() ? (screenStyle.getPropertyValue("--bk-dim-bg").trim() || look.dark) : (screenStyle.getPropertyValue("--bk-bg").trim() || "#f5f2eb"));
  document.body.append(layer);
  void node.offsetWidth;
  const rect = spreadRect(node);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  readingScreen.style.zIndex = "70";
  const shrink = shrinkScreenTo(rect, 22, 680, .65);
  const done = () => {
    layer.remove();
    document.body.classList.remove("book-returning");
    readingClosing = false;
  };
  shrink.oncancel = () => {
    readingScreen.style.zIndex = "";
    finish();
    done();
  };
  shrink.onfinish = () => {
    readingScreen.style.zIndex = "";
    finish();
    shrink.oncancel = null;
    shrink.cancel();
    if (shelve) return shelveBook(layer, node, book, done);
    // Target: the cover of the same book in "Práve čítam", if it is on screen.
    const target = [...document.querySelectorAll(`.now-hero-cover[data-book-details="${CSS.escape(book.id)}"] img`)].find((image) => {
      const box = image.getBoundingClientRect();
      return box.width > 20 && box.bottom > 0 && box.top < vh;
    });
    if (target) {
      const box = target.getBoundingClientRect();
      layer.style.setProperty("--fx", `${box.left + box.width / 2 - vw / 2}px`);
      layer.style.setProperty("--fy", `${box.top + box.height / 2 - vh / 2}px`);
      layer.style.setProperty("--fs", String(box.height / (node.offsetHeight || 294)));
      document.body.classList.add("book-returning");
    } else {
      layer.classList.add("no-target");
    }
    requestAnimationFrame(() => {
      layer.classList.remove("is-open-static");
      layer.classList.add("is-closing");
    });
    setTimeout(done, 1250);
  };
}

export function openReadingScreen() {
  if (!timer.startedAt && !timer.elapsed) return;
  if (animateReadingOpen) {
    const quick = animateReadingOpen === "quick";
    animateReadingOpen = "";
    return playBookOpening(books.find((item) => item.id === timer.bookId), openReadingScreen, quick);
  }
  // Reading mode opens by the app theme: light theme = day, dark = night. The switch holds only while it is open.
  const dim = isDarkMode();
  $("#reading-screen-dim").hidden = false;
  readingScreen.classList.toggle("is-dim", dim);
  $("#reading-screen-dim").setAttribute("aria-pressed", String(dim));
  $("#reading-screen-dim").innerHTML = dim ? SUN_ICON : MOON_ICON;
  $("#reading-screen-dim").title = dim ? "Denný režim" : "Nočný režim";
  readingScreen.hidden = false;
  readingScreen.dataset.bookId = timer.bookId;
  readingScreen.scrollTop = 0;
  document.body.classList.add("reading-open");
  syncReadingGoalChips();
  syncSystemBars();
  void requestScreenWakeLock();
  updateTimerDisplay();
}

function shrinkReadingScreen(book, finish) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const visible = (element) => {
    const box = element && element.getBoundingClientRect();
    return box && box.width > 0 && box.bottom > 0 && box.top < vh ? box : null;
  };
  const id = CSS.escape(book.id);
  const rect = visible(document.querySelector(`.now-hero [data-read-now="${id}"]`)) || visible(document.querySelector(".now-hero")) ||
    { left: vw * .3, right: vw * .7, top: vh * .35, bottom: vh * .65 };
  readingClosing = true;
  readingScreen.style.zIndex = "70";
  const shrink = zoomReadingScreen(rect, 360, false);
  const end = () => {
    readingScreen.style.zIndex = "";
    finish();
    shrink.oncancel = null;
    shrink.cancel();
    readingClosing = false;
  };
  shrink.onfinish = end;
  shrink.oncancel = end;
}

// Reading finished: the book closes and slides in among the other books on the shelf.
function shelveBook(layer, node, book, done) {
  const neighbors = books.filter((item) => item.id !== book.id && item.title).slice(0, 8);
  const spine = (item) => {
    const look = spineCoverStyle(item);
    const width = Math.round(Math.min(46, Math.max(22, 14 + (Number(item.totalPages) || 280) / 22)));
    return `<span class="anim-spine" style="--spine-w:${width}px;--spine-h:${128 + (look.hash % 30)}px;${look.css}">${spineLabel(item, width)}</span>`;
  };
  const scale = 150 / (node.offsetHeight || 294);
  const depth = (parseFloat(node.style.getPropertyValue("--d")) || 40) * scale;
  const half = Math.ceil(neighbors.length / 2);
  const shelf = document.createElement("div");
  shelf.className = "anim-shelf";
  shelf.innerHTML = `${neighbors.slice(0, half).map(spine).join("")}<span class="anim-slot" style="width:${depth + 4}px"></span>${neighbors.slice(half).map(spine).join("")}`;
  layer.append(shelf);
  requestAnimationFrame(() => {
    layer.classList.remove("is-open-static");
    layer.classList.add("is-closing-shelf");
  });
  // When the book is closed and the shelf in place, the book turns its spine to you and slides into the gap.
  setTimeout(() => {
    const slotEl = shelf.querySelector(".anim-slot");
    const place = (fixX = 0, fixY = 0) => {
      const slot = slotEl.getBoundingClientRect();
      layer.style.setProperty("--sx", `${slot.left + slot.width / 2 - window.innerWidth / 2 + fixX}px`);
      layer.style.setProperty("--sy", `${slot.bottom - 75 - window.innerHeight / 2 + fixY}px`);
      layer.style.setProperty("--sy-front", `${slot.bottom + 14 - 75 * 1.3 - window.innerHeight / 2 + fixY}px`);
      layer.style.setProperty("--ss", String(scale));
      layer.style.setProperty("--ss-front", String(scale * 1.3));
      const below = slot.top + slot.height / 2 - window.innerHeight / 2;
      layer.style.setProperty("--sxr", `${Math.max(0, Math.atan(below / 1300) * 180 / Math.PI + 4).toFixed(1)}deg`);
      return slot;
    };
    // Measures where the spine would end up (without animation), then puts the book back where it was.
    const probe = () => {
      layer.classList.add("is-placing", "is-shelving", "is-pushed");
      const rect = node.querySelector(".b3-spine").getBoundingClientRect();
      layer.classList.remove("is-shelving", "is-pushed");
      void node.offsetWidth;
      layer.classList.remove("is-placing");
      void node.offsetWidth;
      return rect;
    };
    // The gap is exactly as wide as the spine and the spine sits on the shelf exactly in it (perspective and tilt change the result, hence the measuring).
    place();
    slotEl.style.width = `${Math.round(probe().width) + 1}px`;
    const slot = place();
    const spineRect = probe();
    place(slot.left + slot.width / 2 - (spineRect.left + spineRect.width / 2), slot.bottom - spineRect.bottom);
    layer.classList.add("is-shelving");
  }, 820);
  setTimeout(() => layer.classList.add("is-pushed"), 1700);
  setTimeout(() => layer.classList.add("is-shelf-out"), 2500);
  setTimeout(done, 3000);
}

export function closeReadingScreen() {
  if (readingClosing) return;
  const finish = () => {
    readingScreen.hidden = true;
    document.body.classList.remove("reading-open");
    releaseScreenWakeLock();
    syncSystemBars();
  };
  const book = !readingScreen.hidden && books.find((item) => item.id === readingScreen.dataset.bookId);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!book || reduced || !readingScreen.animate || document.hidden) return finish();
  // Timer running: the book stays open, the mode only shrinks back. Paused: the book closes and returns to the cover.
  // No time on the timer (the reading was saved or reset): the book closes and slides into the shelf.
  if (timer.startedAt) return shrinkReadingScreen(book, finish);
  playBookClosing(book, finish, !timer.elapsed);
}

// A fixed palette of tones for the cover colour. A cover is matched to the nearest tone, so the card and reading mode
// always get a tuned, muted colour (nothing loud or olive) that goes with both light and dark elements.
export const COVER_PALETTE = [
  { id: "ink", hue: 214, saturation: 0.42 },
  { id: "teal", hue: 184, saturation: 0.36 },
  { id: "forest", hue: 140, saturation: 0.3 },
  { id: "amber", hue: 32, saturation: 0.45 },
  { id: "rust", hue: 14, saturation: 0.45 },
  { id: "wine", hue: 345, saturation: 0.4 },
  { id: "plum", hue: 278, saturation: 0.3 },
  { id: "graphite", hue: 220, saturation: 0.06 }
];

export function coverTone(color) {
  if (color.s < 0.12) return COVER_PALETTE[COVER_PALETTE.length - 1];
  // Yellow and olive (45 to 100°) belong to amber; otherwise the nearest hue on the wheel decides.
  const hue = color.h >= 45 && color.h <= 100 ? 32 : color.h;
  const distance = (tone) => Math.min(Math.abs(tone.hue - hue), 360 - Math.abs(tone.hue - hue));
  return COVER_PALETTE.slice(0, -1).reduce((best, tone) => distance(tone) < distance(best) ? tone : best);
}

// Reading mode in the colour of the book: by day a lightly tinted background and accent, at night a dark background in the cover hue.
export function applyReadingScreenColor(book) {
  const cover = book && book.cover ? String(book.cover) : "";
  const color = cover ? coverColors[coverColorKey(cover)] : null;
  if (cover && !color) loadCoverColor(cover);
  const key = `${cover.length}:${cover.slice(-64)}|${color ? `${color.h},${color.s}` : ""}`;
  if (readingScreen.dataset.colorKey === key) return;
  readingScreen.dataset.colorKey = key;
  const names = ["--cover-url", "--bk-deep", "--bk-mid", "--bk-bg", "--bk-glow", "--bk-accent", "--bk-track", "--bk-line", "--bk-dim-bg", "--bk-dim-card", "--bk-dim-line", "--bk-dim-track", "--bk-dim-accent", "--bk-dim-on-accent"];
  names.forEach((name) => readingScreen.style.removeProperty(name));
  readingScreen.classList.toggle("has-book-cover", Boolean(cover));
  readingScreen.classList.toggle("has-book-color", Boolean(color));
  if (cover) readingScreen.style.setProperty("--cover-url", `url("${cover.replace(/["'\\\r\n()]/g, (char) => encodeURIComponent(char))}")`);
  if (!color) return;
  const { hue, saturation } = coverTone(color);
  const tone = (sat, light) => hslToHex(hue, Math.min(1, saturation * sat), light);
  [["--bk-deep", tone(0.85, 0.17)], ["--bk-mid", tone(1, 0.29)], ["--bk-bg", tone(0.45, 0.955)], ["--bk-glow", tone(0.8, 0.88)], ["--bk-accent", tone(1, 0.32)], ["--bk-track", tone(0.4, 0.86)], ["--bk-line", tone(0.35, 0.86)],
    ["--bk-dim-bg", tone(0.35, 0.09)], ["--bk-dim-card", tone(0.3, 0.14)], ["--bk-dim-line", tone(0.3, 0.22)], ["--bk-dim-track", tone(0.3, 0.24)],
    ["--bk-dim-accent", tone(0.8, 0.7)], ["--bk-dim-on-accent", tone(0.5, 0.12)]].forEach(([name, value]) => readingScreen.style.setProperty(name, value));
}

// An imported variable is read-only: other files change these through the functions below.
export function setAnimateReadingOpen(value) {
  animateReadingOpen = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupReadingScreen() {
  // Dialogs opened over reading mode (edit time, end page, confirmations) take its look: the colour of the book
  // and day or night. They live in the top layer, outside the reading screen, so its colours are copied onto them.
  const themedNames = ["--rs-accent", "--rs-on-accent", "--rs-track", "--rs-card", "--rs-line", "--rs-muted", "--rs-soft", "--rs-ink", "--rs-bg"];
  const themeDialog = (dialog) => {
    const themed = dialog.open && !readingScreen.hidden;
    const look = getComputedStyle(readingScreen);
    dialog.classList.toggle("rs-themed", themed);
    for (const name of themedNames) {
      if (themed) dialog.style.setProperty(name, look.getPropertyValue(name));
      else dialog.style.removeProperty(name);
    }
  };
  for (const dialog of [timerEditDialog, timerChangeDialog, confirmDialog, $("#end-page-dialog")]) {
    new MutationObserver(() => themeDialog(dialog)).observe(dialog, { attributes: true, attributeFilter: ["open"] });
  }

  // Nothing is seen under the open reading screen, so nothing pulses there (see also core/rest.js).
  new MutationObserver(() => {
    $("#app-shell").classList.toggle("is-covered", !readingScreen.hidden);
  }).observe(readingScreen, { attributes: true, attributeFilter: ["hidden"] });

  document.addEventListener("click", (event) => {
    lastPressed = { element: event.target.closest("button, a, [role=button]"), time: Date.now() };
  }, true);

  $("#timer-open-screen").addEventListener("click", () => {
    animateReadingOpen = timer.startedAt ? "quick" : "full";
    captureReadingOpenSource();
    openReadingScreen();
  });

  $("#reading-screen-close").addEventListener("click", closeReadingScreen);

  $("#reading-screen-toggle").addEventListener("click", () => $("#timer-start").click());

  $("#reading-screen-edit").addEventListener("click", () => $("#timer-edit").click());

  $("#reading-screen-reset").addEventListener("click", () => $("#timer-reset").click());

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !readingScreen.hidden && !document.querySelector("dialog[open]")) closeReadingScreen();
  });

  $("#reading-screen-dim").addEventListener("click", () => {
    const dim = !readingScreen.classList.contains("is-dim");
    readingScreen.classList.toggle("is-dim", dim);
    $("#reading-screen-dim").setAttribute("aria-pressed", String(dim));
    $("#reading-screen-dim").innerHTML = dim ? SUN_ICON : MOON_ICON;
    $("#reading-screen-dim").title = dim ? "Denný režim" : "Nočný režim";
    syncSystemBars();
  });

  // Timer running: a tap anywhere on the card returns to reading mode, not only the button.
  document.addEventListener("click", (event) => {
    const hero = event.target.closest(".now-hero");
    if (!hero || !hero.querySelector(".now-live") || event.target.closest("button, a, input, select, textarea, label")) return;
    const open = hero.querySelector("[data-read-now]");
    if (open) open.click();
  });
}
