// Photo of a passage into notes.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "../core/dom.js";
import { showToast } from "../core/toast.js";
import { nativeOcrAvailable } from "./isbn-scanner.js";

// ---- Passage from a page into notes (Android: ML Kit text recognition on the phone) ----
// The photo is sent nowhere: the text is recognised in the device and the user edits it before inserting.
function cleanRecognizedText(text) {
  return String(text || "")
    .replace(/\r/g, "")
    .replace(/(\p{L})[-­]\n(\p{Ll})/gu, "$1$2")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function photoToJpegBase64(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      // A whole page needs more pixels than an ISBN; 2000 px on the longer side is enough and ML Kit is fast.
      const scale = Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(image.naturalWidth * scale);
      canvas.height = Math.round(image.naturalHeight * scale);
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.9).split(",")[1]);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Fotku sa nepodarilo načítať."));
    };
    image.src = url;
  });
}

function updateNotesScanAvailability() {
  $("#notes-scan-row").hidden = !nativeOcrAvailable();
}

async function recognizeNotesPhoto(file) {
  if (!file) return;
  const button = $("#notes-scan");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    const image = await photoToJpegBase64(file);
    const result = await window.TycitajAndroid.recognizeText({ image });
    const text = cleanRecognizedText(result && result.text);
    if (!text) {
      showToast("Na fotke sa nenašiel text. Skús ju odfotiť ostrejšie a pri lepšom svetle.", "warn");
      return;
    }
    $("#ocr-text").value = text;
    const page = Number($("#currentPage").value) || 0;
    $("#ocr-page").value = page > 0 ? String(page) : "";
    $("#ocr-dialog").showModal();
    $("#ocr-text").focus();
  } catch (error) {
    showToast(`Text sa nepodarilo rozpoznať: ${error.message}`, "warn");
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    $("#notes-scan-file").value = "";
  }
}

// ---- Photo of a passage: camera inside the app (the Android file picker offered only the gallery),
// then the user picks with a finger just the lines to recognise ----
let passageStream = null;

let passageImage = null;

let passageSelection = null;

let passageDrag = null;

function setPassageStep(step, status) {
  $("#passage-stage").dataset.step = step;
  $("#passage-video").hidden = step !== "camera";
  $("#passage-crop").hidden = step !== "crop";
  $("#passage-shoot").hidden = step !== "camera";
  $("#passage-gallery").hidden = step !== "camera";
  $("#passage-again").hidden = step !== "crop";
  $("#passage-read").hidden = step !== "crop";
  $("#passage-status").textContent = status || "";
}

function stopPassageCamera() {
  if (passageStream) passageStream.getTracks().forEach((track) => track.stop());
  passageStream = null;
  $("#passage-video").srcObject = null;
}

async function startPassageCamera() {
  stopPassageCamera();
  setPassageStep("camera", "Pripravujem kameru…");
  $("#passage-shoot").disabled = true;
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setPassageStep("camera", "Kamera tu nie je dostupná. Vyber fotku z galérie.");
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
  } catch (error) {
    const blocked = error && (error.name === "NotAllowedError" || error.name === "SecurityError");
    setPassageStep("camera", blocked
      ? "TyCitaj nemá prístup ku kamere. Povoľ ho v nastaveniach aplikácie (Povolenia → Fotoaparát) alebo vyber fotku z galérie."
      : "Kameru sa nepodarilo spustiť. Vyber fotku z galérie.");
    return;
  }
  if (!$("#passage-dialog").open) {
    stream.getTracks().forEach((track) => track.stop());
    return;
  }
  passageStream = stream;
  const video = $("#passage-video");
  video.srcObject = stream;
  try {
    await video.play();
  } catch {
    // The video starts by itself (autoplay).
  }
  $("#passage-shoot").disabled = false;
  setPassageStep("camera", "Namier na stranu knihy a odfoť ju. Potom vyberieš, ktorú časť chceš.");
}

function openPassageDialog() {
  passageImage = null;
  passageSelection = null;
  $("#passage-dialog").showModal();
  void startPassageCamera();
}

