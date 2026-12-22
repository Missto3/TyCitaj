// Resting: nobody has touched the app for a while, so decorative motion stops and background checks slow down.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

// A phone that lies next to a book, or is held without a touch, should not keep drawing 60 frames a second
// for a pulsing dot or twinkling lights: that is what drains the battery. A touch brings the motion back.
const REST_AFTER = 20000;

let lastTouch = 0;

let restTimer = 0;

// Milliseconds since the last touch, key or wheel.
export function restingFor() {
  return Date.now() - lastTouch;
}

function wake() {
  lastTouch = Date.now();
  if (document.body.classList.contains("is-resting")) document.body.classList.remove("is-resting");
  clearTimeout(restTimer);
  restTimer = setTimeout(() => document.body.classList.add("is-resting"), REST_AFTER);
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupRest() {
  ["pointerdown", "keydown", "wheel"].forEach((name) => document.addEventListener(name, wake, { passive: true, capture: true }));
  document.addEventListener("visibilitychange", wake);
  wake();
}
