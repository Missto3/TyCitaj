// ISBN scanner: camera, barcode and OCR.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "../core/dom.js";
import { barcodeDialog, form } from "../core/elements.js";
import {
  barcodePurpose, scannerActive, scannerFrame, scannerOcrBusy, scannerOcrTimer, scannerStream, setBarcodePurpose,
  setScannerActive, setScannerFrame, setScannerOcrBusy, setScannerOcrTimer, setScannerStream
} from "../core/state.js";
import { addNewBookToShelf, searchShelfByIsbn } from "./shelves.js";
import { chooseTimerBookByIsbn } from "./reading-timer.js";
import { lookupBooks } from "./book-form.js";

export function setLookupStatus(id, message, state = "") {
  if (state === "is-success") form.dataset.stage = "details";
  const status = $(`#${id}`);
  status.textContent = message;
  status.classList.remove("is-loading", "is-error", "is-success");
  if (state) status.classList.add(state);
  status.hidden = !message;
}

function setScannerView(state) {
  $("#scanner-view").dataset.state = state;
}

function setBarcodeStatus(message, state = "") {
  if (state === "is-error") setScannerView("off");
  const status = $("#barcode-status");
  status.textContent = message;
  status.classList.remove("is-loading", "is-error", "is-success");
  if (state) status.classList.add(state);
}

function stopBarcodeScanner() {
  setScannerActive(false);
  if (scannerFrame) cancelAnimationFrame(scannerFrame);
  setScannerFrame(0);
  if (scannerOcrTimer) clearInterval(scannerOcrTimer);
  setScannerOcrTimer(0);
  setScannerOcrBusy(false);
  if (scannerStream) scannerStream.getTracks().forEach((track) => track.stop());
  setScannerStream(null);
  $("#barcode-video").srcObject = null;
  setScannerView("off");
}

function setBarcodeActions({ retry = false, settings = false } = {}) {
  $("#barcode-actions").hidden = !retry && !settings;
  $("#barcode-retry").hidden = !retry;
  $("#barcode-settings").hidden = !settings;
}

// Denied camera access is not an app error: explain how to allow it and offer a way back.
function showCameraBlocked() {
  const nativeApp = window.TycitajAndroid && typeof window.TycitajAndroid.openAppSettings === "function";
  setBarcodeStatus(nativeApp
    ? "Na skenovanie potrebuje TyCitaj prístup ku kamere. Povoľ ho v nastaveniach aplikácie (Povolenia → Fotoaparát) a vráť sa sem."
    : "Na skenovanie treba povoliť prístup ku kamere. Povoľ ho v nastaveniach stránky (ikona vedľa adresy) a skús znova.");
  setBarcodeActions({ retry: true, settings: nativeApp });
}

function bookIsbnFromBarcode(rawValue) {
  const digits = String(rawValue || "").replace(/\D/g, "");
  if (!/^97[89]\d{10}$/.test(digits)) return "";
  const checksum = [...digits].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1), 0);
  return checksum % 10 === 0 ? digits : "";
}

// Printed ISBN from OCR text: ISBN-13 (978/979) or ISBN-10 with a valid check digit.
// The result is always ISBN-13, as with a barcode. A number right after the word ISBN comes first.
function isbnFromText(text) {
  const source = String(text || "").replace(/(?<=\d[\s-]?)[Oo](?=[\s-]?\d)/g, "0");
  const candidates = [];
  const pattern = /(ISBN(?:-1[03])?[:\s]*)?(\d[\d\s\-–‐]{8,20}[\dXx])/gi;
  for (const match of source.matchAll(pattern)) {
    candidates.push({ digits: match[2].replace(/[^\dXx]/g, "").toUpperCase(), labelled: Boolean(match[1]) });
  }
  candidates.sort((left, right) => Number(right.labelled) - Number(left.labelled));
  for (const { digits, labelled } of candidates) {
    for (const isbn of [digits, digits.slice(-13), digits.slice(0, 13)]) {
      const isbn13 = bookIsbnFromBarcode(isbn);
      if (isbn13 && isbn.length === 13) return isbn13;
    }
    // ISBN-10 only with the word ISBN before the number: otherwise phone numbers would match too.
    if (!labelled) continue;
    for (const isbn of [digits, digits.slice(-10), digits.slice(0, 10)]) {
      if (!/^\d{9}[\dX]$/.test(isbn)) continue;
      const sum = [...isbn].reduce((total, char, index) => total + (char === "X" ? 10 : Number(char)) * (10 - index), 0);
      if (sum % 11) continue;
      const core = `978${isbn.slice(0, 9)}`;
      const check = (10 - ([...core].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0) % 10)) % 10;
      return `${core}${check}`;
    }
  }
  return "";
}

