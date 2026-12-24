// 3D shelf with spines, its look (wood, wall, lights, figures, order) and the look sheet.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { writeAccountSetting } from "../core/account-settings.js";
import { render, syncSystemBars } from "../core/actions.js";
import { bookCompletedTime, bookLastReadTime } from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { shelfKey } from "../core/state.js";
import { readAccountSetting, shelfSpineView } from "../core/synced-settings.js";
import { showToast } from "../core/toast.js";
import { FIGURE_ALIASES, FIGURE_GROUPS, FIGURE_SIZES, SHELF_FIGURES } from "./shelf-figures.js";
import { spineCoverStyle, spineHash, spineLabel } from "./spine-style.js";

// A dragged book lands at a place counted among the other books (0 is the start of the shelf).
export function placeShelfBook(id, position) {
  if (!shelfRenderedIds.includes(id)) return;
  const order = shelfRenderedIds.filter((item) => item !== id);
  order.splice(Math.max(0, Math.min(order.length, position)), 0, id);
  shelfMoveBook = "";
  if (order.join("\n") === shelfRenderedIds.join("\n")) return markShelfMoveBook();
  saveShelfStyle({ order: "manual", manual: { ...shelfStyle().manual, [shelfKey]: order.slice(0, 2000) } });
}

// Everyone sets the look of the 3D shelf for themselves (wood, lights, figures and their places); it is stored in the device.
const SHELF_WOODS = [["oak", "Dub", "#c09468"], ["walnut", "Orech", "#7c5236"], ["pine", "Borovica", "#dcb876"], ["cherry", "Čerešňa", "#a4553a"], ["white", "Biela", "#f1ebde"], ["grey", "Sivé drevo", "#98938a"], ["black", "Čierna", "#3c3c40"], ["sage", "Šalviová", "#8ea58a"], ["navy", "Námornícka", "#3f5374"], ["rose", "Púdrová", "#d6a39c"],
  ["birch", "Breza", "#e3cfa8"], ["mahogany", "Mahagón", "#6e2f25"], ["teal", "Petrolejová", "#2f6f73"], ["mustard", "Horčicová", "#c99a3a"]];

const SHELF_WALLS = [["plain", "Hladká"], ["boards", "Dosky"], ["bricks", "Tehly"], ["dots", "Bodky"], ["stripes", "Pásiky"], ["diamonds", "Mriežka"],
  ["herringbone", "Rybia kosť"], ["stars", "Hviezdičky"]];

// How the boards are made; the colour comes from the wood.
const SHELF_GRAINS = [["classic", "Klasická"], ["flat", "Moderná"], ["rustic", "Rustikálna"], ["brass", "Mosadzná lišta"]];

// Styles that were removed because they looked like another one; a shelf saved with one of them gets the nearest.
const SHELF_GRAIN_ALIASES = { grain: "rustic", plywood: "classic" };

// How the lights hang: a garland from bulb to bulb, icicles of different lengths, a curtain of equal strands.
const SHELF_LIGHT_SHAPES = [["garland", "Girlanda"], ["icicle", "Cencúle"], ["curtain", "Záves"]];

// The shape of a bulb. Round bulbs are drawn as before; the others are cut out of the colours by a picture.
const SHELF_LIGHT_BULBS = [["round", "Guľky"], ["star", "Hviezdy"], ["heart", "Srdiečka"], ["snow", "Vločky"]];

const SHELF_LIGHTS = [["off", "Bez svetielok"], ["warm", "Teplé"], ["xmas", "Vianočné"], ["ice", "Ľadové"], ["candy", "Farebné"], ["sunset", "Západ slnka"], ["forest", "Lesné"], ["violet", "Fialové"]];

