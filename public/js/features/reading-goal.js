// Reading goal for one session: ruler, alert, sound.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { saveTimer, updateTimerDisplay } from "../core/actions.js";
import { appIsNative } from "../core/android-bridge.js";
import { $ } from "../core/dom.js";
import { readingScreen } from "../core/elements.js";
import { translateUi } from "../core/i18n.js";
import { createRuler } from "../core/ruler.js";
import { timer } from "../core/state.js";
import { showToast } from "../core/toast.js";

// The goal holds only for the reading in progress; a new reading (for example the next day) always starts without a goal ("Voľne").
let readingGoalMinutes;

// Goal state for the reading in progress: a moved goal ("Ešte 10 minút"), whether it has sounded and whether it was answered.
export let goalState;

let goalAudio = null;

// How the goal is set on the ruler: "length" (minutes of reading) or "until" (a clock time). The choice is kept in the device.
let goalMode;

let drawnGoalMode = "";

// The ruler of clock times counts minutes from today's midnight; past midnight it goes on above 1440.
function nowMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

const clockOf = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function readingGoalLabel(minutes) {
  if (minutes && goalUntil()) return `Do ${goalUntil()}`;
  return minutes ? `${minutes} min` : "Voľne";
}

// The clock time the reader chose to read until ("13:00"), or nothing when the goal is a length of time.
function goalUntil() {
  return goalState && goalState.bookId === timer.bookId && goalState.until ? goalState.until : "";
}

// "Read until 13:00": nobody wants to work out that it is 40 minutes. The goal is the reading time that will be on
// the timer at that moment, so it sounds at the chosen time while the timer keeps running.
function setReadingGoalUntil(clock) {
  const [hours, minutes] = String(clock).split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return;
  const until = new Date();
  until.setHours(hours, minutes, 0, 0);
  // A time that has passed today means tomorrow (reading over midnight).
  if (until.getTime() <= Date.now()) until.setDate(until.getDate() + 1);
  const ahead = Math.round((until.getTime() - Date.now()) / 1000);
  if (ahead > 10 * 3600) return showToast("Vyber čas najviac 10 hodín dopredu.");
  const target = timerSeconds() + ahead;
  readingGoalMinutes = Math.max(1, Math.ceil(target / 60));
  localStorage.setItem("tycitaj-reading-goal", String(readingGoalMinutes));
  setGoalState({ bookId: timer.bookId, target, alerted: false, answered: false, until: `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}` });
  syncReadingGoalChips();
  unlockGoalAudio();
  updateTimerDisplay();
}

// The reading goal is set by dragging the ruler. As a length it goes in 5-minute steps and zero means reading without
// a goal; as a clock time the same ruler shows the hours of the day minute by minute, starting at this minute.
export function syncReadingGoalChips() {
  const ruler = syncReadingGoalChips.ruler || (syncReadingGoalChips.ruler = createRuler($("#reading-goal-ruler"), $("#reading-goal-ticks"), {
    unit: 4, snap: () => goalMode === "until" ? 1 : 5, labelEvery: 15,
    label: (minutes) => goalMode === "until" ? clockOf(minutes) : minutes ? String(minutes) : "Voľne",
    onInput: (minutes) => {
      $("#reading-goal-value").textContent = goalMode !== "until" ? (minutes ? `${minutes} min` : "Voľne") : minutes > nowMinutes() ? `Do ${clockOf(minutes)}` : "Voľne";
    },
    onCommit: (minutes) => {
      if (goalMode !== "until") {
        if (minutes !== readingGoalMinutes || goalUntil()) setReadingGoal(minutes);
      } else if (minutes <= nowMinutes()) setReadingGoal(0);
      else if (clockOf(minutes) !== goalUntil() || !readingGoalMinutes) setReadingGoalUntil(clockOf(minutes));
    }
  }));
  const until = goalMode === "until";
  const redraw = drawnGoalMode !== goalMode;
  const max = Math.max(180, Math.ceil(readingGoalMinutes / 15) * 15);
  $("#reading-goal-value").textContent = until && !goalUntil() ? "Voľne" : readingGoalLabel(readingGoalMinutes);
  $("#reading-goal-range").max = String(max);
  $("#reading-goal-range").value = String(readingGoalMinutes);
  if (!readingScreen.hidden) {
    if (until) {
      const base = nowMinutes();
      const [hours, minutes] = (readingGoalMinutes && goalUntil() ? goalUntil() : clockOf(base)).split(":").map(Number);
      const chosen = hours * 60 + minutes;
      ruler.set(chosen < base ? chosen + 1440 : chosen, base + 600, redraw, base, redraw);
    } else {
      ruler.set(goalUntil() ? Math.round(readingGoalMinutes / 5) * 5 : readingGoalMinutes, max, redraw, 0, redraw);
    }
    drawnGoalMode = goalMode;
  }
  $("#reading-goal-sound").setAttribute("aria-pressed", String(goalSoundOn()));
  document.querySelectorAll("[data-goal-mode]").forEach((button) => button.setAttribute("aria-checked", String(button.dataset.goalMode === goalMode)));
}

