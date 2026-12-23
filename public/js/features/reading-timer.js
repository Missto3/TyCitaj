// Reading timer: start, save with the end page, sync across devices, notification.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import {
  applyReadingScreenColor, loadBooks, renderNowReading, renderTimerBooks, syncSystemBars
} from "../core/actions.js";
import { appIsNative } from "../core/android-bridge.js";
import { api } from "../core/api.js";
import { timerBookCover } from "../core/book-markup.js";
import { askConfirm } from "../core/dialogs.js";
import { $ } from "../core/dom.js";
import { readDuration, setDuration } from "../core/dropdown.js";
import {
  baseDocumentTitle, readingScreen, timerBookDialog, timerEditDialog, timerChangeDialog
} from "../core/elements.js";
import { formatClock, formatReadingDuration } from "../core/format.js";
import { translateUi, uiLocale } from "../core/i18n.js";
import { PAUSE_ICON, PLAY_ICON } from "../core/icons.js";
import {
  books, demoMode, selectedBookId, setFeaturedBookId, setPendingTimerBookId, setSelectedBookId, setTimer, timer
} from "../core/state.js";
import { showToast } from "../core/toast.js";
import { requestScreenWakeLock } from "../core/wake-lock.js";
import { askEndPage } from "./end-page.js";
import { syncHomeWidget } from "./home-widget.js";
import {
  closeGoalNotification, goalSoundOn, goalState, checkReadingGoal, readingGoalAt, readingGoalSeconds
} from "./reading-goal.js";
import { celebrateReadingStart, finishReading, readingRewards } from "./reading-rewards.js";
import {
  captureReadingOpenSource, closeReadingScreen, openReadingScreen, setAnimateReadingOpen
} from "./reading-screen.js";
import { setClosingRewards } from "./reading-state.js";
import { timerBooksForSelection, updateTimerBookTrigger } from "./timer-book-picker.js";
import { persistTimer, pullTimer } from "./timer-sync.js";

let timerNotificationState = "";

let skipReadingScreenOnStart = false;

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
  // First opening: the whole book opening animation. Book in progress (timer running): only the open book and the zoom.
  // Timer running = the book is already open, the mode only grows from the button. Otherwise the book is taken from the cover and opened.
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