// Bulb colours for the preview in the panel (same as in the shelf CSS).
const SHELF_LIGHT_COLORS = { off: ["#6b6259", "#6b6259", "#6b6259", "#6b6259"], warm: ["#ffc86e", "#ffc86e", "#ffc86e", "#ffc86e"], xmas: ["#ff5a4f", "#4fd46b", "#ffd24a", "#58a6ff"], ice: ["#cfe9ff", "#9fd0ff", "#e8f4ff", "#9fd0ff"],
  candy: ["#ff8fc7", "#b79bff", "#6fe0d0", "#ffd98a"], sunset: ["#ff9a5a", "#ff6f91", "#ffc75f", "#ff8066"], forest: ["#9be564", "#ffd166", "#6fcf97", "#e9f5a1"], violet: ["#c9a7ff", "#9d7bff", "#f0c6ff", "#7fb0ff"] };

const SHELF_ORDERS = [["activity", "Posledná aktivita"], ["read", "Naposledy čítané"], ["added", "Najnovšie pridané"], ["completed", "Naposledy dočítané"], ["release", "Dátum vydania"], ["title", "Názov"], ["author", "Autor"], ["color", "Farba"], ["thickness", "Hrúbka"], ["height", "Výška"], ["rating", "Hodnotenie"], ["series", "Séria"], ["manual", "Vlastné"]];

// Every shelf has its own order. What a shelf starts with and which orders make no sense on it goes by the kind of
// the shelf: books nobody has read yet have no last reading, only an upcoming book has a release date to wait for.
const SHELF_ORDER_RULES = {
  "status:Čítam": { first: "read", skip: ["completed", "release", "activity"] },
  "status:Chcem čítať": { first: "added", skip: ["read", "completed", "release", "activity", "rating"] },
  "status:Prečítané": { first: "completed", skip: ["read", "release", "activity"] },
  "status:Čaká na vydanie": { first: "release", skip: ["read", "completed", "activity", "rating"] },
  "status:Pozastavené": { first: "read", skip: ["completed", "release", "activity"] },
  "status:Nedočítané": { first: "read", skip: ["completed", "release", "activity"] }
};

const shelfOrderRule = () => SHELF_ORDER_RULES[shelfKey] || { first: "activity", skip: ["release"] };

// Orders offered on the open shelf, its own default first. On the wish list the reader's own order is a priority.
export function shelfOrders() {
  const { first, skip } = shelfOrderRule();
  return SHELF_ORDERS.filter(([id]) => !skip.includes(id))
    .sort(([left], [right]) => Number(right === first) - Number(left === first))
    .map(([id, name]) => [id, id === "manual" && shelfKey === "status:Chcem čítať" ? "Moja priorita" : name]);
}

export const shelfOrder = () => shelfStyle().order;

export function setShelfOrder(order) {
  shelfMoveBook = "";
  saveShelfStyle({ order });
}

export let shelfSheetTab = "decor";

export let shelfFigure = "";

export let shelfMoveBook = "";

let shelfRenderedIds = [];

let shelfStyleBackup = null;

// Height of a spine in px: every book has its own (from its title), or all the same with "Rovnaká výška kníh".
function spineHeight(book, style) {
  return style.even ? 176 : 154 + (spineHash(`${book.id}${book.title}`) % 38);
}