// Switching the way the goal is set keeps the goal: 40 minutes become "until 13:05" and back.
function setGoalMode(mode) {
  if (mode === goalMode) return;
  goalMode = mode;
  localStorage.setItem("tycitaj-goal-mode", mode);
  const left = readingGoalMinutes ? readingGoalSeconds() - timerSeconds() : 0;
  if (mode === "until" && left > 60) return setReadingGoalUntil(clockOf(nowMinutes() + Math.round(left / 60)));
  if (mode === "length" && goalUntil()) return setReadingGoal(Math.max(5, Math.round(readingGoalMinutes / 5) * 5));
  syncReadingGoalChips();
}

// ---- Reading goal: checked on every screen while the timer runs ----
function emptyGoalState() {
  return { bookId: "", target: 0, alerted: false, answered: false };
}

function timerSeconds() {
  return timer.elapsed + (timer.startedAt ? Math.floor((Date.now() - timer.startedAt) / 1000) : 0);
}

export function goalSoundOn() {
  return localStorage.getItem("tycitaj-goal-sound") !== "0";
}

function setGoalState(next) {
  goalState = next;
  localStorage.setItem("tycitaj-goal-state", JSON.stringify(goalState));
}

export function readingGoalSeconds() {
  if (!readingGoalMinutes) return 0;
  return goalState.bookId === timer.bookId && goalState.target > 0 ? goalState.target : readingGoalMinutes * 60;
}

function setReadingGoal(minutes) {
  readingGoalMinutes = minutes;
  localStorage.setItem("tycitaj-reading-goal", String(minutes));
  // A goal that is already passed does not ring.
  const passed = minutes > 0 && timerSeconds() >= minutes * 60;
  setGoalState({ bookId: timer.bookId, target: 0, alerted: passed, answered: passed });
  syncReadingGoalChips();
  unlockGoalAudio();
  updateTimerDisplay();
}

// After the timer is saved or reset, the next reading starts with a clean goal.
export function clearGoalWithoutTime() {
  if (timer.startedAt || timer.elapsed) return;
  setGoalState(emptyGoalState());
  if (readingGoalMinutes) {
    readingGoalMinutes = 0;
    localStorage.removeItem("tycitaj-reading-goal");
    syncReadingGoalChips();
  }
  if ($("#goal-done-dialog").open) $("#goal-done-dialog").close();
  void closeGoalNotification();
}

// The browser allows sound only after a touch, so it is prepared on one.
function unlockGoalAudio() {
  const AudioApi = window.AudioContext || window.webkitAudioContext;
  if (!AudioApi || !readingGoalMinutes || !goalSoundOn() || !timer.startedAt || goalState.alerted) return;
  try {
    if (!goalAudio) goalAudio = new AudioApi();
    if (goalAudio.state !== "running") goalAudio.resume().catch(() => {});
  } catch {
    goalAudio = null;
  }
}

async function playGoalSound() {
  if (!goalSoundOn() || !goalAudio) return;
  try {
    if (goalAudio.state !== "running") await goalAudio.resume();
    const start = goalAudio.currentTime + 0.05;
    [0, 1.5].forEach((round) => [523.25, 659.25, 783.99].forEach((pitch, index) => {
      const at = start + round + index * 0.24;
      const tone = goalAudio.createOscillator();
      const volume = goalAudio.createGain();
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0.0001, at);
      volume.gain.exponentialRampToValueAtTime(0.35, at + 0.03);
      volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
      tone.connect(volume).connect(goalAudio.destination);
      tone.start(at);
      tone.stop(at + 1);
    }));
  } catch (error) {
    console.warn("Goal sound could not be played:", error);
  }
}

async function showGoalNotification(minutes, book) {
  if (!document.hidden || !("serviceWorker" in navigator) || !("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return;
    await registration.showNotification(translateUi(`Cieľ ${minutes} min splnený`), {
      body: translateUi(`Čítaš: ${book.title}`),
      tag: "tycitaj-goal",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      renotify: true,
      requireInteraction: true,
      vibrate: [200, 100, 200, 100, 400]
    });
  } catch (error) {
    console.warn("Goal notification could not be shown:", error);
  }
}

export async function closeGoalNotification() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const shown = registration ? await registration.getNotifications({ tag: "tycitaj-goal" }) : [];
    shown.forEach((notification) => notification.close());
  } catch { /* the user closes the notification */ }
}

