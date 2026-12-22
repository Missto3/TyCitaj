// Reading timer: start, save with the end page, sync across devices, notification.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./reading-screen.js"; // load order, see docs/ARCHITECTURE.md
import { $ } from "../core/dom.js";
import { translateUi, uiLocale } from "../core/i18n.js";
import { baseDocumentTitle, readingScreen, timerBookDialog, timerChangeDialog, timerEditDialog } from "../core/elements.js";
import {
  books, currentAccount, demoMode, selectedBookId, setPendingTimerBookId, setSelectedBookId, setTimer, timer
} from "../core/state.js";
import { PAUSE_ICON, PLAY_ICON } from "../core/icons.js";
import { formatClock, formatReadingDuration } from "../core/format.js";
import { showToast } from "../core/toast.js";
import { askConfirm } from "../core/dialogs.js";
import { readDuration, setDuration } from "../core/dropdown.js";
import { createRuler } from "../core/ruler.js";
import { driveLastSyncAt, driveMode, driveSync, localLibrary, saveLocalLibrary, scheduleDriveSync } from "../core/drive-sync.js";
import { api } from "../core/api.js";
import { appIsNative, syncSystemBars } from "../core/android-bridge.js";
import {
  checkReadingGoal, clearGoalWithoutTime, closeGoalNotification, goalSoundOn, goalState, readingGoalAt, readingGoalSeconds
} from "./reading-goal.js";
import {
  applyReadingScreenColor, captureReadingOpenSource, closeReadingScreen, openReadingScreen, setAnimateReadingOpen
} from "./reading-screen.js";
import { renderTimerBooks, timerBookCover, timerBooksForSelection, updateTimerBookTrigger } from "./timer-book-picker.js";
import { renderNowReading, setFeaturedBookId } from "./now-reading.js";
import { loadBooks } from "../app/render.js";

let timerNotificationState = "";

let skipReadingScreenOnStart = false;

// Čítanie sa neukladá bez strany: buď sa zapíše, kde sa skončilo, alebo že je kniha celá prečítaná.
let endPageResolve = null;

let endPageContext = null;

function closeEndPageDialog(result) {
  const resolve = endPageResolve;
  endPageResolve = null;
  endPageContext = null;
  if ($("#end-page-dialog").open) $("#end-page-dialog").close();
  if (resolve) resolve(result);
}

// Vráti { page, finished }, alebo null, keď sa dialóg zavrel bez voľby.
export function askEndPage({ book, start, allowLower = false }) {
  const total = Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  endPageContext = { start, total, allowLower };
  $("#end-page-message").textContent = `Čítanie sa začalo na strane ${start}.`;
  $("#end-page-input").value = String(start);
  // Pravítko strán začína na začiatočnej strane; bez počtu strán je otvorené dopredu.
  const rulerMax = total || Math.max(300, Math.ceil((start + 150) / 100) * 100);
  if (total) $("#end-page-input").max = String(total);
  else $("#end-page-input").removeAttribute("max");
  $("#end-page-total").textContent = total ? `/ ${total}` : "";
  $("#end-page-error").hidden = true;
  return new Promise((resolve) => {
    endPageResolve = resolve;
    $("#end-page-dialog").showModal();
    endPageRuler().set(start, rulerMax, true);
    endPageContext.rulerMax = rulerMax;
  });
}

function endPageRuler() {
  return endPageRuler.ruler || (endPageRuler.ruler = createRuler($("#end-page-ruler"), $("#end-page-ticks"), {
    unit: 10, labelEvery: 10,
    onInput: (page) => {
      $("#end-page-error").hidden = true;
      $("#end-page-input").value = String(page);
    }
  }));
}

function submitEndPage(event) {
  event.preventDefault();
  if (!endPageContext) return;
  const { start, total, allowLower } = endPageContext;
  const page = Number($("#end-page-input").value);
  const error = !$("#end-page-input").value || !Number.isInteger(page) || page < 1 ? "Zadaj číslo strany." :
    total && page > total ? `Kniha má iba ${total} strán.` :
      page === start || (page < start && !allowLower) ? `Zadaj vyššiu stranu než ${start}.` : "";
  $("#end-page-error").textContent = error;
  $("#end-page-error").hidden = !error;
  if (error) return $("#end-page-input").focus();
  closeEndPageDialog({ page, finished: Boolean(total) && page >= total });
}

