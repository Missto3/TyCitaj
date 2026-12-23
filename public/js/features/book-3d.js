// 3D book dialog.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { openBookDetails } from "../core/actions.js";
import { isDarkMode } from "../core/appearance.js";
import { starRow } from "../core/book-markup.js";
import { progress } from "../core/book-model.js";
import { $, escapeHtml } from "../core/dom.js";
import { books } from "../core/state.js";
import { spineCoverStyle, spineLabel } from "./spine-style.js";

// EAN-13 barcode from the ISBN (ISBN-10 is converted to 978…); without a valid ISBN nothing is drawn.
function isbnBarcodeSvg(isbn) {
  let digits = String(isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
  if (digits.length === 10) digits = `978${digits.slice(0, 9)}`;
  if (digits.length === 12) {
    const sum = [...digits].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
    digits += String((10 - (sum % 10)) % 10);
  }
  if (!/^\d{13}$/.test(digits)) return "";
  const left = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
  const even = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
  const right = left.map((code) => [...code].map((bit) => bit === "1" ? "0" : "1").join(""));
  const parity = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"][Number(digits[0])];
  const bits = `101${[...digits.slice(1, 7)].map((digit, index) => (parity[index] === "L" ? left : even)[Number(digit)]).join("")}01010${[...digits.slice(7)].map((digit) => right[Number(digit)]).join("")}101`;
  const guard = (index) => index < 3 || (index >= 45 && index < 50) || index >= 92;
  const bars = [...bits].map((bit, index) => bit === "1" ? `<rect x="${index + 7}" y="0" width="1" height="${guard(index) ? 30 : 26}"/>` : "").join("");
  return `<svg class="b3-barcode" viewBox="0 0 109 38" role="img" aria-label="ISBN ${digits}"><rect width="109" height="38" fill="#fff"/><g fill="#111">${bars}</g><text x="2" y="36" font-size="8" font-family="monospace" fill="#111">${digits[0]}</text><text x="12" y="36" font-size="8" font-family="monospace" fill="#111" letter-spacing="1.3">${digits.slice(1, 7)}</text><text x="58" y="36" font-size="8" font-family="monospace" fill="#111" letter-spacing="1.3">${digits.slice(7)}</text></svg>`;
}

// ---- 3D book ----
const book3d = { id: "", rx: -8, ry: -28, open: false };

function applyBook3dTransform() {
  const shift = book3d.open ? "calc(var(--w) / 2)" : "0px";
  $("#b3-book").style.transform = `translateX(${shift}) rotateX(${book3d.rx}deg) rotateY(${book3d.ry}deg)`;
  $("#b3-book").style.transformOrigin = book3d.open ? "0 50%" : "";
  $("#b3-book").classList.toggle("is-open", book3d.open);
  $("#b3-open").textContent = book3d.open ? "Zavrieť knihu" : "Otvoriť knihu";
}

// Fills the .b3-book element with the sides of the book (cover, spine, back, pages, first page).
export function fillBook3d(node, book) {
  const look = spineCoverStyle(book);
  const pages = Number(book.totalPages) || 0;
  const depth = Math.round(Math.min(64, Math.max(16, (pages || 280) / 11)));
  const cover = book.cover ? String(book.cover) : "";
  const coverCss = cover ? ` style="background-image:url(&quot;${escapeHtml(cover.replace(/["'\\\r\n()]/g, (char) => encodeURIComponent(char)))}&quot;)"` : "";
  const pc = progress(book);
  const rating = Math.max(0, Math.min(5, Number(book.rating) || 0));
  const description = String(book.description || "").replace(/<[^>]*>/g, " ").trim();
  const facts = [pages ? `${pages} strán` : "", book.format || "", (book.genres || []).slice(0, 2).join(", ")].filter(Boolean).join(" · ");
  node.setAttribute("style", `--d:${depth}px;${look.css}`);
  node.innerHTML = `
        <div class="b3-face b3-back"><span class="spine-strip b3-back-strip" aria-hidden="true"></span><div class="b3-back-copy"><strong>${escapeHtml(book.title)}</strong>
          <p>${escapeHtml(description || "Bez anotácie. Doplníš ju v úprave knihy.")}</p>
          <div class="b3-back-foot">${rating ? `<span class="b3-stars" aria-label="Hodnotenie ${rating} z 5">${starRow(rating)}</span>` : "<span></span>"}${isbnBarcodeSvg(book.isbn)}</div></div></div>
        <div class="b3-face b3-spine">${spineLabel(book, depth)}</div>
        <div class="b3-face b3-pages-r"></div><div class="b3-face b3-pages-t"></div><div class="b3-face b3-pages-b"></div>
        <div class="b3-face b3-page"><div class="b3-page-copy"><small>${escapeHtml(book.status || "")}</small><h3>${escapeHtml(book.title)}</h3><em>${escapeHtml(book.author || "Neznámy autor")}</em>
          ${rating ? `<span class="b3-stars" aria-label="Hodnotenie ${rating} z 5">${starRow(rating)}</span>` : ""}<span>${escapeHtml(facts)}</span>
          ${book.status === "Čítam" && pages ? `<span>Strana ${escapeHtml(book.currentPage || 0)} z ${pages}</span>` : ""}
          <div class="b3-progress" role="progressbar" aria-label="Pokrok v čítaní" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pc}"><span style="width:${pc}%"></span></div></div></div>
        <div class="b3-cover"><div class="b3-face b3-front"${coverCss}>${cover ? "" : `<div class="b3-front-empty" style="background:linear-gradient(160deg,${look.base},${look.dark})">${escapeHtml(book.title)}<small>${escapeHtml(book.author || "")}</small></div>`}</div>
          <div class="b3-face b3-inside"><div class="b3-inside-copy"><span>Ex libris</span><b>TyCitaj</b><span>${escapeHtml(book.ownership || "")}</span></div></div></div>`;
  return look;
}

export function openBook3d(book) {
  if (!book) return;
  book3d.id = book.id;
  book3d.open = false;
  const node = $("#b3-book");
  const look = fillBook3d(node, book);
  $("#b3-title").textContent = book.title;
  $("#b3-author").textContent = book.author || "";
  $("#book3d-dialog").style.setProperty("--b3-glow", look.base);
  $("#book3d-dialog").classList.toggle("is-light", !isDarkMode());
  // The book "comes out of the shelf" spine first and turns its cover to you.
  book3d.rx = 0;
  book3d.ry = 90;
  node.classList.add("is-dragging");
  applyBook3dTransform();
  $("#book3d-dialog").showModal();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    node.classList.remove("is-dragging");
    book3d.rx = -8;
    book3d.ry = -28;
    applyBook3dTransform();
  }));
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupBook3d() {
  {
    const stage = $("#b3-stage");
    let drag = null;
    stage.addEventListener("pointerdown", (event) => {
      drag = { x: event.clientX, y: event.clientY, rx: book3d.rx, ry: book3d.ry, moved: false };
      stage.setPointerCapture(event.pointerId);
      $("#b3-book").classList.add("is-dragging");
    });
    stage.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      book3d.ry = drag.ry + dx * 0.6;
      book3d.rx = Math.max(-40, Math.min(40, drag.rx - dy * 0.35));
      applyBook3dTransform();
    });
    const endDrag = () => {
      if (!drag) return;
      const tap = !drag.moved;
      drag = null;
      $("#b3-book").classList.remove("is-dragging");
      // A tap on the book opens or closes it.
      if (tap) {
        book3d.open = !book3d.open;
        if (book3d.open) { book3d.rx = -6; book3d.ry = -8; }
        applyBook3dTransform();
      }
    };
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);
    $("#b3-open").addEventListener("click", () => {
      book3d.open = !book3d.open;
      book3d.rx = book3d.open ? -6 : -8;
      book3d.ry = book3d.open ? -8 : -28;
      applyBook3dTransform();
    });
    $("#b3-details").addEventListener("click", () => {
      $("#book3d-dialog").close();
      openBookDetails(books.find((item) => item.id === book3d.id));
    });
    $("#book3d-dialog").addEventListener("click", (event) => {
      if (event.target.closest("[data-b3-close]") || event.target === $("#book3d-dialog")) $("#book3d-dialog").close();
    });
  }
}
