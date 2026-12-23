// A book made and compared in the device: new id, ISBN-13, duplicates, the record before the server has seen it.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { books } from "./state.js";

export function makeLocalBook(input, existing = null) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Kniha musí byť objekt.");
  }
  const title = String(input.title || "").trim();
  if (!title) throw new Error("Názov knihy je povinný.");
  if (title.length > 300) throw new Error("Názov knihy je príliš dlhý.");
  const now = new Date().toISOString();
  return {
    ...existing,
    ...input,
    id: existing ? existing.id : input.id || createLocalId(),
    title,
    author: String(input.author || "").trim().slice(0, 300),
    ownership: ["Vlastním", "Nevlastním", "Požičané"].includes(input.ownership) ? input.ownership : "Nevlastním",
    status: ["Čítam", "Chcem čítať", "Pozastavené", "Nedočítané", "Čaká na vydanie", "Prečítané"].includes(input.status) ? input.status :
      input.status === `V ${"očakávaní"}` ? "Čaká na vydanie" : "Chcem čítať",
    format: ["Pevná väzba", "Mäkká väzba", "E-kniha", "Audiokniha"].includes(input.format) ? input.format : "Mäkká väzba",
    isbn: String(input.isbn || "").trim().slice(0, 40),
    martinusUrl: String(input.martinusUrl || "").trim().slice(0, 2000),
    notes: String(input.notes || "").slice(0, 20000),
    totalPages: Math.max(0, Number.parseInt(input.totalPages, 10) || 0),
    currentPage: Math.max(0, Number.parseInt(input.currentPage, 10) || 0),
    sessions: Array.isArray(input.sessions) ? input.sessions : [],
    createdAt: existing && existing.createdAt || input.createdAt || now,
    updatedAt: now
  };
}

export function normalizeLocalDuplicateText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isbnAs13(value) {
  const isbn = String(value || "").toUpperCase().replace(/[^0-9X]/g, "");
  if (/^97[89]\d{10}$/.test(isbn)) return isbn;
  if (!/^\d{9}[\dX]$/.test(isbn)) return "";
  const body = `978${isbn.slice(0, 9)}`;
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

export function findLocalDuplicate(candidate, excludedId = "") {
  const isbn = String(candidate.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
  return books.find((book) => {
    if (excludedId && book.id === excludedId) return false;
    const existingIsbn = String(book.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
    if (isbn && existingIsbn && isbn === existingIsbn) return true;
    return normalizeLocalDuplicateText(candidate.title) === normalizeLocalDuplicateText(book.title) &&
      normalizeLocalDuplicateText(candidate.author) === normalizeLocalDuplicateText(book.author);
  }) || null;
}

export function parseBookPayload(options) {
  try {
    return JSON.parse(options.body || "{}");
  } catch {
    throw new Error("Knihu sa nepodarilo pripraviť na uloženie.");
  }
}

export function createLocalId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
