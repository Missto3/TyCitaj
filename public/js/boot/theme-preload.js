// Runs in <head> before the first paint: sets light or dark mode and the cached theme colours, so the page does not flash.
// Vzhľad sa nastaví ešte pred vykreslením, aby stránka pri načítaní nepreblikla.
(function () {
  try {
    var mode = localStorage.getItem("tycitaj-mode") || "auto";
    var theme = localStorage.getItem("tycitaj-theme") || "forest";
    // Themes that are always dark (the list in js/core/appearance.js, "force").
    var dark = theme === "library" || theme === "midnight" || mode === "dark" || (mode !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.mode = dark ? "dark" : "light";
    document.documentElement.lang = localStorage.getItem("tycitaj-lang") === "en" ? "en" : "sk";
    var cached = JSON.parse(localStorage.getItem("tycitaj-theme-css") || "null");
    if (cached && cached.css && String(cached.key).indexOf(theme + "|" + (dark ? "dark" : "light") + "|") === 0) {
      var style = document.createElement("style");
      style.id = "theme-override";
      style.textContent = cached.css;
      document.head.appendChild(style);
    }
  } catch (error) { /* bez uloženého vzhľadu ostane základný */ }
})();