// Order of books on the shelf, for the covers and the 3D shelf alike: by the chosen key, or manual.
export function sortShelfBooks(list, style = shelfStyle()) {
  const text = (key) => (left, right) => String(left[key] || "").localeCompare(String(right[key] || ""), "sk");
  if (style.order === "manual") {
    const rank = new Map((Array.isArray(style.manual[shelfKey]) ? style.manual[shelfKey] : []).map((id, index) => [id, index]));
    const place = (book) => rank.has(book.id) ? rank.get(book.id) : 1e6;
    return [...list].sort((left, right) => place(left) - place(right));
  }
  const sorters = {
    read: (left, right) => bookLastReadTime(right) - bookLastReadTime(left) || text("title")(left, right),
    added: (left, right) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0) || text("title")(left, right),
    completed: (left, right) => bookCompletedTime(right) - bookCompletedTime(left) || text("title")(left, right),
    // The nearest release first; a book without a date goes last.
    release: (left, right) => (Date.parse(left.releaseDate) || 8e15) - (Date.parse(right.releaseDate) || 8e15) || text("title")(left, right),
    title: text("title"),
    author: (left, right) => text("author")(left, right) || text("title")(left, right),
    color: (left, right) => spineCoverStyle(left).hue - spineCoverStyle(right).hue || text("title")(left, right),
    thickness: (left, right) => (Number(right.totalPages) || 0) - (Number(left.totalPages) || 0),
    // The height a book has on the shelf, tallest first; books of the same height go by title.
    height: (left, right) => spineHeight(right, style) - spineHeight(left, style) || text("title")(left, right),
    rating: (left, right) => (Number(right.rating) || 0) - (Number(left.rating) || 0),
    series: (left, right) => (left.series ? 0 : 1) - (right.series ? 0 : 1) || text("series")(left, right) ||
      (Number(left.seriesNumber) || 1e6) - (Number(right.seriesNumber) || 1e6) || text("title")(left, right)
  };
  return sorters[style.order] ? [...list].sort(sorters[style.order]) : list;
}

// Manual order: the book moves to the place of the book tapped second (neighbouring books swap this way).
export function moveShelfBook(id, target) {
  const order = [...shelfRenderedIds];
  const from = order.indexOf(id);
  const to = order.indexOf(target);
  shelfMoveBook = "";
  if (from < 0 || to < 0) return;
  order.splice(from, 1);
  order.splice(to, 0, id);
  saveShelfStyle({ order: "manual", manual: { ...shelfStyle().manual, [shelfKey]: order.slice(0, 2000) } });
}

function shelfStyle() {
  let saved = {};
  try {
    saved = JSON.parse(readAccountSetting("tycitaj-shelf-style") || "{}") || {};
  } catch {
    saved = {};
  }
  const record = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const manual = record(saved.manual);
  // One order used to hold for all shelves. Of it only the reader's own order stays, on the shelves where it was made.
  const orders = saved.orders ? record(saved.orders) :
    saved.order === "manual" ? Object.fromEntries(Object.keys(manual).map((key) => [key, "manual"])) : {};
  const { first, skip } = shelfOrderRule();
  const order = SHELF_ORDERS.some(([id]) => id === orders[shelfKey]) && !skip.includes(orders[shelfKey]) ? orders[shelfKey] : first;
  return {
    wood: SHELF_WOODS.some(([id]) => id === saved.wood) ? saved.wood : "oak",
    lights: SHELF_LIGHTS.some(([id]) => id === saved.lights) ? saved.lights : saved.lights === true ? "warm" : "off",
    lightShape: SHELF_LIGHT_SHAPES.some(([id]) => id === saved.lightShape) ? saved.lightShape : "garland",
    lightBulb: SHELF_LIGHT_BULBS.some(([id]) => id === saved.lightBulb) ? saved.lightBulb : "round",
    wall: SHELF_WALLS.some(([id]) => id === saved.wall) ? saved.wall : "plain",
    grain: SHELF_GRAINS.some(([id]) => id === saved.grain) ? saved.grain : SHELF_GRAIN_ALIASES[saved.grain] || "classic",
    faceout: saved.faceout === true,
    even: saved.even === true,
    decor: record(saved.decor),
    orders,
    order,
    manual
  };
}

// The look came from another device: the switch, the room and an open look sheet follow it (the shelf itself is drawn by render).
export function refreshShelfLook() {
  syncShelfViewToggle();
  updateShelfRoom();
  if (document.body.classList.contains("shelf-editing")) renderShelfSheet();
}

function saveShelfStyle(change) {
  // "order" is the order of the open shelf; it is stored among the orders of all shelves.
  const { order, ...look } = { ...shelfStyle(), ...change };
  if (change.order) look.orders = { ...look.orders, [shelfKey]: order };
  writeAccountSetting("tycitaj-shelf-style", JSON.stringify(look));
  renderShelfSheet();
  updateShelfRoom();
  render();
}

