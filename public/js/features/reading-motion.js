// Movement of the reading screen: it grows out of the cover and shrinks back (transform and opacity only).
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { readingScreen } from "../core/elements.js";

// Reading mode grows from a rectangle (the button or the open book) to the full screen, and back.
// It runs on transform and opacity only, so on the graphics chip and without repaints (clip-path and shadows stuttered on the phone):
// the screen shrinks into the rectangle and its content gets exactly the opposite transform, so it stands still and the screen only uncovers it.
function animateReadingRect(rect, duration, opening, hold) {
  const box = readingScreen.getBoundingClientRect();
  const vw = box.width || window.innerWidth;
  const vh = box.height || window.innerHeight;
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(vw, rect.right);
  const bottom = Math.min(vh, rect.bottom);
  const sx = Math.min(1, Math.max(24, right - left) / vw);
  const sy = Math.min(1, Math.max(24, bottom - top) / vh);
  const cx = (left + right) / 2 - vw / 2;
  const cy = (top + bottom) / 2 - vh / 2;
  const ease = (time) => time < .5 ? 4 * time * time * time : 1 - Math.pow(-2 * time + 2, 3) / 2;
  const steps = 32;
  const outer = [];
  const inner = [];
  for (let index = 0; index <= steps; index += 1) {
    const time = index / steps;
    const grown = opening ? ease(time) : 1 - ease(time);
    const kx = sx + (1 - sx) * grown;
    const ky = sy + (1 - sy) * grown;
    const tx = cx * (1 - grown);
    const ty = cy * (1 - grown);
    const opacity = opening ? Math.min(1, .2 + (time / .3) * .8) : time <= hold ? 1 : Math.max(0, 1 - (time - hold) / (1 - hold));
    outer.push({ transform: `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${kx.toFixed(5)}, ${ky.toFixed(5)})`, opacity, offset: time });
    inner.push({ transform: `scale(${(1 / kx).toFixed(5)}, ${(1 / ky).toFixed(5)}) translate(${(-tx).toFixed(2)}px, ${(-ty).toFixed(2)}px)`, offset: time });
  }
  const timing = { duration, easing: "linear", fill: opening ? "none" : "forwards" };
  // The app behind the screen dims slightly (depth), also through opacity only.
  const depth = document.createElement("div");
  depth.setAttribute("aria-hidden", "true");
  depth.style.cssText = "position:fixed;inset:0;z-index:69;pointer-events:none;background:rgba(0,0,0,.28);will-change:opacity;";
  document.body.append(depth);
  // On opening the dimming is gone again before the screen is full. The screen slows down at the end, so for the
  // last fifth of the time it stood almost full with a dark rim and round corners around it, and both vanished in
  // one frame: that was the blink at the end. Without the dimming the rim has the colour of the screen itself.
  const parts = [depth.animate(opening ? [{ opacity: 0 }, { opacity: 1, offset: .4 }, { opacity: 0, offset: .82 }, { opacity: 0 }] : [{ opacity: 1 }, { opacity: 0 }], { duration, easing: opening ? "linear" : "ease", fill: "forwards" })];
  const children = [...readingScreen.children];
  children.forEach((child) => {
    const childBox = child.getBoundingClientRect();
    child.style.transformOrigin = `${(vw / 2 - (childBox.left - box.left)).toFixed(1)}px ${(vh / 2 - (childBox.top - box.top)).toFixed(1)}px`;
    child.style.willChange = "transform";
    parts.push(child.animate(inner, timing));
  });
  readingScreen.style.overflow = "hidden";
  readingScreen.style.borderRadius = "28px";
  // The shadow would be cut off in the same frame as the corners, so only the closing screen has one.
  readingScreen.style.boxShadow = opening ? "" : "0 30px 90px rgba(0, 0, 0, .5)";
  readingScreen.style.willChange = "transform, opacity";
  const main = readingScreen.animate(outer, timing);
  let cleaned = false;
  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    parts.forEach((part) => part.cancel());
    depth.remove();
    children.forEach((child) => {
      child.style.transformOrigin = "";
      child.style.willChange = "";
    });
    ["overflow", "borderRadius", "boxShadow", "willChange"].forEach((name) => { readingScreen.style[name] = ""; });
  };
  // On closing, the clean-up comes after the animation is cancelled (the caller hides the screen first), otherwise the content would jump for a moment.
  main.addEventListener(opening ? "finish" : "cancel", clean);
  if (opening) main.addEventListener("cancel", clean);
  return main;
}

// With a running reading the screen opens from the pressed button and closes back into it as one piece: the whole
// screen grows and fades in from the button. (Uncovering it through a growing window, as the open book does, showed
// cut-outs of the screen flashing by, because a button is far smaller than a book.)
export function zoomReadingScreen(rect, duration, opening) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const originX = (Math.max(0, rect.left) + Math.min(vw, rect.right)) / 2;
  const originY = (Math.max(0, rect.top) + Math.min(vh, rect.bottom)) / 2;
  const small = { transform: "scale(.24)", opacity: 0, borderRadius: "90px" };
  const full = { transform: "scale(1)", opacity: 1, borderRadius: "0px" };
  const depth = document.createElement("div");
  depth.setAttribute("aria-hidden", "true");
  depth.style.cssText = "position:fixed;inset:0;z-index:69;pointer-events:none;background:rgba(0,0,0,.28);will-change:opacity;";
  document.body.append(depth);
  const fade = depth.animate(opening ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], { duration, easing: "ease", fill: "forwards" });
  readingScreen.style.transformOrigin = `${originX.toFixed(1)}px ${originY.toFixed(1)}px`;
  readingScreen.style.overflow = "hidden";
  readingScreen.style.willChange = "transform, opacity";
  const main = readingScreen.animate(
    opening ? [small, { opacity: 1, offset: .5 }, full] : [full, { opacity: 1, offset: .45 }, small],
    { duration, easing: opening ? "cubic-bezier(.2, .85, .25, 1)" : "cubic-bezier(.55, 0, .8, .35)", fill: opening ? "none" : "forwards" }
  );
  let cleaned = false;
  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    fade.cancel();
    depth.remove();
    ["transformOrigin", "overflow", "willChange"].forEach((name) => { readingScreen.style[name] = ""; });
  };
  // On closing, the clean-up comes after the animation is cancelled (the caller hides the screen first).
  main.addEventListener(opening ? "finish" : "cancel", clean);
  if (opening) main.addEventListener("cancel", clean);
  return main;
}

export function growReadingScreen(rect, radius, duration, after) {
  readingScreen.style.visibility = "";
  readingScreen.style.zIndex = "70";
  const grow = animateReadingRect(rect, duration, true, 0);
  const finish = () => {
    readingScreen.style.zIndex = "";
    if (after) after();
  };
  grow.onfinish = finish;
  grow.oncancel = finish;
}

// Closing mirrors opening. "hold" is the moment until which the screen stays opaque.
export function shrinkScreenTo(rect, radius, duration, hold) {
  return animateReadingRect(rect, duration, false, hold);
}

export function spreadRect(node) {
  const pageRect = node.querySelector(".b3-page").getBoundingClientRect();
  const insideRect = node.querySelector(".b3-inside").getBoundingClientRect();
  return {
    left: Math.min(pageRect.left, insideRect.left), right: Math.max(pageRect.right, insideRect.right),
    top: Math.min(pageRect.top, insideRect.top), bottom: Math.max(pageRect.bottom, insideRect.bottom)
  };
}
