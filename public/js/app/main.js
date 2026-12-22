// Start-up: first calls and intervals.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./events.js"; // load order, see docs/ARCHITECTURE.md
import { $ } from "../core/dom.js";
import { timer } from "../core/state.js";
import { applyAppearance } from "../core/appearance.js";
import { registerServiceWorker } from "../core/offline-queue.js";
import { initializeAuth } from "../features/account.js";
import { updateTimerDisplay } from "../features/reading-timer.js";
import { checkAppUpdate } from "../features/app-update.js";
import { startDemo } from "../features/demo.js";

applyAppearance();

$("#demo-start").addEventListener("click", startDemo);

void registerServiceWorker();

setTimeout(() => { void checkAppUpdate(); }, 1500);

initializeAuth();

setInterval(() => { if (timer.startedAt) updateTimerDisplay(); }, 1000);
