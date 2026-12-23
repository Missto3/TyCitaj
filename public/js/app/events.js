// Event listeners that do not belong to one feature.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { render } from "../core/actions.js";
import { $ } from "../core/dom.js";
import { closeShelfFilterPanels } from "../features/shelf-chips.js";

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupEvents() {
  $("#search").addEventListener("input", render);

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".shelf-filter-area")) closeShelfFilterPanels();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeShelfFilterPanels();
  });

  // The phone keyboard must not cover an open dialog: it moves above it.
  if (window.visualViewport) {
    const syncKeyboardInset = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop));
      document.documentElement.style.setProperty("--kb", `${inset}px`);
      document.documentElement.classList.toggle("kb-open", inset > 80);
    };
    window.visualViewport.addEventListener("resize", syncKeyboardInset);
    window.visualViewport.addEventListener("scroll", syncKeyboardInset);
  }
}