function finishWholeBook() {
  if (!endPageContext) return;
  closeEndPageDialog({ page: endPageContext.total || endPageContext.start, finished: true });
}

export function chooseTimerBook(selectedId) {
  if (timer.startedAt) return showToast("Najprv pozastav stopky, až potom zmeň knihu.");
  if (timer.elapsed && selectedId === timer.bookId) {
    timerBookDialog.close();
    return;
  }
  if (timer.elapsed) {
    setPendingTimerBookId(selectedId);
    timerChangeDialog.showModal();
    return;
  }
  setTimer({ bookId: selectedId, elapsed: 0, startedAt: null });
  setSelectedBookId(selectedId);
  persistTimer();
  const book = books.find((item) => item.id === selectedId);
  $("#timer-page").value = book ? book.currentPage || "" : "";
  setFeaturedBookId(selectedId);
  timerBookDialog.close();
  renderTimerBooks();
  updateTimerDisplay();
}

export function chooseTimerBookByIsbn(isbn) {
  const book = books.find((item) => String(item.isbn || "").replace(/\D/g, "") === isbn);
  if (!book) return showToast(`ISBN ${isbn} sa v tvojej knižnici nenašlo. Najprv knihu pridaj.`);
  if (!timerBooksForSelection().some((item) => item.id === book.id)) {
    return showToast(`„${book.title}“ je v stave „${book.status}“. Zmeň jej stav na „Čítam“ alebo „Chcem čítať“.`);
  }
  showToast(`Našla sa kniha „${book.title}“.`);
  chooseTimerBook(book.id);
}

export function startReadingBook(bookId) {
  const active = Boolean(timer.startedAt || timer.elapsed);
  if (active && timer.bookId !== bookId) {
    const current = books.find((item) => item.id === timer.bookId);
    return showToast(`Stopky už majú čas pri knihe „${current ? current.title : "inej knihe"}“. Najprv ho ulož alebo vynuluj.`);
  }
  // Prvé otvorenie: celá animácia otvárania knihy. Rozčítaná kniha (bežia stopky): len otvorená kniha a priblíženie.
  // Stopky bežia = kniha je už otvorená, režim sa len roztiahne z tlačidla. Inak sa kniha vezme z obálky a otvorí.
  setAnimateReadingOpen(timer.startedAt ? "quick" : "full");
  captureReadingOpenSource();
  if (active) return openReadingScreen();
  {
    const book = books.find((item) => item.id === bookId);
    if (!book) return;
    setTimer({ bookId, elapsed: 0, startedAt: null });
    setSelectedBookId(bookId);
    persistTimer();
    $("#timer-page").value = book.currentPage || "";
    renderTimerBooks();
    updateTimerDisplay();
  }
  $("#timer-start").click();
}

let screenWakeLock = null;

export async function requestScreenWakeLock() {
  try {
    if (!("wakeLock" in navigator) || screenWakeLock || readingScreen.hidden) return;
    screenWakeLock = await navigator.wakeLock.request("screen");
    screenWakeLock.addEventListener("release", () => { screenWakeLock = null; });
  } catch {
    screenWakeLock = null;
  }
}

export function releaseScreenWakeLock() {
  if (screenWakeLock) screenWakeLock.release().catch(() => {});
  screenWakeLock = null;
}