export const nativeOcrAvailable = () => Boolean(window.TycitajAndroid && typeof window.TycitajAndroid.recognizeText === "function");

async function handleScannedIsbn(isbn) {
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
    scanSeries = target;
    return;
  }
  $("#isbn").value = isbn;
  await lookupBooks(`isbn:${isbn}`, $("#lookup-isbn"));
}

// Every now and then sends a camera frame to the Android app for OCR (ML Kit) and looks for an ISBN in the text.
async function scanTextFrame() {
  if (!scannerActive || scannerOcrBusy) return;
  const video = $("#barcode-video");
  if (!video.videoWidth || !video.videoHeight) return;
  setScannerOcrBusy(true);
  try {
    const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
    const result = await window.TycitajAndroid.recognizeText({ image });
    if (!scannerActive) return;
    const isbn = isbnFromText(result && result.text);
    if (isbn) await handleScannedIsbn(isbn);
  } catch (error) {
    // One failed frame does not matter, the next is tried; the barcode is still being read.
    console.warn("OCR záberu zlyhalo.", error);
  } finally {
    setScannerOcrBusy(false);
  }
}

async function scanBarcodeFrame(detector) {
  if (!scannerActive) return;
  try {
    const codes = await detector.detect($("#barcode-video"));
    if (!scannerActive) return;
    const isbn = codes.map((code) => bookIsbnFromBarcode(code.rawValue)).find(Boolean);
    if (isbn) {
      await handleScannedIsbn(isbn);
      return;
    }
    if (codes.length) setBarcodeStatus("Toto nie je ISBN kód knihy. Namier zadný EAN‑13 kód.", "is-error");
  } catch (error) {
    stopBarcodeScanner();
    setBarcodeStatus(`Skenovanie sa zastavilo: ${error.message}`, "is-error");
    return;
  }
  if (scannerActive) setScannerFrame(requestAnimationFrame(() => { void scanBarcodeFrame(detector); }));
}

