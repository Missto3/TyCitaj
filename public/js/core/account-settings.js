// Settings kept separately for every account. All are in the device; the look of the shelves and the yearly goal also travel with the library
// (field "settings" of library.json on Drive), so the reader sees the same wherever they sign in.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { driveMode, localLibrary } from "./drive-state.js";
import { commitLibrarySettings } from "./drive-sync.js";
import { demoMode } from "./state.js";
import { SYNCED_SETTINGS, syncedEntry, writeDeviceSetting } from "./synced-settings.js";

export function writeAccountSetting(name, value) {
  writeDeviceSetting(name, value);
  if (!SYNCED_SETTINGS.includes(name) || demoMode || !driveMode || !localLibrary) return;
  localLibrary.settings = { ...localLibrary.settings, [name]: syncedEntry(value) };
  void commitLibrarySettings();
}
