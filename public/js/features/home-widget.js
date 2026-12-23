// Data for the Android home screen widget.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { bookActivityTime, progress } from "../core/book-model.js";
import { hexToHsl, hslToHex } from "../core/color.js";
import { translateUi } from "../core/i18n.js";
import { books, demoMode, timer } from "../core/state.js";
import { spineCoverStyle } from "./spine-style.js";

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
