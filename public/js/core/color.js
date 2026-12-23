// Colour arithmetic: hex to hue, saturation and lightness, and back.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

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
