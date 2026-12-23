// Recovery of lost books and merging of duplicate books.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { api } from "../core/api.js";
import { bookTime } from "../core/book-model.js";
import { askConfirm } from "../core/dialogs.js";
import { $ } from "../core/dom.js";
import { driveMode, localLibrary } from "../core/drive-state.js";
import { commitLocalLibrary, DRIVE_FILES, driveFetch, saveLocalLibrary } from "../core/drive-sync.js";
import { createLocalId, normalizeLocalDuplicateText } from "../core/local-book.js";
import {
  currentAccount, demoMode, featuredBookId, recoveringBooks, selectedBookId, setFeaturedBookId, setRecoveringBooks,
  setSelectedBookId, timer
} from "../core/state.js";
import { renderDriveSyncRow } from "../core/sync-status.js";
import { showToast } from "../core/toast.js";
import { persistTimer } from "./timer-sync.js";

// ---- Recovery of books that vanished when books with the same ID were merged (move to Drive, December 2026) ----

export function sameBookIdentity(left, right) {
  const leftIsbn = String(left.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
  const rightIsbn = String(right.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
  if (leftIsbn && rightIsbn && leftIsbn === rightIsbn) return true;
  return normalizeLocalDuplicateText(left.title) === normalizeLocalDuplicateText(right.title) &&
    normalizeLocalDuplicateText(left.author) === normalizeLocalDuplicateText(right.author);
}

// Older versions of library.json on Drive (Drive keeps the version history of the file).
// "pick" chooses which revisions to read: the newest 30 by default.
async function driveRevisionBooks(pick = (list) => list.slice(-30)) {
  if (!localLibrary.driveFileId) return [];
  const fileUrl = `${DRIVE_FILES}/${encodeURIComponent(localLibrary.driveFileId)}`;
  const response = await driveFetch(`${fileUrl}/revisions?fields=revisions(id,modifiedTime)&pageSize=200`);
  if (!response.ok) return [];
  const revisions = pick((await response.json()).revisions || []);
  const result = [];
  for (const revision of revisions) {
    const download = await driveFetch(`${fileUrl}/revisions/${encodeURIComponent(revision.id)}?alt=media`);
    if (!download.ok) continue;
    try {
      const data = JSON.parse(await download.text());
      if (data && Array.isArray(data.books)) result.push(data.books);
    } catch {
      // A damaged version is skipped.
    }
  }
  return result;
}

// A book from the backup is missing if the library does not have it (by ID or by title, author and ISBN) and the user did not delete it.
// Books that shared an ID with another book in the backup are compared only by title, author and ISBN.
function findLostBooks(sources) {
  const current = localLibrary.books;
  const deleted = localLibrary.deleted || {};
  const found = [];
  for (const list of sources) {
    const counts = new Map();
    for (const book of list) if (book && book.id) counts.set(book.id, (counts.get(book.id) || 0) + 1);
    for (const book of list) {
      if (!book || typeof book !== "object" || !book.id || !String(book.title || "").trim()) continue;
      if (deleted[book.id]) continue;
      if (counts.get(book.id) === 1 && current.some((item) => item.id === book.id)) continue;
      if (current.some((item) => sameBookIdentity(item, book))) continue;
      const earlier = found.findIndex((item) => sameBookIdentity(item, book));
      if (earlier === -1) found.push(book);
      else if (bookTime(book) > bookTime(found[earlier])) found[earlier] = book;
    }
  }
  return found;
}

export async function recoverLostBooks(manual = false) {
  if (!driveMode || !localLibrary || demoMode || !currentAccount || recoveringBooks) return;
  if (!manual && localLibrary.lostBooksChecked) return;
  if (!navigator.onLine) {
    if (manual) showToast("Hľadanie stratených kníh vyžaduje internet.");
    return;
  }
  const email = currentAccount.email;
  setRecoveringBooks(true);
  renderDriveSyncRow();
  try {
    const sources = [];
    try {
      const backup = await api("/api/legacy-library/backup");
      for (const list of (backup && backup.lists) || []) if (Array.isArray(list)) sources.push(list);
    } catch (error) {
      console.warn("Zálohu knižnice zo servera sa nepodarilo načítať.", error);
    }
    try {
      sources.push(...await driveRevisionBooks());
    } catch (error) {
      console.warn("Staršie verzie knižnice na Google Drive sa nepodarilo načítať.", error);
    }
    if (!currentAccount || currentAccount.email !== email) return;
    const lost = findLostBooks(sources);
    localLibrary.lostBooksChecked = true;
    await saveLocalLibrary();
    if (!lost.length) {
      if (manual) showToast("Nenašli sa žiadne stratené knihy.", "ok");
      return;
    }
    const names = lost.slice(0, 8).map((book) => `„${book.title}“`).join(", ");
    const more = lost.length > 8 ? ` a ďalšie (${lost.length - 8})` : "";
    const confirmed = await askConfirm({
      title: "Obnoviť chýbajúce knihy?",
      message: `V zálohe sa našli knihy, ktoré v knižnici chýbajú: ${names}${more}.`,
      confirmLabel: `Obnoviť (${lost.length})`,
      cancelLabel: "Teraz nie",
      tone: "primary"
    });
    if (!confirmed || !currentAccount || currentAccount.email !== email) return;
    const now = new Date().toISOString();
    const ids = new Set(localLibrary.books.map((book) => book.id));
    const restored = lost.map((book) => {
      const id = ids.has(book.id) ? createLocalId() : book.id;
      ids.add(id);
      delete localLibrary.deleted[id];
      return { ...book, id, updatedAt: now };
    });
    localLibrary.books = [...restored, ...localLibrary.books];
    await commitLocalLibrary();
    showToast(`Obnovené knihy: ${restored.length}.`, "ok");
  } catch (error) {
    console.warn("Obnova kníh zlyhala.", error);
    if (manual) showToast(`Obnova kníh zlyhala: ${error.message}`);
  } finally {
    setRecoveringBooks(false);
    renderDriveSyncRow();
  }
}

// ---- Completion dates written by mistake ----
// Until 2026-12-22 the edit form filled in today's date for a read book that had no completion date (imports have
// none), so every edited book moved into the statistics of the month it was edited in. Such a date is exactly
// local noon (that is what the form saves). It is removed only when an older copy of the library (the server backup
// or an old Drive revision) shows the same book already read and without a date. The user confirms the list first.
let repairingDates = false;

function wronglyDatedBooks(sources) {
  const readWithoutDate = new Set();
  for (const list of sources) {
    for (const book of list) if (book && book.id && book.status === "Prečítané" && !book.completedAt) readWithoutDate.add(book.id);
  }
  return localLibrary.books.filter((book) => {
    if (book.status !== "Prečítané" || !book.completedAt || !readWithoutDate.has(book.id)) return false;
    const date = new Date(book.completedAt);
    return Number.isFinite(date.getTime()) && date.getHours() === 12 && date.getMinutes() === 0 && date.getSeconds() === 0 && date.getMilliseconds() === 0;
  });
}

export async function repairCompletionDates(manual = false) {
  if (!driveMode || !localLibrary || demoMode || !currentAccount || repairingDates) return;
  if (!manual && localLibrary.completionDatesChecked) return;
  if (!navigator.onLine) return;
  const email = currentAccount.email;
  repairingDates = true;
  try {
    const sources = [];
    try {
      const backup = await api("/api/legacy-library/backup");
      for (const list of (backup && backup.lists) || []) if (Array.isArray(list)) sources.push(list);
    } catch (error) {
      console.warn("Zálohu knižnice zo servera sa nepodarilo načítať.", error);
    }
    try {
      // The oldest revisions matter here: they are from before the wrong dates were written.
      sources.push(...await driveRevisionBooks((list) => list.slice(0, 20)));
    } catch (error) {
      console.warn("Staršie verzie knižnice na Google Drive sa nepodarilo načítať.", error);
    }
    if (!currentAccount || currentAccount.email !== email) return;
    const wrong = wronglyDatedBooks(sources);
    localLibrary.completionDatesChecked = true;
    await saveLocalLibrary();
    if (!wrong.length) {
      if (manual) showToast("Nenašli sa žiadne knihy s omylom zapísaným dátumom prečítania.", "ok");
      return;
    }
    const names = wrong.slice(0, 8).map((book) => `„${book.title}“`).join(", ");
    const more = wrong.length > 8 ? ` a ďalšie (${wrong.length - 8})` : "";
    const confirmed = await askConfirm({
      title: "Opraviť dátumy prečítania?",
      message: `Tieto knihy boli prečítané už skôr, ale pri úprave dostali dátum prečítania v deň úpravy: ${names}${more}. Oprava dátum odstráni a štatistiky ich zaradia podľa posledného čítacieho záznamu.`,
      confirmLabel: `Opraviť (${wrong.length})`,
      cancelLabel: "Teraz nie",
      tone: "primary"
    });
    if (!confirmed || !currentAccount || currentAccount.email !== email) return;
    const now = new Date().toISOString();
    const ids = new Set(wrong.map((book) => book.id));
    localLibrary.books = localLibrary.books.map((book) => ids.has(book.id) ? { ...book, completedAt: "", updatedAt: now } : book);
    await commitLocalLibrary();
    showToast(`Opravené dátumy prečítania: ${wrong.length}.`, "ok");
  } catch (error) {
    console.warn("Oprava dátumov prečítania zlyhala.", error);
    if (manual) showToast(`Oprava dátumov prečítania zlyhala: ${error.message}`);
  } finally {
    repairingDates = false;
  }
}

// ---- Duplicate books: same title plus the same author or ISBN ----
// They appear for example when an old copy of the library from the server, with other IDs, is added to the library on Drive.
let duplicateCheckDone = false;

function duplicateBookGroups(list) {
  const parent = list.map((_, index) => index);
  const find = (index) => parent[index] === index ? index : (parent[index] = find(parent[index]));
  const owner = new Map();
  list.forEach((book, index) => {
    const title = normalizeLocalDuplicateText(book && book.title);
    if (!title) return;
    const isbn = String(book.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
    const keys = [`a:${title}|${normalizeLocalDuplicateText(book.author)}`];
    if (isbn) keys.push(`i:${title}|${isbn}`);
    for (const key of keys) {
      if (owner.has(key)) parent[find(index)] = find(owner.get(key));
      else owner.set(key, index);
    }
  });
  const groups = new Map();
  list.forEach((book, index) => {
    if (!book || !normalizeLocalDuplicateText(book.title)) return;
    const root = find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(book);
  });
  return [...groups.values()].filter((group) => group.length > 1);
}

// The copy edited last stays (on a tie the one with more data).
// Empty fields are filled from the other copies; reading entries and tags are joined without repeats.
function mergeBookCopies(group) {
  const empty = (value) => value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
  const richness = (book) => Object.values(book).filter((value) => !empty(value)).length + (book.sessions || []).length * 2 + (book.completedAt ? 5 : 0);
  const ranked = [...group].sort((left, right) => (bookTime(right) - bookTime(left)) || (richness(right) - richness(left)));
  const merged = { ...ranked[0] };
  const sessionKey = (session) => `${session.date || session.startedAt || ""}|${Number(session.minutes) || 0}|${session.page ?? ""}|${session.endPage ?? ""}`;
  for (const other of ranked.slice(1)) {
    for (const [key, value] of Object.entries(other)) if (key !== "id" && empty(merged[key]) && !empty(value)) merged[key] = value;
    const seen = new Set((merged.sessions || []).map(sessionKey));
    const extra = (other.sessions || []).filter((session) => session && !seen.has(sessionKey(session)));
    if (extra.length) merged.sessions = [...(merged.sessions || []), ...extra];
    const tags = [...new Set([...(merged.tags || []), ...(other.tags || [])])];
    if (tags.length) merged.tags = tags;
    const note = typeof other.notes === "string" ? other.notes.trim() : "";
    if (note && typeof merged.notes === "string" && !merged.notes.includes(note)) merged.notes = `${merged.notes.trim()}\n\n${note}`;
  }
  merged.updatedAt = new Date().toISOString();
  return { merged, removed: ranked.slice(1) };
}

export async function mergeDuplicateBooks(manual = false) {
  if (!driveMode || !localLibrary || demoMode || !currentAccount) return;
  if (duplicateCheckDone && !manual) return;
  duplicateCheckDone = true;
  const email = currentAccount.email;
  const groups = duplicateBookGroups(localLibrary.books);
  if (!groups.length) {
    if (manual) showToast("V knižnici nie sú duplicitné knihy.", "ok");
    return;
  }
  const names = groups.slice(0, 6).map((group) => `„${group[0].title}“`).join(", ");
  const more = groups.length > 6 ? ` a ďalšie (${groups.length - 6})` : "";
  const confirmed = await askConfirm({
    title: "Zlúčiť duplicitné knihy?",
    message: `Niektoré knihy sú v knižnici viackrát (${groups.length}): ${names}${more}. Z každej ostane jedna; záznamy čítania, poznámky a štítky sa spoja.`,
    confirmLabel: `Zlúčiť (${groups.length})`,
    cancelLabel: "Teraz nie",
    tone: "primary"
  });
  if (!confirmed || !currentAccount || currentAccount.email !== email) return;
  const now = new Date().toISOString();
  const replacement = new Map();
  const movedTo = new Map();
  for (const group of duplicateBookGroups(localLibrary.books)) {
    const { merged, removed } = mergeBookCopies(group);
    replacement.set(merged.id, merged);
    for (const book of removed) movedTo.set(book.id, merged.id);
  }
  localLibrary.books = localLibrary.books.filter((book) => !movedTo.has(book.id)).map((book) => replacement.get(book.id) || book);
  // The tombstone deletes the copy on the other devices too when they sync.
  for (const id of movedTo.keys()) localLibrary.deleted[id] = now;
  if (movedTo.has(timer.bookId)) {
    timer.bookId = movedTo.get(timer.bookId);
    persistTimer();
  }
  if (movedTo.has(selectedBookId)) setSelectedBookId(movedTo.get(selectedBookId));
  if (movedTo.has(featuredBookId)) setFeaturedBookId(movedTo.get(featuredBookId));
  await commitLocalLibrary();
  showToast(`Zlúčené knihy: ${replacement.size}.`, "ok");
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupLibraryRepair() {
  $("#drive-recover").addEventListener("click", () => { void recoverLostBooks(true).then(() => repairCompletionDates(true)); });
}
