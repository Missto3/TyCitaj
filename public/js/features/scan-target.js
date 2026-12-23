// What happens with a scanned ISBN: search, timer, shelf or the form.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "../core/dom.js";
import { barcodeDialog } from "../core/elements.js";
import { barcodePurpose } from "../core/state.js";
import { lookupBooks } from "./book-lookup.js";
import { setScanSeries, shelfScanTarget, stopBarcodeScanner } from "./isbn-scanner.js";
import { chooseTimerBookByIsbn } from "./reading-timer.js";
import { addNewBookToShelf } from "./shelf-dialog.js";
import { searchShelfByIsbn } from "./shelves.js";

export async function handleScannedIsbn(isbn) {
  const purpose = barcodePurpose;
  stopBarcodeScanner();
  barcodeDialog.close();
  if (purpose === "shelf") {
    searchShelfByIsbn(isbn);
    return;
  }
  if (purpose === "timer") {
    chooseTimerBookByIsbn(isbn);
    return;
  }
  if (purpose === "shelf-add") {
    const target = shelfScanTarget;
    addNewBookToShelf(target ? target.name : "", isbn);
    setScanSeries(target);
    return;
  }
  $("#isbn").value = isbn;
  await lookupBooks(`isbn:${isbn}`, $("#lookup-isbn"));
}
