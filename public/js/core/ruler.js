// Finger-dragged ruler input (reading goal, end page).
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { escapeHtml } from "./dom.js";
import { translateUi } from "./i18n.js";

// Ruler dragged with a finger (on a PC with the wheel or the mouse): the value is under the mark in the middle.
// unit = px per unit, snap = step of the value (a number, or a function when the step changes with the mode of the ruler).
// onInput runs while dragging, onCommit after it stops.
export function createRuler(scroll, ticks, { unit, snap = 1, labelEvery = 10, label = String, onInput = null, onCommit = null }) {
  const state = { min: 0, max: -1, value: 0, user: 0, silent: 0, timer: 0 };
  const place = (value) => {
    const target = (value - state.min) * unit;
    if (Math.abs(scroll.scrollLeft - target) > 1) {
      state.silent = Date.now();
      scroll.scrollLeft = target;
    }
  };
  scroll.addEventListener("scroll", () => {
    if (Date.now() - state.silent < 120) return;
    state.user = Date.now();
    const step = typeof snap === "function" ? snap() : snap;
    const value = Math.min(state.max, state.min + Math.max(0, Math.round(scroll.scrollLeft / unit / step) * step));
    if (value !== state.value) {
      state.value = value;
      if (onInput) onInput(value);
    }
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      place(state.value);
      if (onCommit) onCommit(state.value);
    }, 220);
  }, { passive: true });
  let drag = null;
  scroll.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse") return;
    // Without this a second drag over the numbers starts dragging the selected text and the ruler stops.
    event.preventDefault();
    drag = { x: event.clientX, left: scroll.scrollLeft };
    scroll.classList.add("is-dragging");
    scroll.setPointerCapture(event.pointerId);
  });
  scroll.addEventListener("pointermove", (event) => {
    if (drag) scroll.scrollLeft = drag.left - (event.clientX - drag.x);
  });
  ["pointerup", "pointercancel"].forEach((name) => scroll.addEventListener(name, () => {
    drag = null;
    scroll.classList.remove("is-dragging");
  }));
  return {
    // While the user drags, the ruler does not move by itself (force overrides this).
    // min: the ruler starts there and cannot be dragged below it (a reading only goes forward in the book).
    // redraw: the labels changed their meaning although the range is the same.
    set(value, max, force = false, min = 0, redraw = false) {
      if (state.max !== max || state.min !== min || redraw) {
        state.max = max;
        state.min = min;
        // The long marks stay on round numbers although the ruler starts in between them.
        const shift = (min * unit) % (labelEvery * unit);
        ticks.style.width = `${(max - min) * unit + 2}px`;
        ticks.style.backgroundPositionX = `${-shift}px`;
        ticks.style.backgroundSize = shift ? `calc(100% + ${shift}px) 22px, calc(100% + ${shift}px) 12px` : "";
        let labels = "";
        for (let number = Math.ceil(min / labelEvery) * labelEvery; number <= max; number += labelEvery) labels += `<span style="left:${(number - min) * unit}px">${escapeHtml(translateUi(label(number)))}</span>`;
        ticks.innerHTML = labels;
      }
      if (!force && Date.now() - state.user < 300) return;
      state.value = value;
      place(value);
    }
  };
}
