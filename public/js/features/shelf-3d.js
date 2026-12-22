// 3D shelf with spines, its look (wood, wall, lights, figures, order) and the look sheet.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./shelves.js"; // load order, see docs/ARCHITECTURE.md
import { $, escapeHtml } from "../core/dom.js";
import { shelfKey } from "../core/state.js";
import { showToast } from "../core/toast.js";
import { hexToHsl, hslToHex } from "../core/appearance.js";
import { syncSystemBars } from "../core/android-bridge.js";
import { coverColorKey, coverColors, loadCoverColor } from "./cover-color.js";
import { COVER_PALETTE, coverTone } from "./reading-screen.js";
import { render } from "../app/render.js";

// ---- 3D polička: knihy ako chrbty na drevených policiach ----
export function shelfSpineView() {
  return localStorage.getItem("tycitaj-shelf-view") === "spines";
}

function spineHash(text) {
  let hash = 2166136261;
  for (const char of String(text)) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return hash >>> 0;
}

export function spineCoverStyle(book) {
  const cover = book.cover ? String(book.cover) : "";
  const hash = spineHash(`${book.id}${book.title}`);
  const key = cover ? coverColorKey(cover) : "";
  const color = key ? coverColors[key] : null;
  // Podklad pod obálkou (a farba knihy bez obálky): tón z palety, inak stály tón podľa názvu.
  if (cover && !(color && color.e)) loadCoverColor(cover);
  // Chrbát má farbu ľavého okraja obálky (ako skutočná kniha); jas sa len drží v čitateľnom pásme.
  // Bez zistenej farby: tón z palety, pri knihe bez obálky stály tón podľa názvu.
  let hue = 0;
  let saturation = 0;
  let lightness = 0;
  if (color && color.e) {
    [hue, saturation, lightness] = hexToHsl(color.e);
    saturation = Math.min(saturation, 0.72);
    lightness = Math.max(0.24, Math.min(0.68, lightness));
  } else {
    const tone = color ? coverTone(color) : COVER_PALETTE[hash % (COVER_PALETTE.length - 1)];
    hue = tone.hue;
    saturation = tone.saturation;
    lightness = 0.36 + (hash % 5) * 0.02;
  }
  const lightSpine = lightness > 0.56;
  const base = hslToHex(hue, saturation, lightness);
  const dark = hslToHex(hue, saturation * 0.95, Math.max(0.12, lightness - 0.13));
  const ink = lightSpine ? hslToHex(hue, Math.min(0.5, saturation), 0.14) : "#fffaf2";
  const accent = lightSpine ? hslToHex(hue, Math.min(0.5, saturation), 0.3) : hslToHex(hue, Math.min(0.6, saturation * 0.85), 0.82);
  const url = cover ? `;--spine-cover:url(&quot;${escapeHtml(cover.replace(/["'\\\r\n()]/g, (char) => encodeURIComponent(char)))}&quot;)` : "";
  return { hash, base, dark, hue: saturation < 0.12 ? 380 : hue, css: `--spine-base:${base};--spine-dark:${dark};--spine-accent:${accent};--spine-ink:${ink}${url}` };
}

// Chrbát: ľavý okraj prednej obálky natiahnutý na šírku chrbta (skutočné knihy majú chrbát vo farbe okraja obálky).
export function spineLabel(book, width) {
  return `<span class="spine-strip" style="--strip:${(width / 4).toFixed(2)}" aria-hidden="true"></span><span class="spine-face"><span class="spine-title">${escapeHtml(book.title)}</span><span class="spine-author">${escapeHtml((book.author || "").split(/[,;]/)[0])}</span></span>`;
}

// Vzhľad 3D poličky si každý nastaví sám (drevo, svetielka, figúrky a ich miesta); ukladá sa v zariadení.
const SHELF_WOODS = [["oak", "Dub", "#c09468"], ["walnut", "Orech", "#7c5236"], ["pine", "Borovica", "#dcb876"], ["cherry", "Čerešňa", "#a4553a"], ["white", "Biela", "#f1ebde"], ["grey", "Sivé drevo", "#98938a"], ["black", "Čierna", "#3c3c40"], ["sage", "Šalviová", "#8ea58a"], ["navy", "Námornícka", "#3f5374"], ["rose", "Púdrová", "#d6a39c"]];

