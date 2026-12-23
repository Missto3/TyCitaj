// Name and photo of the signed-in reader.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "../core/dom.js";
import { driveMode, localLibrary } from "../core/drive-state.js";
import { commitLocalLibrary } from "../core/drive-sync.js";
import { currentAccount, demoMode } from "../core/state.js";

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

export async function saveAccountPhoto(photo) {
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

// Display name: the nickname the user chose, otherwise the name from the Google account.
// In Google Drive mode the nickname is in the library (valid on all devices), a copy is in localStorage.
export function nicknameKey() {
  return `tycitaj-nickname:${currentAccount ? currentAccount.email : ""}`;
}

export function accountNickname() {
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

let demoPhoto = "";