// Figures belong to one shelf; each is anchored behind a book (or at the start), so it stays with it when books are added.
export function shelfDecorList(style = shelfStyle()) {
  const list = style.decor[shelfKey];
  return Array.isArray(list) ? list.filter((item) => item && typeof item.after === "string")
    .map((item) => ({ ...item, type: FIGURE_ALIASES[item.type] || item.type }))
    .filter((item) => SHELF_FIGURES.some(([id]) => id === item.type)) : [];
}

export function setShelfDecor(list) {
  saveShelfStyle({ decor: { ...shelfStyle().decor, [shelfKey]: list.slice(0, 40) } });
}

// The figures in the order of the look sheet: by group, what is in no group goes to the last one.
function figureGroups() {
  const grouped = new Set(FIGURE_GROUPS.flatMap(([, ids]) => ids));
  return FIGURE_GROUPS.map(([title, ids], index) => [title, [
    ...ids.map((id) => SHELF_FIGURES.find(([figure]) => figure === id)).filter(Boolean),
    ...(index === FIGURE_GROUPS.length - 1 ? SHELF_FIGURES.filter(([figure]) => !grouped.has(figure)) : [])
  ]]);
}

// What the styles need to know about a figure: its size on the shelf and, when it gives light, the colour of the glow.
function figureLook(kind, id) {
  const size = Object.keys(FIGURE_SIZES).find((key) => FIGURE_SIZES[key].includes(id)) || "m";
  return ` data-size="${size}"${String(kind || "").startsWith("glow:") ? ` data-glow style="--glow:${kind.slice(5)}"` : ""}`;
}