async function syncTimerNotification() {
  const running = Boolean(timer.startedAt);
  // V appke ostanú v notifikácii aj pozastavené stopky, aby sa dali spustiť priamo z nej.
  const nativeApp = Boolean(window.TycitajAndroid && window.TycitajAndroid.isNative);
  const paused = nativeApp && !running && (Number(timer.elapsed) || 0) > 0 && Boolean(timer.bookId);
  const book = running || paused ? books.find((item) => item.id === timer.bookId) : null;
  const goalAt = running ? readingGoalAt() : 0;
  const goalSeconds = readingGoalSeconds();
  const goalRemaining = paused && goalSeconds && !(goalState.bookId === timer.bookId && goalState.answered) ?
    Math.max(0, goalSeconds - (Number(timer.elapsed) || 0)) * 1000 : 0;
  const state = running ? `${timer.bookId}:${timer.startedAt}:${timer.elapsed}${appIsNative() ? `:${goalAt}:${goalSoundOn()}` : ""}` :
    paused ? `paused:${timer.bookId}:${timer.elapsed}:${goalRemaining}:${goalSoundOn()}` : "";
  if (state === timerNotificationState) return;
  timerNotificationState = state;
  if (nativeApp) {
    try {
      await window.TycitajAndroid.syncTimer({
        running,
        paused,
        elapsedMs: paused ? (Number(timer.elapsed) || 0) * 1000 : 0,
        goalRemaining,
        title: book ? book.title : "TyCitaj",
        page: book ? Number(book.currentPage) || 0 : 0,
        totalPages: book ? Number(book.totalPages) || 0 : 0,
        startedAt: running ? timer.startedAt - (Number(timer.elapsed) || 0) * 1000 : 0,
        goalAt,
        goalSound: goalSoundOn(),
        goalTitle: translateUi(`Cieľ ${Math.round(goalSeconds / 60)} min splnený`),
        goalText: translateUi(`Čítaš: ${book ? book.title : "kniha"}`)
      });
    } catch (error) {
      console.warn("Natívnu notifikáciu stopiek sa nepodarilo aktualizovať.", error);
    }
    return;
  }
  if (!("serviceWorker" in navigator) || !("Notification" in window)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return;
    if (!running) {
      const shown = await registration.getNotifications({ tag: "tycitaj-timer" });
      shown.forEach((notification) => notification.close());
      return;
    }
    if (Notification.permission !== "granted") return;
    const since = new Date(timer.startedAt - timer.elapsed * 1000)
      .toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit" });
    await registration.showNotification(translateUi(`Čítaš: ${book ? book.title : "kniha"}`), {
      body: translateUi(`Stopky bežia od ${since}. Ťukni a vráť sa do TyCitaj.`),
      tag: "tycitaj-timer",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      silent: true,
      requireInteraction: true
    });
  } catch (error) {
    console.warn("Notifikáciu stopiek sa nepodarilo zobraziť.", error);
  }
}

