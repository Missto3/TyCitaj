// Start-up: first calls and intervals.
// Classic script: top-level names are shared by all files in js/. See docs/ARCHITECTURE.md.

applyAppearance();

$("#demo-start").addEventListener("click", startDemo);

void registerServiceWorker();

setTimeout(() => { void checkAppUpdate(); }, 1500);

initializeAuth();

setInterval(() => { if (timer.startedAt) updateTimerDisplay(); }, 1000);