async function syncTimerNotification() {
  const running = Boolean(timer.startedAt);
  // In the app a paused timer stays in the notification too, so that it can be started straight from there.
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

// Once a second while the timer runs. Only the clock, the goal and the ring: the full redraw below also recomputes
// today's reading over the whole library and talks to the Android app, which every second drained the battery.
let lastTickMinute = -1;

export function tickTimer() {
  if (!timer.startedAt) return;
  const total = timer.elapsed + Math.floor((Date.now() - timer.startedAt) / 1000);
  const minute = Math.floor(total / 60);
  if (minute !== lastTickMinute) {
    // Minutes shown elsewhere (today, this week) change once a minute.
    lastTickMinute = minute;
    updateTimerDisplay();
    return;
  }
  const book = books.find((item) => item.id === timer.bookId);
  checkReadingGoal(total, book);
  if (document.hidden) return;
  const clock = `${String(minute).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  $("#timer-display").textContent = clock;
  document.title = `▶ ${clock} · ${baseDocumentTitle}`;
  const liveTime = $("#now-live-time");
  if (liveTime) liveTime.textContent = formatClock(total);
  if (readingScreen.hidden) return;
  $("#reading-screen-time").textContent = formatClock(total);
  updateReadingRing(total);
}

// The ring fills towards the goal; without a goal it goes round once a minute. It moves in steps, without a
// transition: a transition restarted every second kept the phone drawing 60 frames a second for the whole reading.
function updateReadingRing(total) {
  const goalSeconds = readingGoalSeconds();
  const ringShare = goalSeconds ? Math.min(1, total / goalSeconds) : (total % 60) / 60;
  const offset = (339.292 * (1 - ringShare)).toFixed(1);
  const ringFill = $("#reading-screen-ring-fill");
  if (ringFill.style.strokeDashoffset !== offset) ringFill.style.strokeDashoffset = offset;
  $("#reading-screen-ring").classList.toggle("is-done", goalSeconds > 0 && total >= goalSeconds);
}

export function updateTimerDisplay() {
  // Start, pause and save switch the home screen widget between its reading mode and the book overview.
  syncHomeWidget();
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
    updateReadingRing(total);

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
  // First find out whether another device saved the reading meanwhile, so that the entry is not created twice.
  if (navigator.onLine) {
    const stamp = timer.updatedAt;
    await pullTimer();
    if (timer.updatedAt !== stamp) return;
  }
  const seconds = timer.elapsed + (timer.startedAt ? Math.floor((Date.now() - timer.startedAt) / 1000) : 0);
  const book = books.find((item) => item.id === timer.bookId);
  if (!book) return showToast("Najprv vyber knihu v stave „Čítam“.");
  const minutes = Math.floor(seconds / 60);
  let page = Number(book.currentPage) || 0;
  let wholeBook = false;
  // The reader is where the book says, or where the timer started if that is further (the two can differ, for
  // example after a reading written in by hand while the timer ran).
  const startedOn = Math.max(page, Number.isInteger(timer.startPage) ? timer.startPage : 0);
  // A reading is never saved without asking for the page: it used to be skipped when the two pages above differed,
  // and the reading was saved on the old page.
  if (minutes > 0) {
    const stamp = timer.updatedAt;
    const answer = await askEndPage({ book, start: startedOn });
    if (!answer) return;
    // While the dialog was open another device could have saved the reading.
    if (timer.updatedAt !== stamp || timer.bookId !== book.id) return;
    page = answer.page;
    wholeBook = answer.finished;
  }
  if (minutes > 0) {
    const session = { date: new Date().toISOString(), minutes, page };
    if (Number.isInteger(timer.startPage) && page >= timer.startPage) session.startPage = timer.startPage;
    const sessions = [...(book.sessions || []), session];
    // The last page of the book means finished: the status switches by itself.
    const finished = (wholeBook || Number(book.totalPages) > 0 && page >= Number(book.totalPages)) && book.status !== "Prečítané";
    const finishedFields = finished ? { status: "Prečítané", completedAt: session.date } : {};
    const rewards = readingRewards(session, finished);
    // Reading mode closes when the library is drawn again; by then it must know what to write on the slip.
    setClosingRewards(rewards);
    api(`/api/books/${encodeURIComponent(book.id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...book, sessions, currentPage: page, ...finishedFields }) })
      .then(() => { setTimer({ bookId: book.id, elapsed: 0, startedAt: null }); persistTimer(); return loadBooks(); })
      .then(() => finishReading(book, rewards, page))
      .catch((error) => {
        setClosingRewards(null);
        showToast(error.message);
      });
  } else {
    showToast("Na uloženie treba aspoň jednu celú minútu.");
  }
}

// Buttons in the timer notification (Android): the app opens and pauses the timer, or stops and saves it.
// On a cold start the action runs only after sign-in and after the books are loaded.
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

// Pause and Continue in the notification (Android) are done by Android itself, even on a locked phone.
// The page then picks the events up and applies them to the timer with the exact time of the tap.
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

export function restoreTimer() {
  try {
    const saved = JSON.parse(localStorage.getItem("tycitaj-timer") || "null");
    // A timer from the demo does not belong to a real account.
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

// An imported variable is read-only: other files change these through the functions below.
export function setTimerActionsReady(value) {
  timerActionsReady = value;
}

export function setSkipReadingScreenOnStart(value) {
  skipReadingScreenOnStart = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupReadingTimer() {
  window.addEventListener("tycitaj-timer-action", runPendingTimerAction);

  if (window.TycitajAndroid && typeof window.TycitajAndroid.onTimerAction === "function") {
    Promise.resolve(window.TycitajAndroid.onTimerAction(() => void applyNativeTimerEvents()))
      .catch((error) => console.warn("Tlačidlá notifikácie stopiek sa nepodarilo prepojiť.", error));
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void applyNativeTimerEvents();
  });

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
      if (!timer.elapsed) celebrateReadingStart();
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

  $("#reading-screen-save").addEventListener("click", saveTimer);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void requestScreenWakeLock();
  });

  // Timer from another device: checked on return to the app, after reconnecting and every few seconds.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    void closeGoalNotification();
    // First the state from another device, then the goal-reached dialog if there is one.
    void pullTimer().finally(() => { if (timer.startedAt) updateTimerDisplay(); });
  });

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
}