export function renderShelfSheet() {
  const style = shelfStyle();
  const tabs = [["decor", "Figúrky"], ["order", "Poradie"], ["wood", "Drevo"], ["lights", "Svetielka"], ["books", "Knihy"]];
  $("#shelf-sheet-tabs").innerHTML = tabs.map(([id, name]) =>
    `<button type="button" role="tab" data-sheet-tab="${id}" aria-selected="${id === shelfSheetTab}">${escapeHtml(name)}</button>`).join("");
  const chip = (attribute, id, name, pressed) => `<button class="bulk-chip" type="button" ${attribute}="${id}" aria-pressed="${pressed}">${escapeHtml(name)}</button>`;
  // A tile with a preview: the choice is seen, not just named.
  const tile = (attribute, id, name, pressed, swatch) => `<button class="look-tile" type="button" ${attribute}="${id}" aria-pressed="${pressed}">${swatch}<span>${escapeHtml(name)}</span></button>`;
  const hint = (text) => `<p class="shelf-sheet-hint">${escapeHtml(text)}</p>`;
  const toggle = (key, title, note, picture) => `<button class="look-switch" type="button" role="switch" data-shelf-toggle="${key}" aria-checked="${style[key]}"><span class="look-switch-picture look-picture-${picture}" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="look-switch-copy"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(note)}</small></span><span class="look-switch-knob" aria-hidden="true"></span></button>`;
  let html = "";
  if (shelfSheetTab === "decor") {
    html = `${hint(shelfFigure ? "Ťukni na knihu a figúrka sa postaví hneď za ňu. Môžeš ich postaviť viac." : "Podrž figúrku a potiahni ju na poličku tam, kde má stáť. Na poličke ju potiahnutím presunieš a ťuknutím odstrániš.")}${figureGroups().map(([title, figures]) => `<h3 class="look-title">${escapeHtml(title)}</h3><div class="decor-grid">${figures.map(([id, picture, name, kind]) =>
          `<button type="button" data-figure="${id}" aria-pressed="${id === shelfFigure}" aria-label="${escapeHtml(name)}" title="${escapeHtml(name)}"${figureLook(kind, id)}>${picture}</button>`).join("")}</div>`).join("")}${shelfDecorList(style).length ? `<p class="shelf-sheet-hint" style="margin-top:12px"><button class="bulk-chip" type="button" data-decor-clear>Odstrániť všetky z tejto poličky</button></p>` : ""}`;
  } else if (shelfSheetTab === "wood") {
    html = `<h3 class="look-title">Farba</h3><div class="look-tiles">${SHELF_WOODS.map(([id, name, color]) => tile("data-shelf-wood", id, name, id === style.wood, `<i class="look-swatch is-wood" style="--c:${color}"></i>`)).join("")}</div>
          <h3 class="look-title">Štýl</h3><div class="look-tiles">${SHELF_GRAINS.map(([id, name]) => tile("data-shelf-grain", id, name, id === style.grain, `<i class="look-swatch is-grain" data-grain="${id}" style="--c:${SHELF_WOODS.find(([wood]) => wood === style.wood)[2]}"></i>`)).join("")}</div>
          <h3 class="look-title">Zadná stena</h3><div class="look-tiles">${SHELF_WALLS.map(([id, name]) => tile("data-shelf-wall", id, name, id === style.wall, `<i class="look-swatch is-wall" data-wall="${id}"></i>`)).join("")}</div>`;
  } else if (shelfSheetTab === "order") {
    html = `${hint(shelfMoveBook ? "Teraz ťukni na knihu, na ktorej miesto ju chceš dať." : "Podrž knihu na poličke a potiahni ju na nové miesto. Alebo zoraď knihy podľa niečoho.")}<div class="sheet-options">${shelfOrders().map(([id, name]) => chip("data-shelf-order", id, name, id === style.order)).join("")}</div>`;
  } else if (shelfSheetTab === "lights") {
    html = `<div class="segmented look-light-shape" role="radiogroup" aria-label="Ako svetielka visia">${SHELF_LIGHT_SHAPES.map(([id, name]) =>
          `<button type="button" role="radio" data-shelf-light-shape="${id}" aria-checked="${id === style.lightShape}">${escapeHtml(name)}</button>`).join("")}</div>
          <div class="segmented look-light-shape" role="radiogroup" aria-label="Tvar svetielok">${SHELF_LIGHT_BULBS.map(([id, name]) =>
          `<button type="button" role="radio" data-shelf-light-bulb="${id}" aria-checked="${id === style.lightBulb}">${escapeHtml(name)}</button>`).join("")}</div>
          <div class="look-tiles">${SHELF_LIGHTS.map(([id, name]) => tile("data-shelf-lights", id, name, id === style.lights,
          `<i class="look-swatch is-lights${id === "off" ? " is-off" : ""}" style="${SHELF_LIGHT_COLORS[id].map((color, index) => `--l${index + 1}:${color}`).join(";")}"></i>`)).join("")}</div>`;
  } else {
    html = `<div class="look-switches">${toggle("faceout", "Obľúbené obálkou dopredu", "Knihy s 5 hviezdičkami ukážu celú obálku.", "faceout")}${toggle("even", "Rovnaká výška kníh", "Všetky chrbty budú rovnako vysoké.", "even")}</div>`;
  }
  $("#shelf-sheet-body").innerHTML = html;
  $("#shelf-sheet-undo").disabled = readAccountSetting("tycitaj-shelf-style") === shelfStyleBackup;
}

// Edit mode is only marked on the shelf with a class; the whole shelf is not redrawn for it (that made the panel slide stutter).
function setShelfEditing(editing) {
  document.querySelectorAll(".spine-shelf").forEach((shelf) => shelf.classList.toggle("is-editing", editing));
  if (!editing) markShelfMoveBook();
}

export function markShelfMoveBook() {
  document.querySelectorAll(".spine-shelf .spine.is-moving").forEach((spine) => spine.classList.remove("is-moving"));
  if (!shelfMoveBook) return;
  const spine = document.querySelector(`.spine-shelf [data-book3d="${CSS.escape(shelfMoveBook)}"]`);
  if (spine) spine.classList.add("is-moving");
}

