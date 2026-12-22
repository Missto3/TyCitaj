// Light and dark mode and colour themes computed from the design tokens.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $, escapeHtml } from "./dom.js";
import { uiLanguage } from "./i18n.js";
import { demoMode } from "./state.js";
import { syncSystemBars } from "./android-bridge.js";

// ---- Appearance: dark mode and the colour themes are computed from one base palette ----
// Colours in CSS are variables with the role in the name: --b-* background, --t-* text, --l-* line, --s-* shadow.
const THEMES = [
  // darkHue: hue of the dark "paper" (background, cards, grey texts and lines), so that dark mode is not brown in every theme.
  { id: "forest", name: "Les", hue: null, sat: 1, darkHue: 140 },
  { id: "ocean", name: "Oceán", hue: 212, sat: 1.9, darkHue: 214 },
  { id: "rose", name: "Ruža", hue: 342, sat: 2.5, darkHue: 336 },
  { id: "lavender", name: "Levanduľa", hue: 266, sat: 1.8, darkHue: 262 },
  { id: "terracotta", name: "Terakota", hue: 16, sat: 2.6, darkHue: 18 },
  { id: "teal", name: "Tyrkys", hue: 180, sat: 2.2, darkHue: 184 },
  { id: "amber", name: "Jantár", hue: 38, sat: 3, darkHue: 40 },
  { id: "plum", name: "Slivka", hue: 304, sat: 1.9, darkHue: 300 },
  { id: "graphite", name: "Grafit", hue: 218, sat: 0.45, darkHue: 220 },
  // Themes of another character, not only another hue: a dark room with light buttons, like the 3D shelf has.
  // force: the theme is always dark. paper: how strongly the dark background is coloured (wood, night sky).
  // button: the colour of what is pressed and chosen ([saturation, lightness]); the text on it turns dark.
  { id: "library", name: "Knižnica", hue: 36, sat: 1, darkHue: 27, force: "dark", paper: 0.3, button: [0.62, 0.89] },
  { id: "midnight", name: "Polnoc", hue: 43, sat: 1, darkHue: 224, force: "dark", paper: 0.3, button: [0.72, 0.72] }
];

function currentTheme() {
  return THEMES.find((item) => item.id === localStorage.getItem("tycitaj-theme")) || THEMES[0];
}

// Colours of the night reading mode; they go through the same hue change as the rest of the theme.
const DIM_COLORS = ["9dbb98", "1d211c", "353b32", "262b24", "3b4137", "a5a99b"];

// The design tokens are the custom properties of :root in css/tokens.css.
let tokenSheet;
let themeTokens;

export function hexToHsl(hex) {
  const red = Number.parseInt(hex.slice(0, 2), 16) / 255;
  const green = Number.parseInt(hex.slice(2, 4), 16) / 255;
  const blue = Number.parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const chroma = max - min;
  if (!chroma) return [0, 0, lightness, 0];
  const saturation = chroma / (1 - Math.abs(2 * lightness - 1));
  const hue = max === red ? ((green - blue) / chroma + 6) % 6 : max === green ? (blue - red) / chroma + 2 : (red - green) / chroma + 4;
  return [hue * 60, saturation, lightness, chroma];
}

