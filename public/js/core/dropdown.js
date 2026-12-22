// Custom dropdown over native selects and the hours/minutes duration input.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "./dom.js";
import { CHEVRON_DOWN } from "./icons.js";
import { foldText } from "./book-model.js";

// Custom dropdown over a native <select>, so that filters look like the rest of the app.
export function closeDropdowns(except = null) {
  document.querySelectorAll(".dd.is-open").forEach((dropdown) => {
    if (dropdown === except) return;
    dropdown.classList.remove("is-open");
    dropdown.menuElement.hidden = true;
    dropdown.appendChild(dropdown.menuElement);
    dropdown.querySelector(".dd-trigger").setAttribute("aria-expanded", "false");
  });
}

export function syncDropdown(select) {
  let dropdown = select.nextElementSibling;
  if (!dropdown || !dropdown.classList.contains("dd")) {
    dropdown = document.createElement("span");
    dropdown.className = "dd";
    dropdown.innerHTML = `<button class="dd-trigger" type="button" aria-haspopup="listbox" aria-expanded="false"><span class="dd-value"></span>${CHEVRON_DOWN}</button><span class="dd-menu" hidden><input class="dd-search" type="search" placeholder="Hľadať…" aria-label="Hľadať v zozname" autocomplete="off"><span class="dd-options" role="listbox"></span></span>`;
    select.after(dropdown);
    select.classList.add("dd-native");
    select.tabIndex = -1;
    select.setAttribute("aria-hidden", "true");
    const trigger = dropdown.querySelector(".dd-trigger");
    const menu = dropdown.querySelector(".dd-menu");
    const search = menu.querySelector(".dd-search");
    const list = menu.querySelector(".dd-options");
    dropdown.menuElement = menu;
    const visibleOptions = () => [...list.querySelectorAll("[data-value]")].filter((option) => !option.hidden);
    // The menu is drawn above everything and stays inside the screen, so a long name does not stick out.
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const viewWidth = document.documentElement.clientWidth;
      const viewHeight = window.innerHeight;
      const width = Math.min(Math.max(rect.width, 230), viewWidth - 16);
      const below = viewHeight - rect.bottom - 14;
      const above = rect.top - 14;
      const openUp = below < 220 && above > below;
      menu.style.width = `${width}px`;
      menu.style.left = `${Math.max(8, Math.min(rect.left, viewWidth - width - 8))}px`;
      menu.style.maxHeight = `${Math.max(150, Math.min(360, openUp ? above : below))}px`;
      menu.style.top = openUp ? "auto" : `${rect.bottom + 6}px`;
      menu.style.bottom = openUp ? `${viewHeight - rect.top + 6}px` : "auto";
    };
    const open = () => {
      closeDropdowns(dropdown);
      dropdown.classList.add("is-open");
      (dropdown.closest("dialog") || document.body).appendChild(menu);
      search.value = "";
      search.hidden = list.children.length <= 8;
      list.querySelectorAll("[data-value]").forEach((option) => { option.hidden = false; });
      menu.hidden = false;
      place();
      trigger.setAttribute("aria-expanded", "true");
      const current = list.querySelector('[aria-selected="true"]') || list.firstElementChild;
      if (current) current.scrollIntoView({ block: "nearest" });
      if (!search.hidden && window.matchMedia("(pointer: fine)").matches) search.focus();
      else if (current) current.focus({ preventScroll: true });
    };
    const choose = (option) => {
      select.value = option.dataset.value;
      closeDropdowns();
      trigger.focus();
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      if (dropdown.classList.contains("is-open")) closeDropdowns();
      else open();
    });
    trigger.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      open();
    });
    list.addEventListener("click", (event) => {
      const option = event.target.closest("[data-value]");
      if (!option) return;
      event.preventDefault();
      choose(option);
    });
    search.addEventListener("input", () => {
      const term = foldText(search.value.trim());
      list.querySelectorAll("[data-value]").forEach((option) => { option.hidden = Boolean(term) && !foldText(option.textContent).includes(term); });
    });
    menu.addEventListener("keydown", (event) => {
      const options = visibleOptions();
      const index = options.indexOf(document.activeElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = options[(index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length];
        if (next) next.focus();
      } else if (event.key === "Enter" && document.activeElement === search) {
        event.preventDefault();
        if (options[0]) choose(options[0]);
      } else if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Escape") event.preventDefault();
        event.stopPropagation();
        closeDropdowns();
        trigger.focus();
      }
    });
    select.addEventListener("change", () => syncDropdown(select));
  }
  const selected = select.options[select.selectedIndex];
  const label = selected ? selected.textContent : "";
  const optionsHtml = [...select.options].map((option) =>
    `<button type="button" role="option" data-value="${escapeHtml(option.value)}" aria-selected="${option.selected}">${escapeHtml(option.textContent)}</button>`
  ).join("");
  const list = dropdown.menuElement.querySelector(".dd-options");
  if (list.renderedHtml !== optionsHtml) {
    list.renderedHtml = optionsHtml;
    list.innerHTML = optionsHtml;
  }
  if (dropdown.querySelector(".dd-value").textContent !== label) dropdown.querySelector(".dd-value").textContent = label;
  dropdown.querySelector(".dd-trigger").disabled = select.disabled;
  dropdown.classList.toggle("is-active", select.classList.contains("is-active"));
}

// Time is entered in hours and minutes; a hidden field holds the total in minutes.
export function setDuration(prefix, minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  $(`#${prefix}-hours`).value = total >= 60 ? String(Math.floor(total / 60)) : "";
  $(`#${prefix}-mins`).value = total ? String(total % 60) : "";
  $(`#${prefix}-minutes`).value = total ? String(total) : "";
}

export function readDuration(prefix) {
  const hours = Math.max(0, Number.parseInt($(`#${prefix}-hours`).value, 10) || 0);
  const minutes = Math.max(0, Number.parseInt($(`#${prefix}-mins`).value, 10) || 0);
  const total = hours * 60 + minutes;
  $(`#${prefix}-minutes`).value = total ? String(total) : "";
  return total;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupDropdown() {
  document.addEventListener("click", (event) => { if (!event.target.closest(".dd, .dd-menu")) closeDropdowns(); });

  window.addEventListener("resize", () => closeDropdowns());

  document.addEventListener("scroll", (event) => {
    if (!(event.target instanceof Element) || !event.target.closest(".dd-menu")) closeDropdowns();
  }, true);

  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeDropdowns(); });
}
