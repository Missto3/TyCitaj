// Android app update check.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { confirmDialog } from "../core/elements.js";
import { askConfirm } from "../core/dialogs.js";

// Android app: version on the sign-in screen and in the profile, notice about a newer APK from GitHub Releases.
const appUpdateLaterKey = "tycitaj-app-update-later";

const appReleaseApi = "https://api.github.com/repos/Missto3/TyCitaj/releases/latest";

const appFallbackDownload = "https://github.com/Missto3/TyCitaj/releases/latest/download/tycitaj.apk";

let appUpdate = null;

function compareVersions(left, right) {
  const a = String(left).split(".").map((part) => Number.parseInt(part, 10) || 0);
  const b = String(right).split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] || 0) - (b[index] || 0);
    if (diff) return diff;
  }
  return 0;
}

function showAppVersion(current) {
  document.querySelectorAll(".app-version").forEach((box) => {
    box.hidden = false;
    box.querySelector(".app-version-text").textContent = `Android appka · verzia ${current}`;
    const button = box.querySelector("[data-app-update]");
    button.hidden = !appUpdate;
    if (appUpdate) button.textContent = `Stiahnuť verziu ${appUpdate.latest}`;
  });
}

function downloadAppUpdate() {
  const url = appUpdate ? appUpdate.url : appFallbackDownload;
  const bridge = window.TycitajAndroid;
  const opened = bridge && typeof bridge.openExternal === "function" ? bridge.openExternal(url) : null;
  Promise.resolve(opened).then((result) => { if (result === null) window.location.href = url; })
    .catch(() => { window.location.href = url; });
}

export async function checkAppUpdate() {
  const bridge = window.TycitajAndroid;
  if (!bridge || !bridge.isNative || typeof bridge.getAppInfo !== "function") return;
  let current = "";
  try {
    current = String((await bridge.getAppInfo()).version || "");
  } catch {
    return;
  }
  if (!current) return;
  showAppVersion(current);
  if (!navigator.onLine) return;
  let release;
  try {
    const response = await fetch(appReleaseApi, { cache: "no-store" });
    if (!response.ok) return;
    release = await response.json();
  } catch {
    return;
  }
  const latest = String(release.tag_name || "").replace(/^v/, "");
  if (!latest || compareVersions(latest, current) <= 0) return;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const asset = assets.find((item) => /^tycitaj-[\d.]+\.apk$/.test(item.name)) || assets.find((item) => item.name === "tycitaj.apk");
  appUpdate = { latest, current, url: asset ? asset.browser_download_url : appFallbackDownload };
  showAppVersion(current);
  let later = {};
  try {
    later = JSON.parse(localStorage.getItem(appUpdateLaterKey) || "{}") || {};
  } catch {
    later = {};
  }
  // "Later" holds for this version for 3 days; the button in the profile and on the sign-in screen stays.
  if (later.version === latest && Date.now() - Number(later.at) < 3 * 24 * 60 * 60 * 1000) return;
  if (confirmDialog.open) return;
  const download = await askConfirm({
    title: "Nová verzia aplikácie",
    message: `Je dostupná verzia ${latest}, máš ${current}. Nainštaluj ju cez pôvodnú appku; knižnica ostane zachovaná.`,
    confirmLabel: "Stiahnuť",
    cancelLabel: "Neskôr",
    tone: "primary"
  });
  if (download) downloadAppUpdate();
  else localStorage.setItem(appUpdateLaterKey, JSON.stringify({ version: latest, at: Date.now() }));
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupAppUpdate() {
  document.querySelectorAll("[data-app-update]").forEach((button) => button.addEventListener("click", downloadAppUpdate));
}