export function updateTimerDisplay() {
  const total = timer.elapsed + (timer.startedAt ? Math.floor((Date.now() - timer.startedAt) / 1000) : 0);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  $("#timer-display").textContent = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  const bookId = timer.startedAt || timer.elapsed ? timer.bookId : selectedBookId;
  const book = books.find((item) => item.id === bookId);
  const totalPages = book && Number(book.totalPages) > 0 ? Number(book.totalPages) : 0;
  $("#timer-page").max = totalPages ? String(totalPages) : "";
  $("#timer-page-total").textContent = totalPages ? `/ ${totalPages}` : "/ —";
  const author = book && book.author ? ` · ${book.author}` : "";
  $("#timer-book-label").textContent = !book ? "Pri štarte sa kniha označí ako „Čítam“." :
    timer.startedAt ? `Stopky bežia${author || ` · ${book.title}`}` :
      book.status === "Čítam" ? `Stav: Čítam${author}` :
        `Po štarte sa stav nastaví na „Čítam“${author}`;
  $("#timer-start").textContent = timer.startedAt ? "Ⅱ Pauza" : total ? "▶ Pokračovať" : "▶ Štart";
  const running = Boolean(timer.startedAt);
  const paused = !running && total > 0;
  const timerSection = document.querySelector("section.timer");
  timerSection.classList.toggle("is-running", running);
  timerSection.classList.toggle("is-paused", paused);
  $("#timer-state").hidden = !running && !paused;
  const stateText = running ? "Stopky bežia" : paused ? "Pozastavené" : "";
  if ($("#timer-state-text").textContent !== stateText) $("#timer-state-text").textContent = stateText;
  $("#timer-secondary").hidden = !running && !paused;
  document.title = running ? `▶ ${$("#timer-display").textContent} · ${baseDocumentTitle}` :
    paused ? `Ⅱ ${$("#timer-display").textContent} · ${baseDocumentTitle}` : baseDocumentTitle;
  updateTimerBookTrigger(book);
  if (!running && !paused) closeReadingScreen();
  checkReadingGoal(total, book);
  if (!readingScreen.hidden) {
    applyReadingScreenColor(book);
    readingScreen.classList.toggle("is-running", running);
    readingScreen.classList.toggle("is-paused", paused);
    $("#reading-screen-time").textContent = formatClock(total);
    const goalSeconds = readingGoalSeconds();
    const goalDone = goalSeconds > 0 && total >= goalSeconds;
    const screenState = goalDone ? `Cieľ ${Math.round(goalSeconds / 60)} min splnený` :
      running ? (goalSeconds ? `Čítaš… ešte ${Math.max(1, Math.ceil((goalSeconds - total) / 60))} min do cieľa` : "Čítaš…") : "Pozastavené";
    if ($("#reading-screen-state").textContent !== screenState) $("#reading-screen-state").textContent = screenState;
    const ringFill = $("#reading-screen-ring-fill");
    const ringShare = goalSeconds ? Math.min(1, total / goalSeconds) : (total % 60) / 60;
    ringFill.style.transition = ringShare < Number(ringFill.dataset.share || 0) ? "none" : "";
    ringFill.dataset.share = String(ringShare);
    ringFill.style.strokeDashoffset = String(339.292 * (1 - ringShare));
    $("#reading-screen-ring").classList.toggle("is-done", goalDone);

    const toggle = $("#reading-screen-toggle");
    if (toggle.dataset.mode !== String(running)) {
      toggle.dataset.mode = String(running);
      toggle.innerHTML = `${running ? PAUSE_ICON : PLAY_ICON}<span>${running ? "Pauza" : "Pokračovať"}</span>`;
      toggle.setAttribute("aria-label", running ? "Pozastaviť stopky" : "Pokračovať v čítaní");
    }
    const coverHtml = timerBookCover(book);
    if ($("#reading-screen-cover").renderedHtml !== coverHtml) {
      $("#reading-screen-cover").renderedHtml = coverHtml;
      $("#reading-screen-cover").innerHTML = coverHtml;
    }
    $("#reading-screen-title").textContent = book ? book.title : "";
    $("#reading-screen-author").textContent = book ? book.author || "Neznámy autor" : "";
    syncSystemBars();
  }
  renderNowReading();
  const liveTime = $("#now-live-time");
  if (liveTime) liveTime.textContent = formatClock(total);
  void syncTimerNotification();
}