function openShelfSheet() {
  const sheet = $("#shelf-sheet");
  shelfStyleBackup = readAccountSetting("tycitaj-shelf-style");
  renderShelfSheet();
  sheet.hidden = false;
  document.body.classList.add("shelf-editing");
  setShelfEditing(true);
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
}

function closeShelfSheet() {
  const sheet = $("#shelf-sheet");
  if (sheet.hidden || !document.body.classList.contains("shelf-editing")) return;
  shelfFigure = "";
  shelfMoveBook = "";
  sheet.classList.remove("is-open");
  document.body.classList.remove("shelf-editing");
  setShelfEditing(false);
  setTimeout(() => { if (!document.body.classList.contains("shelf-editing")) sheet.hidden = true; }, 330);
}

// Puts the shelf look back to what it was when the panel opened.
function revertShelfStyle() {
  writeAccountSetting("tycitaj-shelf-style", shelfStyleBackup);
  shelfFigure = "";
  shelfMoveBook = "";
  renderShelfSheet();
  updateShelfRoom();
  render();
  showToast("Zmeny sú vrátené.");
}

function updateShelfRoom() {
  const room = shelfSpineView() && $("#shelf-view").classList.contains("active");
  document.body.classList.toggle("shelf-room", room);
  document.body.dataset.shelfWood = shelfStyle().wood;
  if (!room) closeShelfSheet();
  syncSystemBars();
}

// The books come sorted already (sortShelfBooks).
export function renderSpineShelf(list) {
  const style = shelfStyle();
  const editing = document.body.classList.contains("shelf-editing");
  const moving = editing && shelfSheetTab === "order";
  shelfRenderedIds = list.map((book) => book.id);
  const decorList = shelfDecorList(style).map((item, index) => ({ item, index }));
  const spot = (after) => decorList.filter(({ item }) => item.after === after).map(({ item, index }) => {
    const [figureId, picture, name, kind] = SHELF_FIGURES.find(([id]) => id === item.type);
    return `<button class="shelf-decor${kind === "sit" ? " is-sitting" : ""}" type="button" data-decor="${index}" aria-label="${escapeHtml(name)}"${figureLook(kind, figureId)}${editing ? "" : ' tabindex="-1"'}>${picture}</button>`;
  }).join("");
  return `<div class="spine-shelf${editing ? " is-editing" : ""}" role="list" data-wood="${style.wood}" data-grain="${style.grain}" data-wall="${style.wall}"${style.lights !== "off" ? ` data-lights="${style.lights}" data-light-shape="${style.lightShape}" data-light-bulb="${style.lightBulb}"` : ""}>${spot("")}${list.map((book) => {
        const look = spineCoverStyle(book);
        const pages = Number(book.totalPages) || 280;
        const spineWidth = Math.round(Math.min(54, Math.max(26, 16 + pages / 20)));
        const height = spineHeight(book, style);
        // A favourite book (5 stars) stands cover forward.
        const faceout = Boolean(style.faceout && book.cover && Number(book.rating) >= 5);
        const width = faceout ? Math.round(height * 0.66) : spineWidth;
        const state = (book.status === "Čítam" ? " is-reading" : "") + (faceout ? " is-faceout" : "") + (moving && book.id === shelfMoveBook ? " is-moving" : "");
        return `<button class="spine${state}" type="button" role="listitem" style="--spine-w:${width}px;--spine-h:${height}px;${faceout ? `--bd:${spineWidth}px;` : ""}${look.css}" data-book3d="${escapeHtml(book.id)}" title="${escapeHtml(book.title)}${book.author ? ` – ${escapeHtml(book.author)}` : ""}" aria-label="${escapeHtml(book.title)}, otvoriť 3D knihu"><span class="sp-front">${spineLabel(book, width)}</span><span class="sp-top" aria-hidden="true"></span><span class="sp-side" aria-hidden="true"></span><span class="sp-back" aria-hidden="true"></span></button>${spot(book.id)}`;
      }).join("")}</div>`;
}