const SHELF_WALLS = [["plain", "Hladká"], ["boards", "Dosky"], ["bricks", "Tehly"], ["dots", "Bodky"], ["stripes", "Pásiky"], ["diamonds", "Mriežka"]];

const SHELF_LIGHTS = [["off", "Bez svetielok"], ["warm", "Teplé"], ["xmas", "Vianočné"], ["ice", "Ľadové"], ["candy", "Farebné"], ["sunset", "Západ slnka"], ["forest", "Lesné"], ["violet", "Fialové"]];

// Farby žiaroviek do náhľadu v paneli (rovnaké ako v CSS poličky).
const SHELF_LIGHT_COLORS = { off: ["#6b6259", "#6b6259", "#6b6259", "#6b6259"], warm: ["#ffc86e", "#ffc86e", "#ffc86e", "#ffc86e"], xmas: ["#ff5a4f", "#4fd46b", "#ffd24a", "#58a6ff"], ice: ["#cfe9ff", "#9fd0ff", "#e8f4ff", "#9fd0ff"],
  candy: ["#ff8fc7", "#b79bff", "#6fe0d0", "#ffd98a"], sunset: ["#ff9a5a", "#ff6f91", "#ffc75f", "#ff8066"], forest: ["#9be564", "#ffd166", "#6fcf97", "#e9f5a1"], violet: ["#c9a7ff", "#9d7bff", "#f0c6ff", "#7fb0ff"] };

export const SHELF_ROOM_COLORS = { oak: "#3a2a1c", walnut: "#241710", white: "#e9e2d4", black: "#1d1d1f", pine: "#3d2f1a", cherry: "#2c1510", grey: "#262523", sage: "#1f2b22", navy: "#131a27", rose: "#35201f" };

export const SHELF_LIGHT_ROOMS = ["white"];

const SHELF_FIGURES = [["plant","🪴","Kvet v kvetináči"],["cactus","🌵","Kaktus"],["tulip","🌷","Tulipán"],["candle","🕯️","Sviečka"],["cat","🐈","Mačka"],["blackcat","🐈‍⬛","Čierna mačka"],["owl","🦉","Sova"],["dragon","🐉","Drak"],["fox","🦊","Líška"],["bunny","🐇","Zajačik"],["teddy","🧸","Medvedík"],["hedgehog","🦔","Ježko"],["mushroom","🍄","Hríbik"],["crystal","🔮","Krištáľová guľa"],["wizard","🧙","Čarodejník"],["fairy","🧚","Víla"],["castle","🏰","Zámok"],["globe","🌍","Glóbus"],["hourglass","⏳","Presýpacie hodiny"],["teapot","🫖","Čajník"],["coffee","☕","Šálka kávy"],["books","📚","Kôpka kníh"],["lantern","🏮","Lampáš"],["moon","🌙","Mesiac"],["star","⭐","Hviezda"],["key","🗝️","Starý kľúč"],["trophy","🏆","Pohár"],["tree","🎄","Vianočný stromček"],["gift","🎁","Darček"],["snowman","⛄","Snehuliak"],["pumpkin","🎃","Tekvica"],["rocket","🚀","Raketa"]];

const SHELF_ORDERS = [["activity", "Posledná aktivita"], ["title", "Názov"], ["author", "Autor"], ["color", "Farba"], ["thickness", "Hrúbka"], ["rating", "Hodnotenie"], ["series", "Séria"], ["manual", "Vlastné"]];

export let shelfSheetTab = "decor";

export let shelfFigure = "";

export let shelfMoveBook = "";

let shelfRenderedIds = [];

let shelfStyleBackup = null;

