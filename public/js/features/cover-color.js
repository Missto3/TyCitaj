// Colour picked from a book cover.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { escapeHtml } from "../core/dom.js";
import { readingScreen } from "../core/elements.js";
import { books, demoMode, timer } from "../core/state.js";
import { hslToHex } from "../core/appearance.js";
import { shelfSpineView } from "./shelf-3d.js";
import { applyReadingScreenColor, coverTone } from "./reading-screen.js";
import { renderNowReading } from "./now-reading.js";
import { render } from "../app/render.js";

// ---- Cover colour: the "Práve čítam" card takes the main colour of the current book's cover ----
// Stored colours are hue and saturation only; the dark shades for the card are computed at render time.
export let coverColors;

const coverColorFailed = new Set();

const coverColorPending = new Set();

export function coverColorKey(url) {
  return url.startsWith("data:") ? `data:${url.length}:${url.slice(-64)}` : url;
}

function pickCoverColor(data) {
  // Hues in 24 buckets weighted by saturation; very light and very dark points hardly count.
  const buckets = Array.from({ length: 24 }, () => ({ weight: 0, saturation: 0 }));
  let saturated = 0;
  let hueX = 0;
  let hueY = 0;
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] < 128) continue;
    const red = data[index] / 255;
    const green = data[index + 1] / 255;
    const blue = data[index + 2] / 255;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const lightness = (max + min) / 2;
    const chroma = max - min;
    count += 1;
    if (chroma < 0.08 || lightness < 0.1 || lightness > 0.92) continue;
    const saturation = chroma / (1 - Math.abs(2 * lightness - 1));
    const hue = (max === red ? ((green - blue) / chroma + 6) % 6 : max === green ? (blue - red) / chroma + 2 : (red - green) / chroma + 4) * 60;
    // Weight mostly by area; vivid details (lettering) must not beat a large area.
    const weight = (0.25 + Math.min(chroma, 0.35)) * (1 - Math.abs(lightness - 0.5));
    const bucket = buckets[Math.floor(hue / 15) % 24];
    bucket.weight += weight;
    bucket.saturation += saturation * weight;
    saturated += weight;
    hueX += Math.cos(hue * Math.PI / 180) * weight;
    hueY += Math.sin(hue * Math.PI / 180) * weight;
  }
  if (!count) return null;
  // An almost black-and-white cover: a neutral dark with a slight tint.
  if (saturated / count < 0.03) {
    return { h: Math.round(((Math.atan2(hueY, hueX) * 180 / Math.PI) + 360) % 360), s: 0.08 };
  }
  let best = 0;
  buckets.forEach((bucket, index) => {
    const around = bucket.weight + 0.5 * (buckets[(index + 23) % 24].weight + buckets[(index + 1) % 24].weight);
    const bestAround = buckets[best].weight + 0.5 * (buckets[(best + 23) % 24].weight + buckets[(best + 1) % 24].weight);
    if (around > bestAround) best = index;
  });
  const bucket = buckets[best];
  return { h: best * 15 + 7, s: Math.round((bucket.saturation / Math.max(bucket.weight, 0.0001)) * 100) / 100 };
}

function rememberCoverColor(key, color) {
  coverColorPending.delete(key);
  if (!color) {
    // The cover server did not allow reading (CORS) or the picture did not load: the card stays in the theme colour.
    coverColorFailed.add(key);
    return;
  }
  coverColors[key] = color;
  const keys = Object.keys(coverColors);
  if (keys.length > 700) keys.slice(0, keys.length - 700).forEach((old) => { delete coverColors[old]; });
  try { localStorage.setItem("tycitaj-cover-colors", JSON.stringify(coverColors)); } catch { /* storage is full: the colour is worked out again */ }
  renderNowReading();
  if (!readingScreen.hidden) applyReadingScreenColor(books.find((item) => item.id === timer.bookId));
  // Shelf with spines: redrawn once after the colours are known, not after every cover.
  if (shelfSpineView()) {
    clearTimeout(rememberCoverColor.spineTimer);
    rememberCoverColor.spineTimer = setTimeout(render, 250);
  }
}

export function loadCoverColor(url) {
  const key = coverColorKey(url);
  // Older stored colours have no edge colour (e); those are loaded again.
  if ((coverColors[key] && coverColors[key].e) || coverColorFailed.has(key) || coverColorPending.has(key)) return;
  coverColorPending.add(key);
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.decoding = "async";
  image.onload = () => {
    let color = null;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 24;
      canvas.height = 36;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0, 24, 36);
      const pixels = context.getImageData(0, 0, 24, 36).data;
      color = pickCoverColor(pixels);
      // Colour of the left edge of the cover: real books have their spine in exactly that colour.
      if (color) {
        const sums = [0, 0, 0];
        for (let y = 0; y < 36; y += 1) {
          for (let x = 0; x < 3; x += 1) {
            const offset = (y * 24 + x) * 4;
            for (let channel = 0; channel < 3; channel += 1) sums[channel] += pixels[offset + channel];
          }
        }
        color.e = sums.map((sum) => Math.round(sum / 108).toString(16).padStart(2, "0")).join("");
      }
    } catch {
      color = null;
    }
    rememberCoverColor(key, color);
  };
  // A foreign server does not allow reading the colour (CORS): the cover is loaded once through our copy on the server.
  let viaServer = false;
  image.onerror = () => {
    if (!viaServer && !demoMode && /^https:\/\/([^/]+\.)?(mrtns\.sk|databazeknih\.cz)\//.test(url)) {
      viaServer = true;
      image.src = `/api/cover-local?url=${encodeURIComponent(url)}`;
      return;
    }
    rememberCoverColor(key, null);
  };
  image.src = url;
}

export function coverHeroStyle(book) {
  if (!book.cover) return "";
  const url = String(book.cover).replace(/["'\\\r\n()]/g, (char) => encodeURIComponent(char));
  const color = coverColors[coverColorKey(book.cover)];
  if (!color) loadCoverColor(book.cover);
  const vars = [`--cover-url:url(&quot;${escapeHtml(url)}&quot;)`];
  if (color) {
    const { hue, saturation } = coverTone(color);
    vars.push(`--cover-deep:${hslToHex(hue, saturation * 0.85, 0.17)}`, `--cover-mid:${hslToHex((hue + 354) % 360, saturation, 0.29)}`);
  }
  return ` style="${vars.join(";")}"`;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupCoverColor() {
  coverColors = (() => {
    try { return JSON.parse(localStorage.getItem("tycitaj-cover-colors") || "{}") || {}; } catch { return {}; }
  })();
}
