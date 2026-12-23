// Look of a book spine (colour, label) and the colours of the library room.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { hexToHsl, hslToHex } from "../core/color.js";
import { escapeHtml } from "../core/dom.js";
import { COVER_PALETTE, coverColorKey, coverColors, coverTone, loadCoverColor } from "./cover-color.js";

export function spineHash(text) {
  let hash = 2166136261;
  for (const char of String(text)) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return hash >>> 0;
}

export function spineCoverStyle(book) {
  const cover = book.cover ? String(book.cover) : "";
  const hash = spineHash(`${book.id}${book.title}`);
  const key = cover ? coverColorKey(cover) : "";
  const color = key ? coverColors[key] : null;
  // Base under the cover (and the colour of a book without a cover): a tone from the palette, otherwise a fixed tone by title.
  if (cover && !(color && color.e)) loadCoverColor(cover);
  // The spine has the colour of the left edge of the cover (like a real book); only the lightness is kept in a readable range.
  // No colour known: a tone from the palette, for a book without a cover a fixed tone by title.
  let hue = 0;
  let saturation = 0;
  let lightness = 0;
  if (color && color.e) {
    [hue, saturation, lightness] = hexToHsl(color.e);
    saturation = Math.min(saturation, 0.72);
    lightness = Math.max(0.24, Math.min(0.68, lightness));
  } else {
    const tone = color ? coverTone(color) : COVER_PALETTE[hash % (COVER_PALETTE.length - 1)];
    hue = tone.hue;
    saturation = tone.saturation;
    lightness = 0.36 + (hash % 5) * 0.02;
  }
  const lightSpine = lightness > 0.56;
  const base = hslToHex(hue, saturation, lightness);
  const dark = hslToHex(hue, saturation * 0.95, Math.max(0.12, lightness - 0.13));
  const ink = lightSpine ? hslToHex(hue, Math.min(0.5, saturation), 0.14) : "#fffaf2";
  const accent = lightSpine ? hslToHex(hue, Math.min(0.5, saturation), 0.3) : hslToHex(hue, Math.min(0.6, saturation * 0.85), 0.82);
  const url = cover ? `;--spine-cover:url(&quot;${escapeHtml(cover.replace(/["'\\\r\n()]/g, (char) => encodeURIComponent(char)))}&quot;)` : "";
  return { hash, base, dark, hue: saturation < 0.12 ? 380 : hue, css: `--spine-base:${base};--spine-dark:${dark};--spine-accent:${accent};--spine-ink:${ink}${url}` };
}

// Spine: the left edge of the front cover stretched to the spine width (real books have the spine in the colour of the cover edge).
export function spineLabel(book, width) {
  return `<span class="spine-strip" style="--strip:${(width / 4).toFixed(2)}" aria-hidden="true"></span><span class="spine-face"><span class="spine-title">${escapeHtml(book.title)}</span><span class="spine-author">${escapeHtml((book.author || "").split(/[,;]/)[0])}</span></span>`;
}

export const SHELF_ROOM_COLORS = { oak: "#3a2a1c", walnut: "#241710", white: "#e9e2d4", black: "#1d1d1f", pine: "#3d2f1a", cherry: "#2c1510", grey: "#262523", sage: "#1f2b22", navy: "#131a27", rose: "#35201f", birch: "#3a3020", mahogany: "#1f0e0b", teal: "#10262a", mustard: "#33270f" };

export const SHELF_LIGHT_ROOMS = ["white"];