// The moment the goal is met, for the native alarm; it does not depend on alerted, so a page in the background does not cancel it.
export function readingGoalAt() {
  const goal = readingGoalSeconds();
  if (!goal || !timer.startedAt || (goalState.bookId === timer.bookId && goalState.answered)) return 0;
  return Math.round(timer.startedAt + (goal - (Number(timer.elapsed) || 0)) * 1000);
}

export function checkReadingGoal(total, book) {
  const goal = readingGoalSeconds();
  if (!goal || !book || !timer.startedAt) return;
  if (total < goal) {
    // The time may have been edited back below the goal: the goal sounds again.
    if (goalState.bookId === timer.bookId && (goalState.alerted || goalState.answered)) {
      setGoalState({ ...goalState, alerted: false, answered: false });
    }
    return;
  }
  if (goalState.bookId !== timer.bookId) setGoalState({ ...emptyGoalState(), bookId: timer.bookId });
  const minutes = Math.round(goal / 60);
  if (!goalState.alerted) {
    setGoalState({ ...goalState, alerted: true });
    // With the app in the background the native notification alerts.
    if (!appIsNative() || !document.hidden) void playGoalSound();
    if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 400]);
    void showGoalNotification(minutes, book);
  }
  if (goalState.answered) return;
  const late = Math.floor((total - goal) / 60);
  const title = `Cieľ ${minutes} min splnený`;
  const message = late < 1 ? "Pekná čitateľská chvíľa! Stopky bežia ďalej." : `Cieľ bol splnený pred ${late} min. Stopky bežia ďalej.`;
  const goalDialogElement = $("#goal-done-dialog");
  if (goalDialogElement.dataset.message !== title + message) {
    goalDialogElement.dataset.message = title + message;
    $("#goal-done-title").textContent = title;
    $("#goal-done-message").textContent = message;
  }
  // A save or a confirmation in progress is not covered; the dialog waits.
  if (["#end-page-dialog", "#confirm-dialog", "#timer-edit-dialog"].some((selector) => $(selector).open)) return;
  if (!goalDialogElement.open) goalDialogElement.showModal();
}

function answerReadingGoal(extraSeconds = 0) {
  setGoalState(extraSeconds ?
    { bookId: timer.bookId, target: timerSeconds() + extraSeconds, alerted: false, answered: false } :
    { ...goalState, answered: true });
  if ($("#goal-done-dialog").open) $("#goal-done-dialog").close();
  void closeGoalNotification();
  if (extraSeconds) unlockGoalAudio();
  updateTimerDisplay();
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupReadingGoal() {
  readingGoalMinutes = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem("tycitaj-timer") || "null");
      if (!saved || (!saved.startedAt && !Number(saved.elapsed))) return 0;
    } catch { return 0; }
    return Math.min(600, Math.max(0, Math.floor(Number(localStorage.getItem("tycitaj-reading-goal")) || 0)));
  })();
  goalState = emptyGoalState();

  try {
    const savedGoal = JSON.parse(localStorage.getItem("tycitaj-goal-state") || "null");
    if (savedGoal && typeof savedGoal === "object") goalState = { ...goalState, ...savedGoal };
  } catch { /* damaged goal state: start over */ }

  document.documentElement.classList.toggle("is-native-app", appIsNative());

  $("#reading-goal-range").addEventListener("input", () => setReadingGoal(Number($("#reading-goal-range").value) || 0));

  goalMode = goalState.until || localStorage.getItem("tycitaj-goal-mode") === "until" ? "until" : "length";

  // Minutes or a clock time: the switch above the ruler. No picker of the phone opens; the ruler itself shows the hours.
  document.querySelectorAll("[data-goal-mode]").forEach((button) => button.addEventListener("click", () => setGoalMode(button.dataset.goalMode)));

  $("#reading-goal-sound").addEventListener("click", () => {
    localStorage.setItem("tycitaj-goal-sound", goalSoundOn() ? "0" : "1");
    syncReadingGoalChips();
    unlockGoalAudio();
  });

  $("#goal-done-save").addEventListener("click", () => {
    answerReadingGoal();
    void saveTimer();
  });

  $("#goal-done-extend").addEventListener("click", () => answerReadingGoal(600));

  $("#goal-done-continue").addEventListener("click", () => answerReadingGoal());

  $("#goal-done-dialog").addEventListener("cancel", (event) => {
    event.preventDefault();
    answerReadingGoal();
  });

  document.addEventListener("click", unlockGoalAudio);
}