export function hslToHex(hue, saturation, lightness) {
  const amount = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset) => {
    const k = (offset + hue / 30) % 12;
    const value = lightness - amount * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

function themeColor(token, dark, theme) {
  const role = token[2];
  const hex = token.slice(4);
  let [hue, saturation, lightness, chroma] = hexToHsl(hex);
  // A theme changes only the green family of colours; cream, gold and red tones stay.
  const accent = chroma > 0.015 && hue >= 70 && hue <= 175;
  let paper = false;
  if (theme.hue !== null && accent) {
    hue = (theme.hue + (hue - 128) * 0.4 + 360) % 360;
    saturation = Math.min(1, saturation * theme.sat);
  } else if (dark && chroma > 0.015 && chroma < 0.1 && hue >= 25 && hue < 70) {
    // In dark mode the warm neutral tones (paper, cards, grey texts) get a tint of the theme; gold and warning tones stay.
    hue = theme.darkHue;
    paper = true;
  }
  if (dark && theme.button) {
    const light = lightness;
    // A theme with light buttons: what is filled with the accent (buttons, the pill of the menu, chosen options) is
    // light, the white text on it turns into dark ink, and the steps of a scale stay in order from dark to light.
    if (accent && role === "b" && light <= 0.45) return `${hslToHex(theme.hue, theme.button[0], theme.button[1])}${hex.slice(6)}`;
    if (accent && role === "b" && light <= 0.6) return `${hslToHex(theme.hue, theme.button[0] * 0.8, theme.button[1] * 0.72)}${hex.slice(6)}`;
    if (role === "t" && chroma < 0.015 && light > 0.93) return `${hslToHex(theme.darkHue, 0.35, 0.13)}${hex.slice(6)}`;
  }
  if (dark) {
    const light = lightness;
    if (role === "b") {
      if (light >= 0.955) { lightness = 0.15 + (light - 0.955) * 0.5; saturation = Math.min(saturation * 0.3, 0.09); }
      else if (light >= 0.92) { lightness = 0.1 + (light - 0.92) * 0.6; saturation = Math.min(saturation * 0.3, 0.09); }
      else if (light > 0.45) { lightness = 0.215 + (0.92 - light) * 0.53; saturation *= light > 0.75 ? 0.5 : 0.85; }
    } else if (role === "t" || role === "g") {
      if (light < 0.62) { lightness = 0.92 - light * 0.42; saturation = Math.min(saturation, 0.55); }
    } else if (role === "l") {
      if (light >= 0.6) { lightness = 0.2 + (1 - light) * 0.5; saturation *= 0.4; }
      else if (light < 0.25) lightness = 0.9 - light * 0.45;
    }
    // The dark background of such a theme has a colour of its own (wood, night sky), not a grey with a tint.
    if (theme.paper && (paper || chroma <= 0.015) && (role === "b" || role === "l") && light >= 0.6 && hex.length === 6) {
      hue = theme.darkHue;
      saturation = role === "b" ? theme.paper : theme.paper * 0.7;
    }
    if (role === "s") {
      if (light > 0.5) return "#00000000";
      // A soft shadow that gives depth on a light page cannot be seen on a dark one: there it is black and about three times stronger.
      if (hex.length === 8) return `#000000${Math.min(190, Math.round(Number.parseInt(hex.slice(6), 16) * 2.8)).toString(16).padStart(2, "0")}`;
      lightness *= 0.3;
    }
  }
  return `${hslToHex(hue, saturation, lightness)}${hex.slice(6)}`;
}

export function isDarkMode() {
  const forced = currentTheme().force;
  if (forced) return forced === "dark";
  const mode = localStorage.getItem("tycitaj-mode") || "auto";
  return mode === "dark" || (mode !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

export function applyAppearance() {
  const dark = isDarkMode();
  const mode = localStorage.getItem("tycitaj-mode") || "auto";
  const theme = currentTheme();
  const css = dark || theme.hue !== null ?
    `:root{color-scheme:${dark ? "dark" : "light"};${themeTokens.map((token) => `${token}:${themeColor(token, dark, theme)}`).join(";")};${DIM_COLORS.map((hex) => `--dim-${hex}:${themeColor(`--b-${hex}`, false, theme)}`).join(";")}}` : "";
  let style = $("#theme-override");
  if (!style) {
    style = document.createElement("style");
    style.id = "theme-override";
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
  document.documentElement.dataset.mode = dark ? "dark" : "light";
  document.documentElement.dataset.theme = theme.id;
  try {
    localStorage.setItem("tycitaj-theme-css", JSON.stringify({ key: `${theme.id}|${dark ? "dark" : "light"}|`, css }));
  } catch { /* storage is full: the appearance is computed again at the next start */ }
  // Android: the strip under the system bar at the top gets the theme background colour (older APKs do not have this).
  window.tycitajThemeBars = { color: themeColor("--b-f5f2eb", dark, theme), dark };
  syncSystemBars();
  document.querySelectorAll("[data-mode-choice]").forEach((button) => {
    button.setAttribute("aria-checked", String(button.dataset.modeChoice === (theme.force || (["light", "dark"].includes(mode) ? mode : "auto"))));
    // A theme that is always dark leaves nothing to choose here.
    button.disabled = Boolean(theme.force);
  });
  $("#mode-note").textContent = theme.force ? "Táto téma je vždy tmavá." : "Svetlý, tmavý alebo podľa nastavenia zariadenia.";
  document.querySelectorAll("[data-lang]").forEach((button) => {
    button.setAttribute("aria-checked", String(button.dataset.lang === uiLanguage));
  });
  $("#theme-swatches").innerHTML = THEMES.map((item) =>
    `<button class="theme-swatch" type="button" role="radio" data-theme-choice="${item.id}" aria-checked="${item.id === theme.id}" aria-label="${escapeHtml(item.name)}" title="${escapeHtml(item.name)}"><span style="background:linear-gradient(135deg, ${themeColor("--b-49624d", item.force === "dark", item)} 0 55%, ${themeColor(item.force === "dark" ? "--b-f5f2eb" : "--b-e2ebdd", item.force === "dark", item)} 55%)"></span></button>`
  ).join("");
  $("#theme-name").textContent = theme.name;
  const screen = $("#reading-screen");
  if (screen && !screen.hidden && dark) screen.classList.add("is-dim");
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupAppearance() {
  tokenSheet = [...document.styleSheets].find((sheet) => sheet.href && new URL(sheet.href).pathname === "/css/tokens.css");
  themeTokens = tokenSheet ? [...tokenSheet.cssRules[0].style].filter((name) => /^--[btlsg]-[0-9a-f]{6,8}$/.test(name)) : [];

  document.addEventListener("click", (event) => {

    const modeChoice = event.target.closest("[data-mode-choice]");
    const themeChoice = event.target.closest("[data-theme-choice]");
    const langChoice = event.target.closest("[data-lang]");
    if (modeChoice) {
      localStorage.setItem("tycitaj-mode", modeChoice.dataset.modeChoice);
      applyAppearance();
    } else if (themeChoice) {
      localStorage.setItem("tycitaj-theme", themeChoice.dataset.themeChoice);
      applyAppearance();
    } else if (langChoice && langChoice.dataset.lang !== uiLanguage) {
      localStorage.setItem("tycitaj-lang", langChoice.dataset.lang);
      // The translation rewrites the texts in place, so a change of language needs a reload. The place the reader is
      // at is kept for it (resumeAfterReload in app/navigation.js): the tab, the open profile and how far it is scrolled.
      const tab = document.querySelector(".nav button.active");
      const profile = $("#profile-dialog");
      if (!$("#app-shell").hidden) {
        sessionStorage.setItem("tycitaj-resume", JSON.stringify({
          view: tab ? tab.dataset.view : "", profile: profile.open, scroll: profile.open ? profile.querySelector(".profile-content").scrollTop : 0, demo: demoMode
        }));
      }
      window.location.reload();
    }
  });

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyAppearance);
}
