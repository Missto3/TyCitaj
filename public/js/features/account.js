// Sign-in, account profile, nickname and the reader's own photo.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "../core/dom.js";
import { profileDialog } from "../core/elements.js";
import {
  currentAccount, demoMode, offlineStorageAvailable, offlineStore, setBooks, setCurrentAccount, setCustomShelves,
  setShelvesLoaded
} from "../core/state.js";
import { showToast } from "../core/toast.js";
import {
  cacheOfflineValue, getPendingChanges, offlineCacheKey, readOfflineBooks, readOfflineCache, renderSyncBanner,
  syncPendingChanges, updateSyncStatus
} from "../core/offline-queue.js";
import {
  commitLocalLibrary, driveMode, driveSync, localLibrary, openDriveLibrary, readLocalLibrary, setDriveMode, setDriveToken,
  setLocalLibrary
} from "../core/drive-sync.js";
import { api } from "../core/api.js";
import { pollMartinusJob } from "./catalog-sync.js";
import { setBrandSources, setShopLookup } from "./ratings.js";
import { openPendingSharedList, scheduleShareRefresh, syncFollowedShelves } from "./shelf-sharing.js";
import { applyNativeTimerEvents, pullTimer, restoreTimer, runPendingTimerAction, setTimerActionsReady } from "./reading-timer.js";
import { loadBooks, render, renderPendingView } from "../app/render.js";

function showAuthScreen(message, detail, configured, canRetry = false, landing = false) {
  $("#app-shell").hidden = true;
  $("#auth-screen").hidden = false;
  $("#auth-screen").classList.toggle("is-landing", landing);
  $("#demo-start").hidden = !landing;
  $("#auth-message").textContent = message;
  $("#auth-help").textContent = detail;
  $("#google-login").hidden = !configured;
  $("#google-login-disabled").hidden = configured || canRetry;
  $("#auth-retry").hidden = !canRetry;
}

function applyAccountProfile(user) {
  setCurrentAccount({
    email: String(user.email || "").trim().toLowerCase(),
    name: user.name || "Čitateľ",
    picture: user.picture || ""
  });
  $("#profile-email").textContent = currentAccount.email;
  renderAccountName();
}

// The picture in the menu and in the profile: the reader's own photo, otherwise the one from the Google account.
function renderAccountPhoto() {
  const own = accountPhoto();
  const picture = own || currentAccount.picture;
  [["#account-avatar", "#account-avatar-placeholder"], ["#profile-avatar", "#profile-avatar-placeholder"]]
    .forEach(([imageSelector, placeholderSelector]) => {
      const image = $(imageSelector);
      // The placeholder is an <svg>: it has no "hidden" property, so the attribute is set (a style rule hides it).
      const placeholder = $(placeholderSelector);
      image.onerror = null;
      if (picture) {
        image.hidden = false;
        placeholder.toggleAttribute("hidden", true);
        image.onerror = () => {
          image.hidden = true;
          placeholder.toggleAttribute("hidden", false);
          image.onerror = null;
        };
        if (image.getAttribute("src") !== picture) image.src = picture;
      } else {
        image.hidden = true;
        image.removeAttribute("src");
        placeholder.toggleAttribute("hidden", false);
      }
    });
  $("#profile-photo-remove").hidden = !own;
}

// The reader's own photo is a small picture (192 px) kept like the nickname: in the library on Google Drive, so every
// device has it, with a copy in this device. In the demo it lives only until the page is closed.
function photoKey() {
  return `tycitaj-photo:${currentAccount ? currentAccount.email : ""}`;
}

function accountPhoto() {
  if (!currentAccount) return "";
  if (demoMode) return demoPhoto;
  const synced = localLibrary && localLibrary.profile;
  if (synced && typeof synced.photo === "string") return synced.photo;
  return localStorage.getItem(photoKey()) || "";
}

async function saveAccountPhoto(photo) {
  if (!currentAccount) return;
  if (demoMode) demoPhoto = photo;
  else {
    try {
      if (photo) localStorage.setItem(photoKey(), photo);
      else localStorage.removeItem(photoKey());
    } catch { /* storage is full: the photo still goes to the library below */ }
    if (driveMode && localLibrary) {
      localLibrary.profile = { ...(localLibrary.profile || {}), nickname: accountNickname(), photo, updatedAt: new Date().toISOString() };
      await commitLocalLibrary();
    }
  }
  renderAccountPhoto();
}

// Cuts the middle square out of the chosen picture and makes it 192 px, so it is a few kilobytes whatever was chosen.
function readPhotoFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      if (!side) return reject(new Error("empty picture"));
      const canvas = document.createElement("canvas");
      canvas.width = 192;
      canvas.height = 192;
      canvas.getContext("2d").drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
      resolve(canvas.toDataURL("image/jpeg", 0.84));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("not a picture"));
    };
    image.src = url;
  });
}

