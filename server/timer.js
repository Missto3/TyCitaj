// Reading timer state kept with the account, so every device sees it.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const fs = require("node:fs/promises");
const path = require("node:path");
const { userLibraryFile } = require("./storage");

// ---- Stopky: stav sa drží pri účte, aby ich videli všetky zariadenia ----
// Server čas nepočíta, len uchová knihu, čas spustenia a nazbierané sekundy. Platí posledná zmena.
const timerStates = new Map();

function userTimerFile(email) {
  return path.join(path.dirname(userLibraryFile(email)), "timer.json");
}

function normalizeTimerState(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const startedAt = Number(input.startedAt);
  const startPage = Number.parseInt(input.startPage, 10);
  const updatedAt = Number(input.updatedAt);
  return {
    bookId: String(input.bookId || "").slice(0, 100),
    elapsed: Math.min(30 * 86400, Math.max(0, Math.round(Number(input.elapsed) || 0))),
    startedAt: Number.isFinite(startedAt) && startedAt > 0 ? Math.round(startedAt) : null,
    ...(Number.isInteger(startPage) && startPage >= 0 ? { startPage } : {}),
    // Hodiny zariadenia nesmú predbehnúť server, inak by jeho stav už nikto neprepísal.
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? Math.min(Math.round(updatedAt), Date.now() + 60000) : Date.now()
  };
}

async function readTimerState(email) {
  if (timerStates.has(email)) return timerStates.get(email);
  let state = null;
  try {
    state = normalizeTimerState(JSON.parse(await fs.readFile(userTimerFile(email), "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Stav stopiek sa nepodarilo načítať:", error.message);
  }
  timerStates.set(email, state);
  return state;
}

async function sendTimer(req, res, next) {
  try {
    res.json({ timer: await readTimerState(req.user.email), serverTime: Date.now() });
  } catch (error) {
    next(error);
  }
}

async function saveTimer(req, res, next) {
  try {
    const incoming = normalizeTimerState(req.body);
    if (!incoming) return res.status(400).json({ error: "Stav stopiek nemá očakávaný formát." });
    const current = await readTimerState(req.user.email);
    if (current && current.updatedAt > incoming.updatedAt) {
      return res.status(409).json({ timer: current, serverTime: Date.now() });
    }
    timerStates.set(req.user.email, incoming);
    const filePath = userTimerFile(req.user.email);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, `${JSON.stringify(incoming)}\n`, "utf8");
    res.json({ timer: incoming, serverTime: Date.now() });
  } catch (error) {
    next(error);
  }
}

module.exports = { readTimerState, saveTimer, sendTimer, timerStates, userTimerFile };