async function startBarcodeScanner() {
  setBarcodeActions();
  setScannerView("loading");
  setBarcodeStatus("Pripravujem kameru…", "is-loading");
  if (!window.isSecureContext) {
    setBarcodeStatus("Kamera vyžaduje HTTPS. Otvor aplikáciu cez Cloudflare Tunnel.", "is-error");
    return;
  }
  // The browser reads the barcode (BarcodeDetector), the Android app reads the printed ISBN (OCR). One of them is enough.
  const ocr = nativeOcrAvailable();
  let Detector = typeof window.BarcodeDetector === "function" ? window.BarcodeDetector : null;
  if ((!Detector && !ocr) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setBarcodeStatus("Tento prehliadač nepodporuje skenovanie. Zadaj ISBN manuálne.", "is-error");
    return;
  }
  if (Detector) {
    let supportedFormats = [];
    try {
      supportedFormats = await Detector.getSupportedFormats();
    } catch (error) {
      if (!ocr) {
        setBarcodeStatus(`Podporu skenera sa nepodarilo overiť: ${error.message}`, "is-error");
        return;
      }
    }
    if (!supportedFormats.includes("ean_13")) {
      if (!ocr) {
        setBarcodeStatus("Tento prehliadač nevie čítať EAN‑13. Zadaj ISBN manuálne.", "is-error");
        return;
      }
      Detector = null;
    }
  }
  if (!barcodeDialog.open) return;
  let detector = null;
  try {
    if (Detector) detector = new Detector({ formats: ["ean_13"] });
    setScannerStream(await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } }));
  } catch (error) {
    stopBarcodeScanner();
    if (error && (error.name === "NotAllowedError" || error.name === "SecurityError")) {
      showCameraBlocked();
    } else if (error && error.name === "NotFoundError") {
      setBarcodeStatus("Zariadenie nemá dostupnú kameru. Zadaj ISBN ručne.", "is-error");
    } else if (error && error.name === "NotReadableError") {
      setBarcodeStatus("Kameru práve používa iná aplikácia. Zavri ju a skús znova.", "is-error");
      setBarcodeActions({ retry: true });
    } else {
      setBarcodeStatus("Kameru sa nepodarilo spustiť. Skús to znova alebo zadaj ISBN ručne.", "is-error");
      setBarcodeActions({ retry: true });
    }
    return;
  }
  if (!barcodeDialog.open) {
    stopBarcodeScanner();
    return;
  }
  const video = $("#barcode-video");
  try {
    video.srcObject = scannerStream;
    await video.play();
  } catch (error) {
    stopBarcodeScanner();
    setBarcodeStatus(`Náhľad kamery sa nepodarilo spustiť: ${error.message}`, "is-error");
    return;
  }
  setScannerActive(true);
  setScannerView("live");
  setBarcodeStatus(ocr ? (detector ? "Namier čiarový kód alebo vytlačené ISBN knihy do rámčeka." : "Namier vytlačené ISBN knihy do rámčeka.") :
    "Namier zadný čiarový kód knihy do rámčeka.");
  if (detector) setScannerFrame(requestAnimationFrame(() => { void scanBarcodeFrame(detector); }));
  if (ocr) setScannerOcrTimer(setInterval(() => { void scanTextFrame(); }, 900));
}

// Scanning books into a shelf (several in a row, for example in a bookshop): after a book is saved
// the next scan is offered. name = custom shelf (tag), empty = just Chcem čítať.
let shelfScanTarget = null;

export let scanSeries = null;

export function startShelfScan(name) {
  shelfScanTarget = { name: name || "" };
  openBarcodeScanner("shelf-add");
}

export function openBarcodeScanner(purpose = "add") {
  setBarcodePurpose(purpose);
  barcodeDialog.showModal();
  void startBarcodeScanner();
}

// An imported variable is read-only: other files change these through the functions below.
export function setScanSeries(value) {
  scanSeries = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupIsbnScanner() {
  $("#scan-shelf").addEventListener("click", () => openBarcodeScanner("shelf"));

  $("#scan-isbn").addEventListener("click", () => openBarcodeScanner("add"));

  $("#barcode-close").addEventListener("click", () => barcodeDialog.close());

  $("#barcode-retry").addEventListener("click", () => { void startBarcodeScanner(); });

  $("#barcode-settings").addEventListener("click", () => {
    Promise.resolve(window.TycitajAndroid.openAppSettings()).catch(() => {
      setBarcodeStatus("Nastavenia sa nepodarilo otvoriť. Otvor ich ručne: Nastavenia → Aplikácie → TyCitaj → Povolenia.");
    });
  });

  // After returning from the phone settings try the camera again if the scanner still waits for permission.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && barcodeDialog.open && !scannerActive && !$("#barcode-settings").hidden) {
      void startBarcodeScanner();
    }
  });

  barcodeDialog.addEventListener("close", () => {
    stopBarcodeScanner();
    setBarcodePurpose("add");
  });

  barcodeDialog.addEventListener("click", (event) => {
    if (event.target === barcodeDialog) barcodeDialog.close();
  });

  $("#scan-timer-book").addEventListener("click", () => openBarcodeScanner("timer"));

  $("#scan-list").addEventListener("click", () => openBarcodeScanner("shelf"));
}
