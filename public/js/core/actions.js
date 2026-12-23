// Actions any module may ask for without knowing who does them. The modules that do them are connected in app/main.js,
// so a lower module never imports a higher one and the imports make no circle. Keep the list short: a function that needs
// nothing from above belongs in a lower module instead. See docs/ARCHITECTURE.md.

const actions = {};

// Called once from app/main.js, before the setup functions.
export function provideActions(list) {
  Object.assign(actions, list);
}

// Redraws the app after a change of data.
export const render = (...args) => actions.render(...args);

// Loads the library again and redraws.
export const loadBooks = (...args) => actions.loadBooks(...args);

// Draws a tab that changed while it was hidden.
export const renderPendingView = (...args) => actions.renderPendingView(...args);

// Switches to a tab.
export const showView = (...args) => actions.showView(...args);

// Opens the detail of a book.
export const openBookDetails = (...args) => actions.openBookDetails(...args);

// Opens the form: a book to edit, or an empty one.
export const openBook = (...args) => actions.openBook(...args);

// Redraws the timer.
export const updateTimerDisplay = (...args) => actions.updateTimerDisplay(...args);

// Ends the reading on the timer and saves it.
export const saveTimer = (...args) => actions.saveTimer(...args);

// Puts a book on the timer.
export const chooseTimerBook = (...args) => actions.chooseTimerBook(...args);

// Redraws the choice of the book for the timer.
export const renderTimerBooks = (...args) => actions.renderTimerBooks(...args);

// Redraws the Reading tab.
export const renderNowReading = (...args) => actions.renderNowReading(...args);

// Colours the reading screen by the book.
export const applyReadingScreenColor = (...args) => actions.applyReadingScreenColor(...args);

// Colours the system bars by what is on top.
export const syncSystemBars = (...args) => actions.syncSystemBars(...args);

// Sends changed shelves to those who follow them.
export const scheduleShareRefresh = (...args) => actions.scheduleShareRefresh(...args);

// Applies the saved look of the shelf.
export const refreshShelfLook = (...args) => actions.refreshShelfLook(...args);

// Takes over the timer of another device.
export const adoptRemoteTimer = (...args) => actions.adoptRemoteTimer(...args);

// Compares the clock of the device with the server.
export const noteServerTime = (...args) => actions.noteServerTime(...args);

// Redraws the name and photo of the reader.
export const renderAccountName = (...args) => actions.renderAccountName(...args);

// Lets the server delete the old library once Drive has it.
export const finishLegacyMigration = (...args) => actions.finishLegacyMigration(...args);

// Uses a scanned ISBN where the scanner was opened from.
export const handleScannedIsbn = (...args) => actions.handleScannedIsbn(...args);