export async function saveTimer() {
  // Najprv zistiť, či čítanie medzitým neuložilo iné zariadenie, aby záznam nevznikol dvakrát.
  if (navigator.onLine) {
    const stamp = timer.updatedAt;
    await pullTimer();
    if (timer.updatedAt !== stamp) return;
  }
  const seconds = timer.elapsed + (timer.startedAt ? Math.floor((Date.now() - timer.startedAt) / 1000) : 0);
  const book = books.find((item) => item.id === timer.bookId);
  if (!book) return showToast("Najprv vyber knihu v stave „Čítam“.");
  const minutes = Math.floor(seconds / 60);
  const pageText = $("#timer-page").value.trim();
  let page = Math.max(0, Number.parseInt(pageText, 10) || Number(book.currentPage) || 0);
  let wholeBook = false;
  const startedOn = Number.isInteger(timer.startPage) ? timer.startPage : Number(book.currentPage) || 0;
  // Bez novej strany sa pokrok neposunie: čítanie sa uloží až so stranou alebo ako dočítaná kniha.
  if (minutes > 0 && (!pageText || page === startedOn)) {
    const stamp = timer.updatedAt;
    const answer = await askEndPage({ book, start: startedOn, allowLower: true });
    if (!answer) return;
    // Kým bol dialóg otvorený, čítanie mohlo uložiť iné zariadenie.
    if (timer.updatedAt !== stamp || timer.bookId !== book.id) return;
    page = answer.page;
    wholeBook = answer.finished;
  }
  if (minutes > 0) {
    const session = { date: new Date().toISOString(), minutes, page };
    if (Number.isInteger(timer.startPage) && page >= timer.startPage) session.startPage = timer.startPage;
    const sessions = [...(book.sessions || []), session];
    // Posledná strana knihy znamená dočítané: stav sa prepne sám.
    const finished = (wholeBook || Number(book.totalPages) > 0 && page >= Number(book.totalPages)) && book.status !== "Prečítané";
    const finishedFields = finished ? { status: "Prečítané", completedAt: session.date } : {};
    api(`/api/books/${encodeURIComponent(book.id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...book, sessions, currentPage: page, ...finishedFields }) })
      .then(() => { setTimer({ bookId: book.id, elapsed: 0, startedAt: null }); persistTimer(); return loadBooks(); })
      .then(() => showToast(finished ? `Dočítané! „${book.title}“ je medzi prečítanými.` : `Uložené: ${formatReadingDuration(minutes)} · strana ${page}.`, "ok"))
      .catch((error) => showToast(error.message));
  } else {
    showToast("Na uloženie treba aspoň jednu celú minútu.");
  }
}

// ---- Stopky na viacerých zariadeniach ----
// Stav stopiek (kniha, čas spustenia, nazbierané sekundy) sa ukladá aj na server k účtu.
// Platí posledná zmena. Bez internetu stopky bežia lokálne a stav sa odošle po pripojení.
let timerClockOffset = 0;

let timerPushing = null;

export function noteServerTime(serverTime) {
  const offset = Number(serverTime) - Date.now();
  // Malý rozdiel je len oneskorenie siete; opravujú sa iba zle nastavené hodiny zariadenia.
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
    // Stopky sa ukladajú do knižnice v zariadení a s ňou na Drive.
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
      // Ak sa stopky medzitým zmenili znova, ostáva čo odoslať.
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
  // Čítanie uložené alebo kniha pridaná na inom zariadení: treba čerstvú knižnicu.
  if ((hadTime && !hasTime) || (timer.bookId && !book)) loadBooks().catch((error) => console.warn("Knižnicu sa nepodarilo obnoviť.", error));
  if (hadTime !== hasTime || Boolean(before.startedAt) !== Boolean(timer.startedAt) || (hasTime && before.bookId !== timer.bookId)) {
    showToast(!hasTime ? "Stopky boli uložené alebo vynulované na inom zariadení." :
      timer.startedAt ? "Stopky bežia podľa iného zariadenia." : "Stopky sú pozastavené podľa iného zariadenia.", "ok");
  }
}

export async function pullTimer() {
  if (driveMode) {
    // Stav z iných zariadení prináša synchronizácia s Drive; nie častejšie než raz za 15 sekúnd.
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
      // Server ešte stav nemá: prvé zariadenie mu pošle svoje rozbehnuté stopky.
      if (timer.startedAt || timer.elapsed) persistTimer();
      return;
    }
    if (Number(remote.updatedAt) > (Number(timer.updatedAt) || 0)) adoptRemoteTimer(remote);
  } catch (error) {
    console.warn("Stav stopiek sa nepodarilo zistiť.", error);
  }
}

// Tlačidlá v notifikácii stopiek (Android): appka sa otvorí a stopky pozastaví alebo ukončí a uloží.
// Pri studenom štarte sa akcia vykoná až po prihlásení a načítaní kníh.
let timerActionsReady = false;

export function runPendingTimerAction() {
  const action = sessionStorage.getItem("tycitaj-timer-action");
  if (!action || !timerActionsReady || demoMode) return;
  sessionStorage.removeItem("tycitaj-timer-action");
  if (action === "pause") {
    if (!timer.startedAt) return;
    timer.elapsed += Math.floor((Date.now() - timer.startedAt) / 1000);
    timer.startedAt = null;
    persistTimer();
    updateTimerDisplay();
    showToast("Stopky sú pozastavené.", "ok");
    return;
  }
  if (action === "stop" && (timer.startedAt || timer.elapsed)) void saveTimer();
}

window.addEventListener("tycitaj-timer-action", runPendingTimerAction);

// Pozastaviť a Pokračovať v notifikácii (Android) vykoná Android sám, aj na zamknutom telefóne.
// Stránka si udalosti potom vyzdvihne a premietne ich do stopiek s presným časom ťuknutia.
let nativeTimerApplying = false;

export async function applyNativeTimerEvents() {
  const android = window.TycitajAndroid;
  if (!android || !android.isNative || typeof android.takeTimerEvents !== "function") return;
  if (!timerActionsReady || demoMode || nativeTimerApplying) return;
  nativeTimerApplying = true;
  try {
    const result = await android.takeTimerEvents();
    const events = (result && Array.isArray(result.events) ? result.events : [])
      .filter((event) => event && (event.type === "pause" || event.type === "resume") && Number(event.at) > 0)
      .sort((left, right) => Number(left.at) - Number(right.at));
    let changed = false;
    for (const event of events) {
      const at = Math.min(Number(event.at), Date.now());
      if (event.type === "pause" && timer.startedAt) {
        timer.elapsed = (Number(timer.elapsed) || 0) + Math.max(0, Math.floor((at - timer.startedAt) / 1000));
        timer.startedAt = null;
        changed = true;
      } else if (event.type === "resume" && !timer.startedAt && timer.bookId && (Number(timer.elapsed) || 0) > 0) {
        timer.startedAt = at;
        changed = true;
      }
    }
    if (!changed) return;
    persistTimer();
    updateTimerDisplay();
    showToast(timer.startedAt ? "Stopky bežia ďalej." : "Stopky sú pozastavené.", "ok");
  } catch (error) {
    console.warn("Stopky z notifikácie sa nepodarilo načítať.", error);
  } finally {
    nativeTimerApplying = false;
  }
}

if (window.TycitajAndroid && typeof window.TycitajAndroid.onTimerAction === "function") {
  Promise.resolve(window.TycitajAndroid.onTimerAction(() => void applyNativeTimerEvents()))
    .catch((error) => console.warn("Tlačidlá notifikácie stopiek sa nepodarilo prepojiť.", error));
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void applyNativeTimerEvents();
});

export function restoreTimer() {
  try {
    const saved = JSON.parse(localStorage.getItem("tycitaj-timer") || "null");
    // Stopky z ukážky nepatria ozajstnému účtu.
    if (saved && typeof saved.bookId === "string" && saved.bookId.startsWith("demo-") && !demoMode) {
      localStorage.removeItem("tycitaj-timer");
      localStorage.removeItem("tycitaj-timer-dirty");
      return;
    }
    if (saved && typeof saved.bookId === "string") {
      setTimer({ bookId: saved.bookId, elapsed: Number(saved.elapsed) || 0, startedAt: saved.startedAt || null });
      if (Number(saved.updatedAt) > 0) timer.updatedAt = Number(saved.updatedAt);
      if (Number.isInteger(saved.startPage)) timer.startPage = saved.startPage;
    }
  } catch (error) {
    console.warn("Časovač sa nepodarilo obnoviť.", error);
  }
}

export const closeTimerChangeDialog = () => {
  setPendingTimerBookId("");
  timerChangeDialog.close();
};

$("#timer-start").addEventListener("click", async () => {
  if (timer.startedAt) {
    timer.elapsed += Math.floor((Date.now() - timer.startedAt) / 1000);
    timer.startedAt = null;
    persistTimer();
    updateTimerDisplay();
    return;
  }

  const book = books.find((item) => item.id === selectedBookId);
  if (!book) return showToast(books.length ?
    "Vyber knihu v stave „Chcem čítať“ alebo „Čítam“." : "Najprv pridaj knihu.");
  const currentPage = Math.max(0, Number.parseInt($("#timer-page").value, 10) || Number(book.currentPage) || 0);
  if (timer.bookId !== book.id) setTimer({ bookId: book.id, elapsed: 0, startedAt: null, startPage: currentPage });
  else if (!Number.isInteger(timer.startPage)) timer.startPage = currentPage;

  if (window.TycitajAndroid && window.TycitajAndroid.isNative) {
    try {
      const permission = await window.TycitajAndroid.requestNotificationPermission();
      if (!permission.granted) showToast("Povoľ notifikácie TyCitaj, aby sa časovač zobrazoval na zamknutej obrazovke.", "warn");
    } catch (error) {
      console.warn("Povolenie Android notifikácií sa nepodarilo získať.", error);
      showToast("Notifikáciu časovača sa nepodarilo povoliť.", "warn");
    }
  } else if ("Notification" in window && Notification.permission === "default") {
    Notification.requestPermission().then(() => {
      timerNotificationState = "";
      void syncTimerNotification();
    }).catch(() => {});
  }
  const button = $("#timer-start");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = "Spúšťam…";
  persistTimer();
  try {
    if (book.status !== "Čítam") {
      await api(`/api/books/${encodeURIComponent(book.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...book, status: "Čítam" })
      });
      await loadBooks();
      showToast(`„${book.title}“ je teraz označená ako „Čítam“.`);
    }
    timer.startedAt = Date.now();
    persistTimer();
    if (!skipReadingScreenOnStart) openReadingScreen();
  } catch (error) {
    showToast(`Stopky sa nepodarilo spustiť: ${error.message}`);
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    updateTimerDisplay();
  }
});