// Poradie kníh na 3D poličke: podľa zvoleného kľúča, alebo vlastné (uložené pre každú poličku zvlášť).
function sortShelfBooks(list, style) {
  const text = (key) => (left, right) => String(left[key] || "").localeCompare(String(right[key] || ""), "sk");
  if (style.order === "manual") {
    const rank = new Map((Array.isArray(style.manual[shelfKey]) ? style.manual[shelfKey] : []).map((id, index) => [id, index]));
    const place = (book) => rank.has(book.id) ? rank.get(book.id) : 1e6;
    return [...list].sort((left, right) => place(left) - place(right));
  }
  const sorters = {
    title: text("title"),
    author: (left, right) => text("author")(left, right) || text("title")(left, right),
    color: (left, right) => spineCoverStyle(left).hue - spineCoverStyle(right).hue || text("title")(left, right),
    thickness: (left, right) => (Number(right.totalPages) || 0) - (Number(left.totalPages) || 0),
    rating: (left, right) => (Number(right.rating) || 0) - (Number(left.rating) || 0),
    series: (left, right) => (left.series ? 0 : 1) - (right.series ? 0 : 1) || text("series")(left, right) ||
      (Number(left.seriesNumber) || 1e6) - (Number(right.seriesNumber) || 1e6) || text("title")(left, right)
  };
  return sorters[style.order] ? [...list].sort(sorters[style.order]) : list;
}

// Vlastné poradie: kniha sa presunie na miesto knihy, na ktorú sa ťuklo ako na druhú (susedné knihy sa tak vymenia).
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
    saved = JSON.parse(localStorage.getItem("tycitaj-shelf-style") || "{}") || {};
  } catch {
    saved = {};
  }
  return {
    wood: SHELF_WOODS.some(([id]) => id === saved.wood) ? saved.wood : "oak",
    lights: SHELF_LIGHTS.some(([id]) => id === saved.lights) ? saved.lights : saved.lights === true ? "warm" : "off",
    wall: SHELF_WALLS.some(([id]) => id === saved.wall) ? saved.wall : "plain",
    faceout: saved.faceout === true,
    even: saved.even === true,
    decor: saved.decor && typeof saved.decor === "object" && !Array.isArray(saved.decor) ? saved.decor : {},
    order: SHELF_ORDERS.some(([id]) => id === saved.order) ? saved.order : "activity",
    manual: saved.manual && typeof saved.manual === "object" && !Array.isArray(saved.manual) ? saved.manual : {}
  };
}

function saveShelfStyle(change) {
  localStorage.setItem("tycitaj-shelf-style", JSON.stringify({ ...shelfStyle(), ...change }));
  renderShelfSheet();
  updateShelfRoom();
  render();
}

// Figúrky patria konkrétnej poličke; každá je ukotvená za knihou (alebo na začiatku), takže ostane pri nej aj po pridaní kníh.
export function shelfDecorList(style = shelfStyle()) {
  const list = style.decor[shelfKey];
  return Array.isArray(list) ? list.filter((item) => item && typeof item.after === "string" && SHELF_FIGURES.some(([id]) => id === item.type)) : [];
}

export function setShelfDecor(list) {
  saveShelfStyle({ decor: { ...shelfStyle().decor, [shelfKey]: list.slice(0, 40) } });
}

