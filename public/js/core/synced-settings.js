// Settings of an account read from the device, and those that arrive with the library from Drive.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { localLibrary } from "./drive-state.js";
import { currentAccount, demoMode } from "./state.js";

export const SYNCED_SETTINGS = ["tycitaj-shelf-style", "tycitaj-shelf-view", "tycitaj-shelf-chips", "tycitaj-year-goal"];

const accountKey = (name) => `${name}:${currentAccount ? currentAccount.email : ""}`;

// The text saved for the signed-in account, or null.
export function readAccountSetting(name) {
  const own = localStorage.getItem(accountKey(name));
  if (own !== null || !currentAccount || demoMode) return own;
  // Before 2026-12-23 there was one value for the whole device. The first account that asks takes it over;
  // the others start with their own.
  const shared = localStorage.getItem(name);
  if (shared === null) return null;
  localStorage.setItem(accountKey(name), shared);
  localStorage.removeItem(name);
  return shared;
}

export function writeDeviceSetting(name, value) {
  if (value === null) localStorage.removeItem(accountKey(name));
  else localStorage.setItem(accountKey(name), value);
}

export const syncedEntry = (value) => ({ value, updatedAt: new Date().toISOString() });

// Copies the settings that came with the library into the device. Returns whether any of them changed.
export function applySyncedSettings() {
  let changed = false;
  for (const name of SYNCED_SETTINGS) {
    const entry = localLibrary && localLibrary.settings && localLibrary.settings[name];
    if (!entry) continue;
    const value = typeof entry.value === "string" ? entry.value : null;
    if (localStorage.getItem(accountKey(name)) === value) continue;
    writeDeviceSetting(name, value);
    changed = true;
  }
  return changed;
}

// A look set before the settings travelled with the library goes into it. Called only when the library on Drive has been read:
// the look that is already there wins over the one in this device.
export function offerDeviceSettings() {
  for (const name of SYNCED_SETTINGS) {
    if (localLibrary.settings && localLibrary.settings[name]) continue;
    const value = readAccountSetting(name);
    if (value === null) continue;
    localLibrary.settings = { ...localLibrary.settings, [name]: syncedEntry(value) };
    localLibrary.changeSeq += 1;
  }
}

// ---- 3D shelf: books as spines on wooden shelves ----
export function shelfSpineView() {
  return readAccountSetting("tycitaj-shelf-view") === "spines";
}