$("#timer-save").addEventListener("click", saveTimer);

$("#end-page-form").addEventListener("submit", submitEndPage);

$("#end-page-all").addEventListener("click", finishWholeBook);

$("#end-page-close").addEventListener("click", () => closeEndPageDialog(null));

$("#end-page-input").addEventListener("input", () => {
  $("#end-page-error").hidden = true;
  const page = Number.parseInt($("#end-page-input").value, 10);
  if (endPageContext && Number.isInteger(page) && page >= 0) endPageRuler().set(Math.min(page, endPageContext.rulerMax), endPageContext.rulerMax, true);
});

$("#end-page-dialog").addEventListener("close", () => closeEndPageDialog(null));

$("#end-page-dialog").addEventListener("click", (event) => {
  if (event.target === $("#end-page-dialog")) closeEndPageDialog(null);
});

$("#reading-screen-save").addEventListener("click", saveTimer);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void requestScreenWakeLock();
});

// Stopky z iného zariadenia: kontrola pri návrate do aplikácie, po pripojení a každých pár sekúnd.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  void closeGoalNotification();
  // Najprv stav z iného zariadenia, potom prípadné okno so splneným cieľom.
  void pullTimer().finally(() => { if (timer.startedAt) updateTimerDisplay(); });
});

window.addEventListener("online", () => { void pullTimer(); });