export function renderShelfSheet() {
  const style = shelfStyle();
  const tabs = [["decor", "Dekorácie"], ["order", "Poradie"], ["wood", "Drevo"], ["lights", "Svetielka"], ["books", "Knihy"]];
  $("#shelf-sheet-tabs").innerHTML = tabs.map(([id, name]) =>
    `<button type="button" role="tab" data-sheet-tab="${id}" aria-selected="${id === shelfSheetTab}">${escapeHtml(name)}</button>`).join("");
  const chip = (attribute, id, name, pressed) => `<button class="bulk-chip" type="button" ${attribute}="${id}" aria-pressed="${pressed}">${escapeHtml(name)}</button>`;
  // Dlaždica s náhľadom: výber je vidieť, nielen pomenovaný.
  const tile = (attribute, id, name, pressed, swatch) => `<button class="look-tile" type="button" ${attribute}="${id}" aria-pressed="${pressed}">${swatch}<span>${escapeHtml(name)}</span></button>`;
  const hint = (text) => `<p class="shelf-sheet-hint">${escapeHtml(text)}</p>`;
  const toggle = (key, title, note, picture) => `<button class="look-switch" type="button" role="switch" data-shelf-toggle="${key}" aria-checked="${style[key]}"><span class="look-switch-picture look-picture-${picture}" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="look-switch-copy"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(note)}</small></span><span class="look-switch-knob" aria-hidden="true"></span></button>`;
  let html = "";
  if (shelfSheetTab === "decor") {
    html = `${hint(shelfFigure ? "Ťukni na knihu a figúrka sa postaví hneď za ňu. Môžeš ich postaviť viac." : "Vyber figúrku a ťukni na knihu, za ktorou má stáť. Ťuknutím na figúrku na poličke ju odstrániš.")}<div class="decor-grid">${SHELF_FIGURES.map(([id, emoji, name]) =>
          `<button type="button" data-figure="${id}" aria-pressed="${id === shelfFigure}" aria-label="${escapeHtml(name)}" title="${escapeHtml(name)}"><span aria-hidden="true">${emoji}</span></button>`).join("")}</div>${shelfDecorList(style).length ? `<p class="shelf-sheet-hint" style="margin-top:12px"><button class="bulk-chip" type="button" data-decor-clear>Odstrániť všetky z tejto poličky</button></p>` : ""}`;
  } else if (shelfSheetTab === "wood") {
    html = `<h3 class="look-title">Drevo</h3><div class="look-tiles">${SHELF_WOODS.map(([id, name, color]) => tile("data-shelf-wood", id, name, id === style.wood, `<i class="look-swatch is-wood" style="--c:${color}"></i>`)).join("")}</div>
          <h3 class="look-title">Zadná stena</h3><div class="look-tiles">${SHELF_WALLS.map(([id, name]) => tile("data-shelf-wall", id, name, id === style.wall, `<i class="look-swatch is-wall" data-wall="${id}"></i>`)).join("")}</div>`;
  } else if (shelfSheetTab === "order") {
    html = `${hint(shelfMoveBook ? "Teraz ťukni na knihu, na ktorej miesto ju chceš dať." : "Zoraď knihy podľa niečoho, alebo ťukni na knihu na poličke a potom na druhú: prvá sa presunie na jej miesto.")}<div class="sheet-options">${SHELF_ORDERS.map(([id, name]) => chip("data-shelf-order", id, name, id === style.order)).join("")}</div>`;
  } else if (shelfSheetTab === "lights") {
    html = `<div class="look-tiles">${SHELF_LIGHTS.map(([id, name]) => tile("data-shelf-lights", id, name, id === style.lights,
          `<i class="look-swatch is-lights${id === "off" ? " is-off" : ""}" style="${SHELF_LIGHT_COLORS[id].map((color, index) => `--l${index + 1}:${color}`).join(";")}"></i>`)).join("")}</div>`;
  } else {
    html = `<div class="look-switches">${toggle("faceout", "Obľúbené obálkou dopredu", "Knihy s 5 hviezdičkami ukážu celú obálku.", "faceout")}${toggle("even", "Rovnaká výška kníh", "Všetky chrbty budú rovnako vysoké.", "even")}</div>`;
  }
  $("#shelf-sheet-body").innerHTML = html;
  $("#shelf-sheet-undo").disabled = localStorage.getItem("tycitaj-shelf-style") === shelfStyleBackup;
}

// Režim úprav sa na poličke len označí triedou; celá polička sa kvôli tomu neprekresľuje (sekalo to vysúvanie panela).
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
  shelfStyleBackup = localStorage.getItem("tycitaj-shelf-style");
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

