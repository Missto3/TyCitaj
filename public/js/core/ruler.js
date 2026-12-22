// Finger-dragged ruler input (reading goal, end page).
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./dropdown.js"; // load order, see docs/ARCHITECTURE.md
import { escapeHtml } from "./dom.js";
import { translateUi } from "./i18n.js";

// Pravítko ťahané prstom (na PC kolieskom alebo myšou): hodnota je pod značkou v strede.
// unit = počet px na jednotku, snap = krok hodnoty. onInput beží počas ťahania, onCommit po zastavení.
export function createRuler(scroll, ticks, { unit, snap = 1, labelEvery = 10, label = String, onInput = null, onCommit = null }) {
  const state = { max: -1, value: 0, user: 0, silent: 0, timer: 0 };
  const place = (value) => {
    const target = value * unit;
    if (Math.abs(scroll.scrollLeft - target) > 1) {
      state.silent = Date.now();
      scroll.scrollLeft = target;
    }
  };
  scroll.addEventListener("scroll", () => {
    if (Date.now() - state.silent < 120) return;
    state.user = Date.now();
    const value = Math.min(state.max, Math.max(0, Math.round(scroll.scrollLeft / unit / snap) * snap));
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
    // Kým používateľ ťahá, pravítko sa samo neposúva (force to obíde).
    set(value, max, force = false) {
      if (state.max !== max) {
        state.max = max;
        ticks.style.width = `${max * unit + 2}px`;
        let labels = "";
        for (let number = 0; number <= max; number += labelEvery) labels += `<span style="left:${number * unit}px">${escapeHtml(translateUi(label(number)))}</span>`;
        ticks.innerHTML = labels;
      }
      if (!force && Date.now() - state.user < 300) return;
      state.value = value;
      place(value);
    }
  };
}