function showPassageCrop(source, width, height) {
  const scale = Math.min(1, 2400 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  passageImage = canvas;
  passageSelection = null;
  stopPassageCamera();
  const view = $("#passage-canvas");
  const fit = Math.min(1, 1200 / Math.max(canvas.width, canvas.height));
  view.width = Math.round(canvas.width * fit);
  view.height = Math.round(canvas.height * fit);
  view.getContext("2d").drawImage(canvas, 0, 0, view.width, view.height);
  updatePassageSelection();
  setPassageStep("crop", "Potiahni prstom cez riadky, ktoré chceš rozpoznať. Bez výberu sa rozpozná celá fotka.");
}

function shootPassage() {
  const video = $("#passage-video");
  if (!video.videoWidth) return;
  showPassageCrop(video, video.videoWidth, video.videoHeight);
}

function loadPassageFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    showPassageCrop(image, image.naturalWidth, image.naturalHeight);
    URL.revokeObjectURL(url);
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    showToast("Fotku sa nepodarilo načítať.", "warn");
  };
  image.src = url;
  $("#passage-file").value = "";
}

// The selection is in photo pixels; the rectangle over the preview is drawn in percent, so it fits at any width.
function updatePassageSelection() {
  const box = $("#passage-selection");
  box.hidden = !passageSelection || !passageImage;
  if (box.hidden) return;
  const { x, y, w, h } = passageSelection;
  box.style.left = `${(x / passageImage.width) * 100}%`;
  box.style.top = `${(y / passageImage.height) * 100}%`;
  box.style.width = `${(w / passageImage.width) * 100}%`;
  box.style.height = `${(h / passageImage.height) * 100}%`;
}

function passagePoint(event) {
  const rect = $("#passage-canvas").getBoundingClientRect();
  const clamp = (value) => Math.max(0, Math.min(1, value));
  return {
    x: clamp((event.clientX - rect.left) / (rect.width || 1)) * passageImage.width,
    y: clamp((event.clientY - rect.top) / (rect.height || 1)) * passageImage.height
  };
}

// What is dragged: a corner or an edge of the existing selection (resize), its inside (move),
// or a place outside it (new selection). An edge can be grabbed with a finger-wide margin.
function passageDragMode(event, point) {
  if (!passageSelection) return "new";
  const rect = $("#passage-canvas").getBoundingClientRect();
  const reachX = 22 * passageImage.width / (rect.width || 1);
  const reachY = 22 * passageImage.height / (rect.height || 1);
  const { x, y, w, h } = passageSelection;
  const insideX = point.x >= x - reachX && point.x <= x + w + reachX;
  const insideY = point.y >= y - reachY && point.y <= y + h + reachY;
  if (!insideX || !insideY) return "new";
  let mode = "";
  if (Math.abs(point.y - y) <= reachY) mode += "n";
  else if (Math.abs(point.y - (y + h)) <= reachY) mode += "s";
  if (Math.abs(point.x - x) <= reachX) mode += "w";
  else if (Math.abs(point.x - (x + w)) <= reachX) mode += "e";
  return mode || "move";
}

function movePassageSelection(event) {
  if (!passageDrag || !passageImage) return;
  const point = passagePoint(event);
  const { mode, start, original } = passageDrag;
  if (mode === "new") {
    passageSelection = {
      x: Math.min(point.x, start.x),
      y: Math.min(point.y, start.y),
      w: Math.abs(point.x - start.x),
      h: Math.abs(point.y - start.y)
    };
  } else if (mode === "move") {
    passageSelection = {
      ...original,
      x: Math.max(0, Math.min(passageImage.width - original.w, original.x + point.x - start.x)),
      y: Math.max(0, Math.min(passageImage.height - original.h, original.y + point.y - start.y))
    };
  } else {
    let left = original.x;
    let top = original.y;
    let right = original.x + original.w;
    let bottom = original.y + original.h;
    if (mode.includes("w")) left = point.x;
    if (mode.includes("e")) right = point.x;
    if (mode.includes("n")) top = point.y;
    if (mode.includes("s")) bottom = point.y;
    passageSelection = { x: Math.min(left, right), y: Math.min(top, bottom), w: Math.abs(right - left), h: Math.abs(bottom - top) };
  }
  updatePassageSelection();
}

function endPassageSelection(event) {
  if (!passageDrag) return;
  movePassageSelection(event);
  passageDrag = null;
  // A tap without a drag clears the selection (the whole photo is recognised).
  if (passageSelection && (passageSelection.w < passageImage.width * 0.04 || passageSelection.h < passageImage.height * 0.02)) passageSelection = null;
  updatePassageSelection();
  $("#passage-status").textContent = passageSelection
    ? "Rozpozná sa len vybraná časť. Výber upravíš potiahnutím za okraj alebo roh, posunieš ho potiahnutím vnútri a nový urobíš potiahnutím mimo neho."
    : "Potiahni prstom cez riadky, ktoré chceš rozpoznať. Bez výberu sa rozpozná celá fotka.";
}