// Vráti vzhľad poličky do stavu, v akom bol pri otvorení panela.
function revertShelfStyle() {
  if (shelfStyleBackup === null) localStorage.removeItem("tycitaj-shelf-style");
  else localStorage.setItem("tycitaj-shelf-style", shelfStyleBackup);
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

export function renderSpineShelf(list) {
  const style = shelfStyle();
  const editing = document.body.classList.contains("shelf-editing");
  const moving = editing && shelfSheetTab === "order";
  list = sortShelfBooks(list, style);
  shelfRenderedIds = list.map((book) => book.id);
  const decorList = shelfDecorList(style).map((item, index) => ({ item, index }));
  const spot = (after) => decorList.filter(({ item }) => item.after === after).map(({ item, index }) => {
    const [, emoji, name] = SHELF_FIGURES.find(([id]) => id === item.type);
    return `<button class="shelf-decor" type="button" data-decor="${index}" aria-label="${escapeHtml(name)}"${editing ? "" : ' tabindex="-1"'}><span aria-hidden="true">${emoji}</span></button>`;
  }).join("");
  return `<div class="spine-shelf${editing ? " is-editing" : ""}" role="list" data-wood="${style.wood}" data-wall="${style.wall}"${style.lights !== "off" ? ` data-lights="${style.lights}"` : ""}>${spot("")}${list.map((book) => {
        const look = spineCoverStyle(book);
        const pages = Number(book.totalPages) || 280;
        const spineWidth = Math.round(Math.min(54, Math.max(26, 16 + pages / 20)));
        const height = style.even ? 176 : 154 + (look.hash % 38);
        // Obľúbená kniha (5 hviezdičiek) stojí obálkou dopredu.
        const faceout = Boolean(style.faceout && book.cover && Number(book.rating) >= 5);
        const width = faceout ? Math.round(height * 0.66) : spineWidth;
        const state = (book.status === "Čítam" ? " is-reading" : "") + (faceout ? " is-faceout" : "") + (moving && book.id === shelfMoveBook ? " is-moving" : "");
        return `<button class="spine${state}" type="button" role="listitem" style="--spine-w:${width}px;--spine-h:${height}px;${faceout ? `--bd:${spineWidth}px;` : ""}${look.css}" data-book3d="${escapeHtml(book.id)}" title="${escapeHtml(book.title)}${book.author ? ` – ${escapeHtml(book.author)}` : ""}" aria-label="${escapeHtml(book.title)}, otvoriť 3D knihu"><span class="sp-front">${spineLabel(book, width)}</span><span class="sp-top" aria-hidden="true"></span><span class="sp-side" aria-hidden="true"></span><span class="sp-back" aria-hidden="true"></span></button>${spot(book.id)}`;
      }).join("")}</div>`;
}

// Prepínač ukazuje pohľad, na ktorý sa prepne.
function syncShelfViewToggle() {
  const spines = shelfSpineView();
  $("#shelf-view-toggle").setAttribute("aria-pressed", String(spines));
  $("#shelf-view-label").textContent = spines ? "Obálky" : "3D polička";
  $("#shelf-style-button").hidden = !spines;
  updateShelfRoom();
}

syncShelfViewToggle();

$("#shelf-style-button").addEventListener("click", () => {
  if (document.body.classList.contains("shelf-editing")) closeShelfSheet();
  else openShelfSheet();
});

$("#shelf-sheet-done").addEventListener("click", closeShelfSheet);

$("#shelf-sheet-undo").addEventListener("click", revertShelfStyle);

$("#shelf-sheet").addEventListener("click", (event) => {
  // Len prvky vnútri panela: <body> má tiež data-shelf-wood (farba miestnosti) a closest() by ho našiel.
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
  } else if (pick("[data-shelf-wall]")) {
    saveShelfStyle({ wall: pick("[data-shelf-wall]").dataset.shelfWall });
  } else if (pick("[data-shelf-order]")) {
    shelfMoveBook = "";
    saveShelfStyle({ order: pick("[data-shelf-order]").dataset.shelfOrder });
  } else if (pick("[data-shelf-lights]")) {
    saveShelfStyle({ lights: pick("[data-shelf-lights]").dataset.shelfLights });
  } else if (pick("[data-shelf-toggle]")) {
    const key = pick("[data-shelf-toggle]").dataset.shelfToggle;
    saveShelfStyle({ [key]: !shelfStyle()[key] });
  }
});

new MutationObserver(updateShelfRoom).observe($("#shelf-view"), { attributes: true, attributeFilter: ["class"] });

$("#shelf-view-toggle").addEventListener("click", () => {
  localStorage.setItem("tycitaj-shelf-view", shelfSpineView() ? "covers" : "spines");
  syncShelfViewToggle();
  render();
});

// An imported variable is read-only: other files change these through the functions below.
export function setShelfMoveBook(value) {
  shelfMoveBook = value;
}
