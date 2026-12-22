// Calls into the Android app: system bar colour, home screen widget.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./api.js"; // load order, see docs/ARCHITECTURE.md
import { translateUi } from "./i18n.js";
import { books, demoMode } from "./state.js";
import { hexToHsl, hslToHex } from "./appearance.js";
import { bookActivityTime, progress } from "./book-model.js";
import { SHELF_LIGHT_ROOMS, SHELF_ROOM_COLORS, spineCoverStyle } from "../features/shelf-3d.js";

// Android widget na ploche: práve čítaná kniha a pokrok (staršie APK widget nemá).
export function syncHomeWidget() {
  const bridge = window.TycitajAndroid;
  if (!bridge || typeof bridge.syncWidget !== "function" || demoMode) return;
  const reading = books.filter((book) => book.status === "Čítam").sort((left, right) => bookActivityTime(right) - bookActivityTime(left))[0];
  const total = reading ? Number(reading.totalPages) || 0 : 0;
  // Widget má farbu knihy: tmavý tón obálky ako pozadie, svetlý ako akcent (pruh pokroku, nadpis).
  const [hue, saturation] = reading ? hexToHsl(spineCoverStyle(reading).base) : [140, 0.2];
  const colors = { color: hslToHex(hue, Math.min(0.55, saturation), 0.2), accent: hslToHex(hue, Math.min(0.7, Math.max(0.25, saturation)), 0.76) };
  const data = reading ?
    { ...colors, title: reading.title, line: total ? `${translateUi(`Strana ${Number(reading.currentPage) || 0} z ${total}`)} · ${progress(reading)} %` : reading.author || "", percent: total ? progress(reading) : 0 } :
    { ...colors, title: "TyCitaj", line: translateUi("Vyber si knihu a začni čítať"), percent: 0 };
  const state = JSON.stringify(data);
  if (state === syncHomeWidget.state) return;
  syncHomeWidget.state = state;
  Promise.resolve(bridge.syncWidget(data)).catch(() => {});
}

// Farba v CSS zápise (hsl, rgb, hex) ako #rrggbb; prázdny text, keď nie je plná farba.
function cssColorHex(value) {
  const context = cssColorHex.context || (cssColorHex.context = document.createElement("canvas").getContext("2d"));
  if (!context || !value) return "";
  context.fillStyle = "#000000";
  context.fillStyle = value;
  return /^#[0-9a-f]{6}$/i.test(context.fillStyle) ? context.fillStyle : "";
}

// Lišta hore (Android: pás pod systémovou lištou, web: theme-color) má farbu toho, čo je práve hore:
// režim čítania (denný alebo nočný), drevo knižnice, inak téma.
export function syncSystemBars() {
  const wood = document.body.dataset.shelfWood;
  let bars = document.body.classList.contains("shelf-room") ? { color: SHELF_ROOM_COLORS[wood] || SHELF_ROOM_COLORS.oak, dark: !SHELF_LIGHT_ROOMS.includes(wood) } : window.tycitajThemeBars;
  const screen = document.getElementById("reading-screen");
  if (screen && !screen.hidden && document.body.classList.contains("reading-open")) {
    const dim = screen.classList.contains("is-dim");
    const style = getComputedStyle(screen);
    const name = screen.classList.contains("has-book-color") ? (dim ? "--bk-dim-bg" : "--bk-glow") : dim ? "--dim-1d211c" : "--b-f5f2eb";
    const color = cssColorHex(style.getPropertyValue(name).trim()) || (dim ? "#1d211c" : "");
    if (color) bars = { color, dark: dim };
  }
  if (!bars) return;
  const key = `${bars.color}|${bars.dark}`;
  if (key === syncSystemBars.key) return;
  syncSystemBars.key = key;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.content = bars.color;
  const bridge = window.TycitajAndroid;
  if (bridge && typeof bridge.setSystemBars === "function") Promise.resolve(bridge.setSystemBars(bars)).catch(() => {});
}

export function appIsNative() {
  return Boolean(window.TycitajAndroid && window.TycitajAndroid.isNative);
}
