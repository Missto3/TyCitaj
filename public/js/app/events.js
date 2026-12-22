// Event listeners that do not belong to one feature.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./navigation.js"; // load order, see docs/ARCHITECTURE.md
import { $ } from "../core/dom.js";
import { closeShelfFilterPanels } from "../features/shelves.js";
import { render } from "./render.js";

$("#search").addEventListener("input", render);

document.addEventListener("click", (event) => {
  if (!event.target.closest(".shelf-filter-area")) closeShelfFilterPanels();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeShelfFilterPanels();
});

// Klávesnica na telefóne nesmie zakryť otvorené okno: posunie sa nad ňu.
if (window.visualViewport) {
  const syncKeyboardInset = () => {
    const inset = Math.max(0, Math.round(window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop));
    document.documentElement.style.setProperty("--kb", `${inset}px`);
    document.documentElement.classList.toggle("kb-open", inset > 80);
  };
  window.visualViewport.addEventListener("resize", syncKeyboardInset);
  window.visualViewport.addEventListener("scroll", syncKeyboardInset);
}
