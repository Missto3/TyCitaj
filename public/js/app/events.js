// Event listeners that do not belong to one feature.
// Classic script: top-level names are shared by all files in js/. See docs/ARCHITECTURE.md.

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