// Display name: the nickname the user chose, otherwise the name from the Google account.
// In Google Drive mode the nickname is in the library (valid on all devices), a copy is in localStorage.
function nicknameKey() {
  return `tycitaj-nickname:${currentAccount ? currentAccount.email : ""}`;
}

function accountNickname() {
  if (!currentAccount) return "";
  const synced = localLibrary && localLibrary.profile;
  if (synced && typeof synced.nickname === "string") return synced.nickname;
  return localStorage.getItem(nicknameKey()) || "";
}

function googleFirstName() {
  return String(currentAccount ? currentAccount.name : "").trim().split(/\s+/)[0];
}

// Name shown with a shared shelf: the whole nickname, otherwise the first name from the Google account.
export function shareOwnerName() {
  return accountNickname() || googleFirstName();
}

export function renderAccountName() {
  if (!currentAccount) return;
  const nickname = accountNickname();
  if (nickname) localStorage.setItem(nicknameKey(), nickname);
  else localStorage.removeItem(nicknameKey());
  $("#profile-name").textContent = nickname || currentAccount.name;
  // The photo is stored with the nickname, so it is drawn whenever the name is: after sign-in and after the library loads.
  renderAccountPhoto();
  const greeting = nickname || googleFirstName();
  $("#welcome-heading").textContent = greeting ? `Vitaj späť, ${greeting}.` : "Vitaj späť.";
}

