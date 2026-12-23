// State of the library on Google Drive: the library in memory, the mode, the last sync and its error.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

export let driveMode = false;

export let localLibrary = null;

export let driveStatus = "";

export let driveError = "";

export let driveSyncRunning = null;

export let driveLastSyncAt = 0;

// An imported variable is read-only: other files change these through the functions below.
export function setDriveStatus(value) {
  driveStatus = value;
}

export function setDriveMode(value) {
  driveMode = value;
}

export function setLocalLibrary(value) {
  localLibrary = value;
}

export function setDriveLastSyncAt(value) {
  driveLastSyncAt = value;
}

export function setDriveError(value) {
  driveError = value;
}

export function setDriveSyncRunning(value) {
  driveSyncRunning = value;
}
