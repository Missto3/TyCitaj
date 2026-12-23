// Slip with pages, pace and streak shown over the shelving of the book after a reading.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { burstConfetti } from "./celebration.js";
import { sessionSlipMarkup } from "./reading-rewards.js";

// The slip with the numbers stays long enough to be read. A finger held on the screen keeps it there, a tap goes on.
const SLIP_MS = 5200;

export function showSessionSlip(layer, rewards, leave) {
  const slip = document.createElement("div");
  slip.className = "session-slip";
  slip.setAttribute("role", "status");
  slip.innerHTML = sessionSlipMarkup(rewards);
  layer.removeAttribute("aria-hidden");
  layer.append(slip);
  slip.style.setProperty("--slip-time", `${SLIP_MS}ms`);
  void slip.offsetWidth;
  layer.classList.add("is-told");
  if (rewards.first) burstConfetti();
  let timeout = 0;
  let left = SLIP_MS;
  let since = 0;
  let pressed = 0;
  const run = () => {
    since = Date.now();
    timeout = setTimeout(end, left);
  };
  const press = () => {
    if (pressed) return;
    pressed = Date.now();
    clearTimeout(timeout);
    left = Math.max(900, left - (pressed - since));
    slip.classList.add("is-held");
  };
  const release = () => {
    if (!pressed) return;
    const short = Date.now() - pressed < 350;
    pressed = 0;
    slip.classList.remove("is-held");
    if (short) end();
    else run();
  };
  const key = (event) => {
    if (!["Enter", " ", "Escape"].includes(event.key)) return;
    event.preventDefault();
    end();
  };
  function end() {
    clearTimeout(timeout);
    window.removeEventListener("pointerup", release);
    window.removeEventListener("pointercancel", release);
    document.removeEventListener("keydown", key);
    layer.classList.remove("is-told");
    leave();
  }
  layer.addEventListener("pointerdown", press);
  layer.addEventListener("contextmenu", (event) => event.preventDefault());
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  document.addEventListener("keydown", key);
  run();
}
