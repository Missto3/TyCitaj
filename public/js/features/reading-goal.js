// Reading goal for one session: ruler, alert, sound.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./reader-level.js"; // load order, see docs/ARCHITECTURE.md
import { $ } from "../core/dom.js";
import { translateUi } from "../core/i18n.js";
import { readingScreen } from "../core/elements.js";
import { timer } from "../core/state.js";
import { createRuler } from "../core/ruler.js";
import { appIsNative } from "../core/android-bridge.js";
import { saveTimer, updateTimerDisplay } from "./reading-timer.js";

// Cieľ platí len pre rozbehnuté čítanie; nové čítanie (napr. na druhý deň) začína vždy bez cieľa („Voľne“).
let readingGoalMinutes = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem("tycitaj-timer") || "null");
    if (!saved || (!saved.startedAt && !Number(saved.elapsed))) return 0;
  } catch { return 0; }
  return Math.min(600, Math.max(0, Math.floor(Number(localStorage.getItem("tycitaj-reading-goal")) || 0)));
})();

// Stav cieľa pre rozbehnuté čítanie: posunutý cieľ („Ešte 10 minút“), či už zaznel a či naň prišla odpoveď.
export let goalState = emptyGoalState();

try {
  const savedGoal = JSON.parse(localStorage.getItem("tycitaj-goal-state") || "null");
  if (savedGoal && typeof savedGoal === "object") goalState = { ...goalState, ...savedGoal };
} catch { /* poškodený stav cieľa: začne sa odznova */ }

let goalAudio = null;

function readingGoalLabel(minutes) {
  return minutes ? `${minutes} min` : "Voľne";
}

// Cieľ čítania sa nastavuje potiahnutím pravítka po 5 minútach; nula znamená čítanie bez cieľa.
export function syncReadingGoalChips() {
  const ruler = syncReadingGoalChips.ruler || (syncReadingGoalChips.ruler = createRuler($("#reading-goal-ruler"), $("#reading-goal-ticks"), {
    unit: 4, snap: 5, labelEvery: 15, label: (minutes) => minutes ? String(minutes) : "Voľne",
    onInput: (minutes) => { $("#reading-goal-value").textContent = readingGoalLabel(minutes); },
    onCommit: (minutes) => { if (minutes !== readingGoalMinutes) setReadingGoal(minutes); }
  }));
  const max = Math.max(180, Math.ceil(readingGoalMinutes / 15) * 15);
  $("#reading-goal-value").textContent = readingGoalLabel(readingGoalMinutes);
  $("#reading-goal-range").max = String(max);
  $("#reading-goal-range").value = String(readingGoalMinutes);
  if (!readingScreen.hidden) ruler.set(readingGoalMinutes, max);
  $("#reading-goal-sound").setAttribute("aria-pressed", String(goalSoundOn()));
}

// ---- Cieľ čítania: kontroluje sa na každej obrazovke, kým bežia stopky ----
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
  // Cieľ, ktorý je už teraz prekročený, nezvoní.
  const passed = minutes > 0 && timerSeconds() >= minutes * 60;
  setGoalState({ bookId: timer.bookId, target: 0, alerted: passed, answered: passed });
  syncReadingGoalChips();
  unlockGoalAudio();
  updateTimerDisplay();
}

// Po uložení alebo vynulovaní stopiek začína ďalšie čítanie s čistým cieľom.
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

// Prehliadač dovolí zvuk až po dotyku, preto sa pripraví pri ňom.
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
  } catch { /* oznámenie zavrie používateľ */ }
}

document.documentElement.classList.toggle("is-native-app", appIsNative());

// Okamih splnenia cieľa pre natívny budík; nezávisí od alerted, aby ho stránka na pozadí nezrušila.
export function readingGoalAt() {
  const goal = readingGoalSeconds();
  if (!goal || !timer.startedAt || (goalState.bookId === timer.bookId && goalState.answered)) return 0;
  return Math.round(timer.startedAt + (goal - (Number(timer.elapsed) || 0)) * 1000);
}

export function checkReadingGoal(total, book) {
  const goal = readingGoalSeconds();
  if (!goal || !book || !timer.startedAt) return;
  if (total < goal) {
    // Čas sa mohol upraviť späť pod cieľ: cieľ zaznie znova.
    if (goalState.bookId === timer.bookId && (goalState.alerted || goalState.answered)) {
      setGoalState({ ...goalState, alerted: false, answered: false });
    }
    return;
  }
  if (goalState.bookId !== timer.bookId) setGoalState({ ...emptyGoalState(), bookId: timer.bookId });
  const minutes = Math.round(goal / 60);
  if (!goalState.alerted) {
    setGoalState({ ...goalState, alerted: true });
    // V appke na pozadí upozorní natívna notifikácia.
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
  // Rozrobené ukladanie alebo potvrdenie sa neprekrýva, okno počká.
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

$("#reading-goal-range").addEventListener("input", () => setReadingGoal(Number($("#reading-goal-range").value) || 0));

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
