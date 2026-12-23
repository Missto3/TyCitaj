// State of the timer: kept in the device, sent to the account and taken over from other devices.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { loadBooks, renderTimerBooks, updateTimerDisplay } from "../core/actions.js";
import { $ } from "../core/dom.js";
import { driveLastSyncAt, driveMode, localLibrary } from "../core/drive-state.js";
import { driveSync, saveLocalLibrary, scheduleDriveSync } from "../core/drive-sync.js";
import { readingScreen } from "../core/elements.js";
import { restingFor } from "../core/rest.js";
import { books, currentAccount, setSelectedBookId, setTimer, timer } from "../core/state.js";
import { showToast } from "../core/toast.js";
import { clearGoalWithoutTime } from "./reading-goal.js";
import { closeReadingScreen } from "./reading-screen.js";

// ---- Timer on several devices ----
// The timer state (book, start time, collected seconds) is also stored on the server with the account.
// The last change holds. Without internet the timer runs locally and the state is sent after reconnecting.
let timerClockOffset = 0;

let timerPushing = null;

export function noteServerTime(serverTime) {
  const offset = Number(serverTime) - Date.now();
  // A small difference is just network delay; only wrongly set device clocks are corrected.
  if (Number.isFinite(offset)) timerClockOffset = Math.abs(offset) < 2000 ? 0 : Math.round(offset);
}

export function persistTimer() {
  timer.updatedAt = Math.max(Date.now() + timerClockOffset, (Number(timer.updatedAt) || 0) + 1);
  localStorage.setItem("tycitaj-timer", JSON.stringify(timer));
  localStorage.setItem("tycitaj-timer-dirty", "1");
  clearGoalWithoutTime();
  void pushTimer();
}

async function pushTimer() {
  if (driveMode && localLibrary && currentAccount) {
    // The timer is stored in the library in the device and goes to Drive with it.
    localLibrary.timer = {
      bookId: timer.bookId || "",
      elapsed: Number(timer.elapsed) || 0,
      startedAt: timer.startedAt ? timer.startedAt + timerClockOffset : null,
      updatedAt: Number(timer.updatedAt) || Date.now() + timerClockOffset,
      ...(Number.isInteger(timer.startPage) ? { startPage: timer.startPage } : {})
    };
    localLibrary.changeSeq += 1;
    localStorage.removeItem("tycitaj-timer-dirty");
    await saveLocalLibrary();
    scheduleDriveSync(800);
    return;
  }
  if (!currentAccount || !navigator.onLine) return;
  if (timerPushing) {
    await timerPushing;
    if (localStorage.getItem("tycitaj-timer-dirty") !== "1") return;
  }
  const sent = {
    bookId: timer.bookId || "",
    elapsed: Number(timer.elapsed) || 0,
    startedAt: timer.startedAt ? timer.startedAt + timerClockOffset : null,
    updatedAt: Number(timer.updatedAt) || Date.now() + timerClockOffset
  };
  if (Number.isInteger(timer.startPage)) sent.startPage = timer.startPage;
  const running = (async () => {
    try {
      const response = await fetch("/api/timer", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sent) });
      if (response.status !== 200 && response.status !== 409) return;
      const result = await response.json();
      noteServerTime(result.serverTime);
      // If the timer changed again meanwhile, there is still something to send.
      if ((Number(timer.updatedAt) || 0) !== sent.updatedAt) return;
      localStorage.removeItem("tycitaj-timer-dirty");
      if (response.status === 409) adoptRemoteTimer(result.timer);
    } catch (error) {
      console.warn("Stav stopiek čaká na pripojenie.", error);
    }
  })();
  timerPushing = running;
  try {
    await running;
  } finally {
    if (timerPushing === running) timerPushing = null;
  }
}

export function adoptRemoteTimer(remote) {
  if (!remote || typeof remote !== "object") return;
  const before = timer;
  const hadTime = Boolean(before.startedAt || before.elapsed);
  setTimer({
    bookId: String(remote.bookId || ""),
    elapsed: Number(remote.elapsed) || 0,
    startedAt: remote.startedAt ? Number(remote.startedAt) - timerClockOffset : null,
    updatedAt: Number(remote.updatedAt) || 0
  });
  if (Number.isInteger(remote.startPage)) timer.startPage = remote.startPage;
  localStorage.setItem("tycitaj-timer", JSON.stringify(timer));
  localStorage.removeItem("tycitaj-timer-dirty");
  const hasTime = Boolean(timer.startedAt || timer.elapsed);
  const book = books.find((item) => item.id === timer.bookId);
  if (book) setSelectedBookId(book.id);
  if (!hasTime || before.bookId !== timer.bookId) $("#timer-page").value = book && hasTime ? book.currentPage || "" : "";
  clearGoalWithoutTime();
  if (!hasTime && !readingScreen.hidden) closeReadingScreen();
  renderTimerBooks();
  updateTimerDisplay();
  // A reading saved or a book added on another device: a fresh library is needed.
  if ((hadTime && !hasTime) || (timer.bookId && !book)) loadBooks().catch((error) => console.warn("Knižnicu sa nepodarilo obnoviť.", error));
  if (hadTime !== hasTime || Boolean(before.startedAt) !== Boolean(timer.startedAt) || (hasTime && before.bookId !== timer.bookId)) {
    showToast(!hasTime ? "Stopky boli uložené alebo vynulované na inom zariadení." :
      timer.startedAt ? "Stopky bežia podľa iného zariadenia." : "Stopky sú pozastavené podľa iného zariadenia.", "ok");
  }
}

export async function pullTimer() {
  if (driveMode) {
    // The state from other devices comes with the Drive sync; not more often than once in 15 seconds.
    if (currentAccount && navigator.onLine && Date.now() - driveLastSyncAt > 15000) await driveSync();
    return;
  }
  if (!currentAccount || !navigator.onLine || timerPushing) return;
  if (localStorage.getItem("tycitaj-timer-dirty") === "1") return pushTimer();
  try {
    const response = await fetch("/api/timer");
    if (!response.ok) return;
    const result = await response.json();
    noteServerTime(result.serverTime);
    if (timerPushing || localStorage.getItem("tycitaj-timer-dirty") === "1") return;
    const remote = result.timer;
    if (!remote) {
      // The server has no state yet: the first device sends its running timer.
      if (timer.startedAt || timer.elapsed) persistTimer();
      return;
    }
    if (Number(remote.updatedAt) > (Number(timer.updatedAt) || 0)) adoptRemoteTimer(remote);
  } catch (error) {
    console.warn("Stav stopiek sa nepodarilo zistiť.", error);
  }
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupTimerSync() {
  window.addEventListener("online", () => { void pullTimer(); });

  // While nobody touches the app (a book is being read) the check is rare: every sync wakes the network.
  let lastPull = 0;

  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    const resting = restingFor() > 60000;
    if (resting && Date.now() - lastPull < 120000) return;
    lastPull = Date.now();
    void pullTimer();
  }, 5000);
}
