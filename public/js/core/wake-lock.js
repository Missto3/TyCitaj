// Keeps the screen on while reading.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { readingScreen } from "./elements.js";

let screenWakeLock = null;

export async function requestScreenWakeLock() {
  try {
    if (!("wakeLock" in navigator) || screenWakeLock || readingScreen.hidden) return;
    screenWakeLock = await navigator.wakeLock.request("screen");
    screenWakeLock.addEventListener("release", () => { screenWakeLock = null; });
  } catch {
    screenWakeLock = null;
  }
}

export function releaseScreenWakeLock() {
  if (screenWakeLock) screenWakeLock.release().catch(() => {});
  screenWakeLock = null;
}
