// Shelves as data: which there are, which books belong to them, saving. Nothing is drawn here.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { render, scheduleShareRefresh } from "../core/actions.js";
import { api } from "../core/api.js";
import {
  bookGenres, bookTags, foldText, isLoanKind, matchesOwnership, returnedLoan, sameName
} from "../core/book-model.js";
import { driveMode } from "../core/drive-state.js";
import { currentAccount, customShelves, setCustomShelves, setShelvesLoaded, shelfKey } from "../core/state.js";

// Only shelves the user created. Book tags alone do not create a shelf
// (filtering by them is possible in All books).
export function allCustomShelves() {
  return customShelves.map((shelf) => ({ ...shelf, key: `shelf:${shelf.id}` }));
}

export function shelfMatcher(shelf) {
  if (shelf.kind === "tag") return (book) => bookTags(book).some((tag) => sameName(tag, shelf.name));
  const filter = shelf.filter || {};
  return (book) => (!filter.status || book.status === filter.status) &&
    matchesOwnership(book, filter.ownership || "") &&
    (!filter.format || book.format === filter.format) &&
    (!filter.genre || bookGenres(book).includes(filter.genre)) &&
    (!filter.tag || bookTags(book).some((tag) => sameName(tag, filter.tag)));
}

export const PRESET_SHELVES = ["Čítam", "Chcem čítať", "Prečítané"];

export const MORE_STATUSES = ["Pozastavené", "Nedočítané", "Čaká na vydanie"];

// System shelf: borrowed books (for example from a library) that are already returned. Their statistics stay.
export const RETURNED_SHELF = "Vrátené do knižnice";

export const isReturnedBook = (book) => Boolean(returnedLoan(book));

// Current shelf: name, book test and the saved shelf (for a custom one).
export function currentShelf() {
  const [kind, ...rest] = shelfKey.split(":");
  const value = rest.join(":");
  if (kind === "status" && [...PRESET_SHELVES, ...MORE_STATUSES].includes(value)) {
    return { key: shelfKey, name: value, matches: (book) => book.status === value };
  }
  if (kind === "loan") return { key: "loan", name: "Mám požičané", matches: (book) => isLoanKind(book, "borrowed") };
  if (kind === "lent") return { key: "lent", name: "Požičané niekomu", matches: (book) => isLoanKind(book, "lent") };
  if (kind === "returned") return { key: "returned", name: RETURNED_SHELF, matches: isReturnedBook };
  const shelf = allCustomShelves().find((item) => item.key === shelfKey);
  if (shelf) return { key: shelfKey, name: shelf.name, matches: shelfMatcher(shelf), shelf };
  return { key: "status:Čítam", name: "Čítam", matches: (book) => book.status === "Čítam" };
}

export async function loadShelves() {
  const cacheKey = `tycitaj-shelves:${currentAccount ? currentAccount.email : "demo"}`;
  try {
    const result = await api("/api/shelves");
    setCustomShelves(cleanShelves(result && result.shelves));
    localStorage.setItem(cacheKey, JSON.stringify(customShelves));
    setShelvesLoaded(true);
  } catch {
    try { setCustomShelves(JSON.parse(localStorage.getItem(cacheKey) || "[]")); } catch { setCustomShelves([]); }
  }
  render();
}

// Older shelves (moved to Drive) may have had no id or kind: without them they could not be edited or filled.
function cleanShelves(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).flatMap((item) => {
    const name = item && String(item.name || "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name || seen.has(name.toLocaleLowerCase("sk"))) return [];
    seen.add(name.toLocaleLowerCase("sk"));
    const id = /^[\w-]{1,60}$/.test(String(item.id || "")) ? String(item.id) :
      `shelf-${foldText(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "polička"}`;
    const kind = item.kind === "filter" && item.filter && typeof item.filter === "object" && Object.keys(item.filter).length ? "filter" : "tag";
    if (kind === "filter") return [{ id, name, kind, filter: item.filter }];
    return [{ ...item, id, name, kind, ...(kind === "filter" ? { filter: item.filter } : {}) }];
  });
}

export async function saveShelves(next) {
  if (!driveMode && !navigator.onLine) throw new Error("Úprava políc vyžaduje internet.");
  const result = await api("/api/shelves", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ shelves: next })
  });
  setCustomShelves(Array.isArray(result && result.shelves) ? result.shelves : next);
  scheduleShareRefresh();
  localStorage.setItem(`tycitaj-shelves:${currentAccount ? currentAccount.email : "demo"}`, JSON.stringify(customShelves));
}

// Tag change on several books (rename, shelf deletion, book picking).
export async function updateBookTags(changes) {
  for (const { book, tags } of changes) {
    await api(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...book, tags })
    });
  }
}

// Name for a shelf taken from a share when the same name is already used (status, filter): adds the author's name or a number.
export function uniqueShelfName(title, ownerName) {
  const base = String(title || "Zdieľaná polička").replace(/\s+/g, " ").trim().slice(0, 40) || "Zdieľaná polička";
  const taken = (name) => [...PRESET_SHELVES, ...MORE_STATUSES, "Požičané", RETURNED_SHELF].some((preset) => sameName(preset, name)) ||
    customShelves.some((shelf) => sameName(shelf.name, name));
  if (!taken(base)) return base;
  if (ownerName) {
    const withOwner = `${base.slice(0, 40 - ownerName.length - 3)} (${ownerName})`;
    if (!taken(withOwner)) return withOwner;
  }
  for (let number = 2; ; number += 1) {
    const numbered = `${base.slice(0, 40 - String(number).length - 1)} ${number}`;
    if (!taken(numbered)) return numbered;
  }
}