setInterval(() => { if (document.visibilityState === "visible") void pullTimer(); }, 5000);

$("#timer-reset").addEventListener("click", async () => {
  if (!timer.startedAt && !timer.elapsed) return;
  const confirmed = await askConfirm({
    title: "Vynulovať stopky?",
    message: "Nameraný čas sa neuloží a stopky sa vrátia na nulu. Ak ho chceš zachovať, najprv stlač „Uložiť“.",
    confirmLabel: "Vynulovať",
    cancelLabel: "Ponechať čas"
  });
  if (!confirmed) return;
  setTimer({ bookId: timer.bookId, elapsed: 0, startedAt: null });
  persistTimer();
  const book = books.find((item) => item.id === timer.bookId);
  $("#timer-page").value = book ? book.currentPage || "" : "";
  renderTimerBooks();
  updateTimerDisplay();
  showToast("Stopky boli vynulované.");
});

$("#timer-edit").addEventListener("click", () => {
  const seconds = timer.elapsed + (timer.startedAt ? Math.floor((Date.now() - timer.startedAt) / 1000) : 0);
  setDuration("timer-edit", Math.floor(seconds / 60));
  timerEditDialog.showModal();
});

$("#timer-edit-close").addEventListener("click", () => timerEditDialog.close());

$("#timer-edit-cancel").addEventListener("click", () => timerEditDialog.close());

timerEditDialog.addEventListener("click", (event) => {
  if (event.target === timerEditDialog) timerEditDialog.close();
});

timerEditDialog.querySelectorAll("[data-timer-adjust]").forEach((button) => button.addEventListener("click", () => {
  setDuration("timer-edit", Math.max(0, Math.min(1440, readDuration("timer-edit") + Number(button.dataset.timerAdjust))));
}));

$("#timer-edit-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const minutes = readDuration("timer-edit");
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) return showToast("Zadaj čas od 0 do 24 hodín.");
  timer.elapsed = minutes * 60;
  if (timer.startedAt) timer.startedAt = Date.now();
  persistTimer();
  timerEditDialog.close();
  updateTimerDisplay();
  showToast(`Čas čítania nastavený na ${formatReadingDuration(minutes)}.`, "ok");
});

// An imported variable is read-only: other files change these through the functions below.
export function setTimerActionsReady(value) {
  timerActionsReady = value;
}

export function setSkipReadingScreenOnStart(value) {
  skipReadingScreenOnStart = value;
}