function showRecognizedPassage(text) {
  $("#ocr-text").value = text;
  const page = Number($("#currentPage").value) || 0;
  $("#ocr-page").value = page > 0 ? String(page) : "";
  $("#ocr-dialog").showModal();
  $("#ocr-text").focus();
}

async function readPassage() {
  if (!passageImage) return;
  const area = passageSelection || { x: 0, y: 0, w: passageImage.width, h: passageImage.height };
  // A small selection (a few lines) is enlarged; ML Kit then reads more reliably.
  const zoom = Math.min(3, Math.max(1, 1400 / Math.max(area.w, area.h)));
  const crop = document.createElement("canvas");
  crop.width = Math.max(1, Math.round(area.w * zoom));
  crop.height = Math.max(1, Math.round(area.h * zoom));
  const context = crop.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(passageImage, area.x, area.y, area.w, area.h, 0, 0, crop.width, crop.height);
  const image = crop.toDataURL("image/jpeg", 0.92).split(",")[1];
  const button = $("#passage-read");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  $("#passage-status").textContent = "Rozpoznávam text…";
  try {
    const result = await window.TycitajAndroid.recognizeText({ image });
    const text = cleanRecognizedText(result && result.text);
    if (!text) {
      $("#passage-status").textContent = "V tejto časti sa nenašiel text. Vyber väčšiu časť alebo odfoť stranu ostrejšie.";
      return;
    }
    $("#passage-dialog").close();
    showRecognizedPassage(text);
  } catch (error) {
    $("#passage-status").textContent = `Text sa nepodarilo rozpoznať: ${error.message}`;
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

function addOcrTextToNotes() {
  const text = $("#ocr-text").value.replace(/\s+/g, " ").trim();
  if (!text) return;
  const page = Number($("#ocr-page").value) || 0;
  const quote = `„${text.replace(/^[„"“]+|[“"”]+$/g, "")}“${page > 0 ? ` (s. ${page})` : ""}`;
  const notes = $("#notes");
  const current = notes.value.replace(/\s+$/, "");
  notes.value = current ? `${current}\n\n${quote}` : quote;
  $("#ocr-dialog").close();
  showToast("Úryvok je v poznámkach. Nezabudni knihu uložiť.", "ok");
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupPassageOcr() {
  $("#notes-scan").addEventListener("click", openPassageDialog);

  $("#notes-scan-file").addEventListener("change", (event) => { void recognizeNotesPhoto(event.target.files && event.target.files[0]); });

  $("#ocr-retake").addEventListener("click", () => {
    $("#ocr-dialog").close();
    openPassageDialog();
  });

  $("#passage-close").addEventListener("click", () => $("#passage-dialog").close());

  $("#passage-dialog").addEventListener("close", () => {
    stopPassageCamera();
    passageDrag = null;
  });

  $("#passage-shoot").addEventListener("click", shootPassage);

  $("#passage-gallery").addEventListener("click", () => $("#passage-file").click());

  $("#passage-file").addEventListener("change", (event) => loadPassageFile(event.target.files && event.target.files[0]));

  $("#passage-again").addEventListener("click", () => { void startPassageCamera(); });

  $("#passage-read").addEventListener("click", () => { void readPassage(); });

  $("#passage-crop").addEventListener("pointerdown", (event) => {
    if (!passageImage) return;
    event.preventDefault();
    const point = passagePoint(event);
    const mode = passageDragMode(event, point);
    passageDrag = { mode, start: point, original: passageSelection ? { ...passageSelection } : null };
    if (mode === "new") passageSelection = null;
    $("#passage-crop").setPointerCapture(event.pointerId);
  });

  $("#passage-crop").addEventListener("pointermove", movePassageSelection);

  $("#passage-crop").addEventListener("pointerup", endPassageSelection);

  $("#passage-crop").addEventListener("pointercancel", endPassageSelection);

  $("#ocr-dialog-close").addEventListener("click", () => $("#ocr-dialog").close());

  $("#ocr-form").addEventListener("submit", (event) => {
    event.preventDefault();
    addOcrTextToNotes();
  });

  updateNotesScanAvailability();
}
