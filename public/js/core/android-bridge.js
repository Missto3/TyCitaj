// Calls into the Android app: system bar colour, home screen widget.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { translateUi } from "./i18n.js";
import { books, demoMode, timer } from "./state.js";
import { hexToHsl, hslToHex } from "./appearance.js";
import { bookActivityTime, progress } from "./book-model.js";
import { SHELF_LIGHT_ROOMS, SHELF_ROOM_COLORS, spineCoverStyle } from "../features/shelf-3d.js";

// Android home screen widget: the book being read and its progress (older APKs have no widget).
export function syncHomeWidget() {
  const bridge = window.TycitajAndroid;
  if (!bridge || typeof bridge.syncWidget !== "function" || demoMode) return;
  // While a reading is on the timer the widget is in reading mode: the book on the timer and a running clock.
  const timed = timer.startedAt || timer.elapsed ? books.find((book) => book.id === timer.bookId) : null;
  const reading = timed || books.filter((book) => book.status === "Čítam").sort((left, right) => bookActivityTime(right) - bookActivityTime(left))[0];
  const elapsed = Math.max(0, Math.floor(Number(timer.elapsed) || 0));
  const clock = { mode: timed ? (timer.startedAt ? "running" : "paused") : "idle", timerStart: timed && timer.startedAt ? timer.startedAt - elapsed * 1000 : 0, timerElapsed: timed ? elapsed : 0,
    label: translateUi(timed ? (timer.startedAt ? "ČÍTAŠ" : "POZASTAVENÉ") : "PRÁVE ČÍTAM"), action: translateUi(timed ? "Otvoriť čítanie" : "▶  Čítať") };
  const total = reading ? Number(reading.totalPages) || 0 : 0;
  // The widget takes the colour of the book: the dark tone of the cover as background, the light one as accent (progress bar, heading).
  const [hue, saturation] = reading ? hexToHsl(spineCoverStyle(reading).base) : [140, 0.2];
  const colors = { color: hslToHex(hue, Math.min(0.55, saturation), 0.2), accent: hslToHex(hue, Math.min(0.7, Math.max(0.25, saturation)), 0.76) };
  const data = reading ?
    { ...colors, ...clock, title: reading.title, line: total ? `${translateUi(`Strana ${Number(reading.currentPage) || 0} z ${total}`)} · ${progress(reading)} %` : reading.author || "", percent: total ? progress(reading) : 0 } :
    { ...colors, ...clock, title: "TyCitaj", line: translateUi("Vyber si knihu a začni čítať"), percent: 0 };
  const state = JSON.stringify(data);
  if (state === syncHomeWidget.state) return;
  syncHomeWidget.state = state;
  Promise.resolve(bridge.syncWidget(data)).catch(() => {});
}

// A CSS colour (hsl, rgb, hex) as #rrggbb; empty text when it is not an opaque colour.
function cssColorHex(value) {
  const context = cssColorHex.context || (cssColorHex.context = document.createElement("canvas").getContext("2d"));
  if (!context || !value) return "";
  context.fillStyle = "#000000";
  context.fillStyle = value;
  return /^#[0-9a-f]{6}$/i.test(context.fillStyle) ? context.fillStyle : "";
}

// The top bar (Android: the strip under the system bar, web: theme-color) takes the colour of what is on top right now:
// reading mode (day or night), the wood of the library, otherwise the theme.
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
  // An open dialog dims the page; the bar is dimmed the same way, or the dark veil would look cut off under it.
  const dialog = [...document.querySelectorAll("dialog[open]")].filter((item) => item.matches(":modal")).pop();
  const veil = dialog ? /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?\)/.exec(getComputedStyle(dialog, "::backdrop").backgroundColor) : null;
  const base = /^#[0-9a-f]{6}$/i.test(bars.color) ? [1, 3, 5].map((at) => parseInt(bars.color.slice(at, at + 2), 16)) : null;
  if (veil && base) {
    const alpha = veil[4] === undefined ? 1 : Number(veil[4]);
    const mixed = base.map((part, index) => Math.round(part * (1 - alpha) + Number(veil[index + 1]) * alpha));
    const light = (mixed[0] * 299 + mixed[1] * 587 + mixed[2] * 114) / 1000;
    bars = { color: `#${mixed.map((part) => part.toString(16).padStart(2, "0")).join("")}`, dark: bars.dark || light < 150 };
  }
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
