// Date picker: the app's own calendar instead of the system one of the phone.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "./dom.js";
import { uiLocale } from "./i18n.js";

// Every <input type="date"> stays in the page and keeps its value (forms and other code read and set it as before),
// but it is hidden: a button shows the date in words and opens the calendar dialog. Setting input.value from code
// updates the button by itself.
let nativeValue;

// The input the open calendar belongs to, the month it shows and whether the month and year chooser is open.
let activeInput = null;

let shown = { year: 0, month: 0 };

let choosingMonth = false;

const isoDate = (year, month, day) => `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

const partsOf = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").map(Number) : null;

function todayIso() {
  const now = new Date();
  return isoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

function syncDateTrigger(input) {
  const parts = partsOf(nativeValue.get.call(input));
  const text = parts ? new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString(uiLocale(), { day: "numeric", month: "long", year: "numeric" }) : "Vyber dátum";
  const label = input.dateTrigger.firstElementChild;
  if (label.textContent !== text) label.textContent = text;
  input.dateTrigger.classList.toggle("is-empty", !parts);
}

function allowed(input, date) {
  return (!input.min || date >= input.min) && (!input.max || date <= input.max);
}

function renderCalendar(direction = 0) {
  const { year, month } = shown;
  const first = new Date(year, month, 1);
  const title = choosingMonth ? String(year) : first.toLocaleDateString(uiLocale(), { month: "long", year: "numeric" });
  $("#date-dialog-title").textContent = title;
  $("#date-prev").setAttribute("aria-label", choosingMonth ? "Predchádzajúci rok" : "Predchádzajúci mesiac");
  $("#date-next").setAttribute("aria-label", choosingMonth ? "Nasledujúci rok" : "Nasledujúci mesiac");
  $("#date-months").hidden = !choosingMonth;
  $("#date-week").hidden = choosingMonth;
  $("#date-grid").hidden = choosingMonth;
  const chosen = nativeValue.get.call(activeInput);
  const today = todayIso();
  if (choosingMonth) {
    $("#date-months").innerHTML = Array.from({ length: 12 }, (_, index) =>
      `<button type="button" data-month="${index}" aria-pressed="${index === month}">${new Date(year, index, 1).toLocaleDateString(uiLocale(), { month: "short" })}</button>`).join("");
  } else {
    // Monday is the first day of the week.
    const blanks = (first.getDay() + 6) % 7;
    const days = new Date(year, month + 1, 0).getDate();
    $("#date-grid").innerHTML = "<span></span>".repeat(blanks) + Array.from({ length: days }, (_, index) => {
      const date = isoDate(year, month, index + 1);
      return `<button type="button" data-date="${date}" class="${date === today ? "is-today" : ""}" aria-pressed="${date === chosen}"${allowed(activeInput, date) ? "" : " disabled"}>${index + 1}</button>`;
    }).join("");
  }
  const moved = choosingMonth ? $("#date-months") : $("#date-grid");
  if (direction && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    moved.animate([{ opacity: 0, transform: `translateX(${direction * 18}px)` }, { opacity: 1, transform: "none" }], { duration: 200, easing: "ease-out" });
  }
}

function openDatePicker(input) {
  activeInput = input;
  const parts = partsOf(nativeValue.get.call(input)) || partsOf(todayIso());
  shown = { year: parts[0], month: parts[1] - 1 };
  choosingMonth = false;
  // Monday first: 2024-01-01 was a Monday.
  $("#date-week").innerHTML = Array.from({ length: 7 }, (_, index) => `<span>${new Date(2024, 0, 1 + index).toLocaleDateString(uiLocale(), { weekday: "short" })}</span>`).join("");
  $("#date-clear").hidden = input.required || !nativeValue.get.call(input);
  $("#date-today").disabled = !allowed(input, todayIso());
  renderCalendar();
  $("#date-dialog").showModal();
}

function chooseDate(value) {
  const input = activeInput;
  $("#date-dialog").close();
  if (!input || nativeValue.get.call(input) === value) return;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function step(direction) {
  if (choosingMonth) shown.year += direction;
  else {
    const next = new Date(shown.year, shown.month + direction, 1);
    shown = { year: next.getFullYear(), month: next.getMonth() };
  }
  renderCalendar(direction);
}

function enhanceDateInput(input) {
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "form-control date-trigger";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.innerHTML = '<span></span><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3v3M17 3v3M4 10h16M6.5 5h11A2.5 2.5 0 0 1 20 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-10A2.5 2.5 0 0 1 6.5 5z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
  const label = input.id ? document.querySelector(`label[for="${input.id}"]`) : null;
  if (label) {
    label.id = label.id || `${input.id}-label`;
    trigger.id = `${input.id}-trigger`;
    trigger.setAttribute("aria-labelledby", `${label.id} ${trigger.id}`);
  }
  input.dateTrigger = trigger;
  input.classList.add("date-native");
  input.tabIndex = -1;
  input.setAttribute("aria-hidden", "true");
  input.after(trigger);
  Object.defineProperty(input, "value", {
    configurable: true,
    get() { return nativeValue.get.call(input); },
    set(value) {
      nativeValue.set.call(input, value);
      syncDateTrigger(input);
    }
  });
  trigger.addEventListener("click", () => openDatePicker(input));
  // A tap on the label lands on the hidden field: pass it on to the button.
  input.addEventListener("focus", () => trigger.focus());
  if (input.form) input.form.addEventListener("reset", () => setTimeout(() => syncDateTrigger(input)));
  syncDateTrigger(input);
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupDatePicker() {
  nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  document.querySelectorAll('input[type="date"]').forEach(enhanceDateInput);

  $("#date-prev").addEventListener("click", () => step(-1));

  $("#date-next").addEventListener("click", () => step(1));

  $("#date-dialog-title").addEventListener("click", () => {
    choosingMonth = !choosingMonth;
    renderCalendar();
  });

  $("#date-months").addEventListener("click", (event) => {
    const button = event.target.closest("[data-month]");
    if (!button) return;
    shown.month = Number(button.dataset.month);
    choosingMonth = false;
    renderCalendar();
  });

  $("#date-grid").addEventListener("click", (event) => {
    const button = event.target.closest("[data-date]");
    if (button) chooseDate(button.dataset.date);
  });

  $("#date-today").addEventListener("click", () => chooseDate(todayIso()));

  $("#date-clear").addEventListener("click", () => chooseDate(""));

  $("#date-close").addEventListener("click", () => $("#date-dialog").close());

  $("#date-dialog").addEventListener("click", (event) => { if (event.target === $("#date-dialog")) $("#date-dialog").close(); });
}