async function saveNickname(value) {
  if (!currentAccount) return;
  const nickname = String(value || "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (nickname === accountNickname()) return;
  if (nickname) localStorage.setItem(nicknameKey(), nickname);
  else localStorage.removeItem(nicknameKey());
  if (driveMode && localLibrary && !demoMode) {
    localLibrary.profile = { ...(localLibrary.profile || {}), nickname, updatedAt: new Date().toISOString() };
    await commitLocalLibrary();
  }
  renderAccountName();
  // Shared shelves that show the name are published again with the new name.
  scheduleShareRefresh();
}

async function showOfflineAccount(cause) {
  if (!offlineStorageAvailable) return false;
  try {
    const savedAccount = currentAccount || await readOfflineCache("lastAccount");
    if (!savedAccount || !savedAccount.email) return false;
    const savedLibrary = savedAccount.drive ? await readLocalLibrary(savedAccount.email) : null;
    const cachedBooks = savedLibrary ? savedLibrary.books : await readOfflineBooks(savedAccount.email);
    if (!cachedBooks) return false;
    applyAccountProfile(savedAccount);
    if (savedLibrary) {
      setDriveMode(true);
      setLocalLibrary(savedLibrary);
      setCustomShelves(savedLibrary.shelves);
      setShelvesLoaded(true);
      renderAccountName();
    }
    setBooks(cachedBooks);
    render();
    restoreTimer();
    $("#app-shell").hidden = false;
    $("#auth-screen").hidden = true;
    await updateSyncStatus();
    if (cause) console.warn("Using the saved TyCitaj library because the server is unavailable:", cause.message);
    return true;
  } catch (error) {
    console.error("Offline library could not be restored:", error);
    return false;
  }
}

export async function initializeAuth() {
  const params = new URLSearchParams(window.location.search);
  const authError = params.get("auth");
  const nativeAuthError = sessionStorage.getItem("tycitaj-native-login-error");
  if (authError) history.replaceState(null, "", window.location.pathname);
  const messages = {
    cancelled: "Prihlásenie cez Google bolo zrušené.",
    failed: "Prihlásenie sa nepodarilo. Skús to znova.",
    "not-allowed": "Tento Google účet nemá povolený prístup do knižnice."
  };

  try {
    const status = await api("/api/auth/status");
    if (status.configured && status.baseUrl && window.location.origin !== status.baseUrl) {
      const canonicalUrl = new URL(`${window.location.pathname}${window.location.search}${window.location.hash}`, status.baseUrl);
      window.location.replace(canonicalUrl);
      return;
    }
    if (!status.configured) {
      showAuthScreen(
        "Google prihlásenie ešte nie je nastavené.",
        "Doplň GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_ALLOWED_EMAIL a APP_BASE_URL do súboru .env podľa README.md a reštartuj aplikáciu.",
        false
      );
      return;
    }
    if (status.authenticated) sessionStorage.removeItem("tycitaj-native-login-error");
    if (!status.authenticated) {
      setCurrentAccount(null);
      showAuthScreen(
        messages[authError] || "Prihlás sa Google účtom, ktorý má prístup do tejto knižnice.",
        nativeAuthError || "Prístup je obmedzený na Gmail nastavený v konfigurácii aplikácie.",
        true,
        false,
        true
      );
      if (nativeAuthError) sessionStorage.removeItem("tycitaj-native-login-error");
      return;
    }

    applyAccountProfile(status.user);
    setBrandSources(status.features && status.features.brandSources);
    setShopLookup(Boolean(status.features && status.features.lookup));
    setDriveMode(Boolean(status.features && status.features.drive));
    if (driveMode) currentAccount.drive = true;
    try {
      await cacheOfflineValue("lastAccount", currentAccount);
      await cacheOfflineValue(offlineCacheKey("account", currentAccount.email), currentAccount);
    } catch {
      renderSyncBanner("Offline úložisko nie je dostupné; aplikácia funguje iba online.", "error", false, false);
    }
    restoreTimer();
    if (driveMode) {
      await openDriveLibrary();
      renderAccountName();
    } else {
      await syncPendingChanges(currentAccount.email);
      await loadBooks();
    }
    void pullTimer();
    $("#app-shell").hidden = false;
    void openPendingSharedList().finally(() => syncFollowedShelves());
    $("#auth-screen").hidden = true;
    setTimerActionsReady(true);
    void applyNativeTimerEvents().finally(runPendingTimerAction);
  } catch (error) {
    if (await showOfflineAccount(error)) return;
    showAuthScreen("Prihlásenie sa nepodarilo overiť.", error.message, false, true);
  }
}

let demoPhoto = "";

// Display name (nickname) in the profile.
const closeNicknameForm = () => {
  $("#profile-name-form").hidden = true;
  $("#profile-name-line").hidden = false;
};

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupAccount() {
  $("#profile-button").addEventListener("click", () => {
    renderPendingView("stats");
    profileDialog.showModal();
    void pollMartinusJob();
    $("#profile-button").setAttribute("aria-expanded", "true");
  });

  $("#profile-close").addEventListener("click", () => profileDialog.close());

  profileDialog.addEventListener("close", () => $("#profile-button").setAttribute("aria-expanded", "false"));

  profileDialog.addEventListener("click", (event) => {
    if (event.target === profileDialog) profileDialog.close();
  });

  $("#google-login").addEventListener("click", (event) => {
    if (!window.TycitajAndroid || !window.TycitajAndroid.isNative) return;
    event.preventDefault();
    window.TycitajAndroid.beginLogin().catch((error) => {
      console.error("Google prihlásenie v Android aplikácii sa nepodarilo spustiť:", error);
      showToast("Google prihlásenie sa nepodarilo spustiť. Skús to znova.", "warn");
    });
  });

  $("#auth-retry").addEventListener("click", initializeAuth);

  $("#profile-name-edit").addEventListener("click", () => {
    const input = $("#profile-nickname");
    input.value = accountNickname();
    input.placeholder = currentAccount ? currentAccount.name : "";
    $("#profile-name-line").hidden = true;
    $("#profile-name-form").hidden = false;
    input.focus();
  });

  $("#profile-name-cancel").addEventListener("click", closeNicknameForm);

  $("#profile-photo-button").addEventListener("click", () => $("#profile-photo-input").click());
  $("#profile-photo-input").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      await saveAccountPhoto(await readPhotoFile(file));
      showToast("Fotka je uložená.", "ok");
    } catch {
      showToast("Fotku sa nepodarilo načítať. Vyber obrázok JPG alebo PNG.", "warn");
    }
  });
  $("#profile-photo-remove").addEventListener("click", async () => {
    await saveAccountPhoto("");
    showToast("Fotka z Google účtu je späť.", "ok");
  });

  $("#profile-name-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    await saveNickname($("#profile-nickname").value);
    closeNicknameForm();
  });

  window.addEventListener("online", () => { void initializeAuth(); });

  $("#logout-button").addEventListener("click", async () => {
    try {
      if (demoMode) {
        window.location.replace("/");
        return;
      }
      if (driveMode && localLibrary) {
        if (localLibrary.changeSeq !== localLibrary.syncedSeq) await driveSync();
        if (localLibrary.changeSeq !== localLibrary.syncedSeq) {
          showToast("Pred odhlásením sa zmeny musia nahrať na Google Drive. Pripoj sa na internet a skús to znova.");
          return;
        }
      } else {
        await syncPendingChanges();
        const pending = await getPendingChanges();
        if (pending.length) {
          showToast("Pred odhlásením najprv zosynchronizuj alebo vyrieš čakajúce zmeny.");
          return;
        }
      }
      await api("/api/auth/logout", { method: "POST" });
      if (offlineStorageAvailable && currentAccount) await offlineStore.deleteCache(offlineCacheKey("library", currentAccount.email)).catch(() => {});
      setLocalLibrary(null);
      setDriveMode(false);
      setDriveToken(null);
      if (offlineStorageAvailable && currentAccount) {
        await offlineStore.clearAccount(currentAccount.email);
        await offlineStore.deleteCache("lastAccount");
      }
      profileDialog.close();
      await initializeAuth();
    } catch (error) {
      showToast(`Odhlásenie sa nepodarilo: ${error.message}`);
    }
  });
}