// The switch shows the view it will switch to.
export function syncShelfViewToggle() {
  const spines = shelfSpineView();
  $("#shelf-view-toggle").setAttribute("aria-pressed", String(spines));
  $("#shelf-view-label").textContent = spines ? "Obálky" : "3D polička";
  // On the 3D shelf the search is out of sight until it is asked for in the menu.
  for (const id of ["#shelf-style-button", "#shelf-find", "#shelf-find-scan"]) $(id).hidden = !spines;
  updateShelfRoom();
}

// An imported variable is read-only: other files change these through the functions below.
export function setShelfMoveBook(value) {
  shelfMoveBook = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupShelf3d() {
  syncShelfViewToggle();

  $("#shelf-style-button").addEventListener("click", () => {
    if (document.body.classList.contains("shelf-editing")) closeShelfSheet();
    else openShelfSheet();
  });

  $("#shelf-sheet-done").addEventListener("click", closeShelfSheet);

  $("#shelf-sheet-undo").addEventListener("click", revertShelfStyle);

  $("#shelf-sheet").addEventListener("click", (event) => {
    // Only elements inside the panel: <body> also has data-shelf-wood (room colour) and closest() would find it.
    const pick = (selector) => {
      const element = event.target.closest(selector);
      return element && $("#shelf-sheet").contains(element) ? element : null;
    };
    if (pick("[data-sheet-tab]")) {
      shelfSheetTab = pick("[data-sheet-tab]").dataset.sheetTab;
      shelfFigure = "";
      shelfMoveBook = "";
      markShelfMoveBook();
      renderShelfSheet();
      $("#shelf-sheet-body").scrollTop = 0;
    } else if (pick("[data-figure]")) {
      shelfFigure = shelfFigure === pick("[data-figure]").dataset.figure ? "" : pick("[data-figure]").dataset.figure;
      const scroll = $("#shelf-sheet-body").scrollTop;
      renderShelfSheet();
      $("#shelf-sheet-body").scrollTop = scroll;
    } else if (pick("[data-decor-clear]")) {
      setShelfDecor([]);
    } else if (pick("[data-shelf-wood]")) {
      saveShelfStyle({ wood: pick("[data-shelf-wood]").dataset.shelfWood });
    } else if (pick("[data-shelf-grain]")) {
      saveShelfStyle({ grain: pick("[data-shelf-grain]").dataset.shelfGrain });
    } else if (pick("[data-shelf-wall]")) {
      saveShelfStyle({ wall: pick("[data-shelf-wall]").dataset.shelfWall });
    } else if (pick("[data-shelf-order]")) {
      setShelfOrder(pick("[data-shelf-order]").dataset.shelfOrder);
    } else if (pick("[data-shelf-light-shape]")) {
      // Choosing how the lights hang also switches them on, so the choice is seen at once.
      saveShelfStyle({ lightShape: pick("[data-shelf-light-shape]").dataset.shelfLightShape, ...(shelfStyle().lights === "off" ? { lights: "warm" } : {}) });
    } else if (pick("[data-shelf-light-bulb]")) {
      saveShelfStyle({ lightBulb: pick("[data-shelf-light-bulb]").dataset.shelfLightBulb, ...(shelfStyle().lights === "off" ? { lights: "warm" } : {}) });
    } else if (pick("[data-shelf-lights]")) {
      saveShelfStyle({ lights: pick("[data-shelf-lights]").dataset.shelfLights });
    } else if (pick("[data-shelf-toggle]")) {
      const key = pick("[data-shelf-toggle]").dataset.shelfToggle;
      saveShelfStyle({ [key]: !shelfStyle()[key] });
    }
  });

  new MutationObserver(updateShelfRoom).observe($("#shelf-view"), { attributes: true, attributeFilter: ["class"] });

  $("#shelf-view-toggle").addEventListener("click", () => {
    writeAccountSetting("tycitaj-shelf-view", shelfSpineView() ? "covers" : "spines");
    syncShelfViewToggle();
    render();
  });
}
