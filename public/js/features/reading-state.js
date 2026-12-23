// Whether the reading screen is open or just closing, and who waits for its end.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { readingScreen } from "../core/elements.js";

// Numbers of the reading that was just saved; the slip next to the shelf shows them once.
export let closingRewards = null;

export function setClosingRewards(value) {
  closingRewards = value;
}

// Others wait for the end of the closing animation (celebrations, the question about the book).
let closedWaiters = [];

export const isReadingClosing = () => readingClosing;

export const isReadingOpen = () => !readingScreen.hidden;

export function whenReadingClosed() {
  if (!readingClosing && readingScreen.hidden) return Promise.resolve();
  return new Promise((resolve) => closedWaiters.push(resolve));
}

export function readingClosed() {
  readingClosing = false;
  const waiters = closedWaiters;
  closedWaiters = [];
  waiters.forEach((resolve) => resolve());
}

// Closing reading mode: the mode shrinks into the open book, the book closes and returns to its place
// (the cover in "Práve čítam"); when that is not there, the book closes and disappears.
export let readingClosing = false;

export function setReadingClosing(value) {
  readingClosing = value;
}
