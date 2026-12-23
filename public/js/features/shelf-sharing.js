// Sharing a shelf by link, followed shelves, import of a shared list.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { loadBooks, render, showView } from "../core/actions.js";
import { api } from "../core/api.js";
import { bookGenres, bookTags, foldText, sameName } from "../core/book-model.js";
import { askConfirm, confirmChoice } from "../core/dialogs.js";
import { $ } from "../core/dom.js";
import { driveMode } from "../core/drive-state.js";
import { withLibraryBatch } from "../core/drive-sync.js";
import { formatBookCount } from "../core/format.js";
import { translateUi, uiLocale } from "../core/i18n.js";
import { createLocalId, findLocalDuplicate } from "../core/local-book.js";
import { books, currentAccount, customShelves, demoMode, setShelfKey, shelfKey, shelvesLoaded } from "../core/state.js";
import { showToast } from "../core/toast.js";
import { shareOwnerName } from "./account-identity.js";
import { openLibraryCoverByIsbn } from "./book-lookup.js";
import {
  allCustomShelves, currentShelf, saveShelves, shelfMatcher, uniqueShelfName, updateBookTags
} from "./shelf-model.js";

// ---- Sharing a shelf by link and adding books from a shared list ----
let ownShares = null;

let shareDialogShelf = null;

function shelfShareBooks(shelf) {
  return books.filter(shelf.matches).map((book) => ({
    title: book.title,
    author: book.author,
    isbn: book.isbn,
    totalPages: book.totalPages,
    genres: bookGenres(book),
    cover: /^https:\/\//.test(String(book.cover || "")) ? book.cover : ""
  }));
}

function renderShareDialog() {
  const shelf = shareDialogShelf;
  const share = ownShares && ownShares.find((item) => item.shelfKey === shelf.key);
  const count = books.filter(shelf.matches).length;
  $("#share-dialog-title").textContent = shelf.name;
  $("#share-link-row").hidden = !share;
  $("#share-stop").hidden = !share;
  $("#share-send").hidden = !share || typeof navigator.share !== "function";
  $("#share-publish").textContent = share ? "Aktualizovať zoznam" : "Vytvoriť odkaz";
  $("#share-publish").disabled = !ownShares || !navigator.onLine;
  if (share) {
    $("#share-link").value = new URL(share.url, window.location.origin).toString();
    $("#share-show-name").checked = share.showName;
    const when = new Date(share.updatedAt).toLocaleString(uiLocale(), { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
    $("#share-state").textContent = `Polička je zdieľaná · v odkaze ${formatBookCount(share.count)}, aktualizované ${when}.`;
  } else if (ownShares) {
    $("#share-state").textContent = `Vytvor odkaz a pošli ho komukoľvek. Na poličke: ${formatBookCount(count)}.`;
  }
}

export async function openShareDialog() {
  shareDialogShelf = currentShelf();
  ownShares = null;
  $("#share-state").textContent = "Načítavam…";
  renderShareDialog();
  $("#share-dialog").showModal();
  if (!navigator.onLine) {
    $("#share-state").textContent = "Zdieľanie vyžaduje internet.";
    return;
  }
  try {
    ownShares = (await api("/api/shares")).shares || [];
  } catch (error) {
    $("#share-state").textContent = `Zdieľané zoznamy sa nepodarilo načítať: ${error.message}`;
    return;
  }
  renderShareDialog();
}

async function publishShare() {
  const shelf = shareDialogShelf;
  const button = $("#share-publish");
  button.disabled = true;
  try {
    const share = await api("/api/shares", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shelfKey: shelf.key, title: shelf.name, showName: $("#share-show-name").checked, ownerName: shareOwnerName(), books: shelfShareBooks(shelf) })
    });
    ownShares = [...(ownShares || []).filter((item) => item.id !== share.id), share];
    ownSharesCache = null;
    renderShareDialog();
    showToast("Zoznam je zdieľaný. Pošli odkaz, komu chceš.", "ok");
  } catch (error) {
    showToast(`Zdieľanie sa nepodarilo: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function stopShare() {
  const share = ownShares && ownShares.find((item) => item.shelfKey === shareDialogShelf.key);
  if (!share) return;
  const confirmed = await askConfirm({
    title: "Prestať zdieľať poličku?",
    message: "Odkaz prestane fungovať pre každého, komu si ho poslal. Knihy na poličke ostanú.",
    confirmLabel: "Prestať zdieľať"
  });
  if (!confirmed) return;
  try {
    await api(`/api/shares/${encodeURIComponent(share.id)}`, { method: "DELETE" });
    ownShares = ownShares.filter((item) => item.id !== share.id);
    ownSharesCache = null;
    renderShareDialog();
    showToast("Polička sa už nezdieľa.", "ok");
  } catch (error) {
    showToast(`Zdieľanie sa nepodarilo zrušiť: ${error.message}`);
  }
}

// The link /?share=<id> from the shared page: after sign-in it offers to add the shared shelf.
let pendingShareParam;

// At sign-in the shelves load alongside the books; sharing works with them only after they are loaded.
async function waitForShelves() {
  for (let attempt = 0; attempt < 40 && !shelvesLoaded && !driveMode; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

// Book key for comparing shared lists between libraries: ISBN, otherwise title and first author.
function shareBookKey(book) {
  const isbn = String(book && book.isbn || "").toUpperCase().replace(/[^0-9X]/g, "");
  if (isbn.length === 10 || isbn.length === 13) return `isbn:${isbn}`;
  const author = String(book && book.author || "").split(/[,;&]/)[0];
  return `t:${foldText(String(book && book.title || "")).trim()}|${foldText(author).trim()}`.slice(0, 200);
}

// At the author: when a shared shelf changes (books, name) the shared list refreshes by itself,
// so that recipients who follow changes get it. It is sent only on a real change.
let shareRefreshTimer = 0;

export let ownSharesCache = null;

export function scheduleShareRefresh() {
  if (demoMode || !currentAccount) return;
  clearTimeout(shareRefreshTimer);
  shareRefreshTimer = setTimeout(() => { shareRefreshTimer = 0; void refreshOwnShares(); }, 3000);
}

async function refreshOwnShares() {
  if (demoMode || !currentAccount || !navigator.onLine) return;
  const hashKey = `tycitaj-share-hash:${currentAccount.email}`;
  let hashes = {};
  try { hashes = JSON.parse(localStorage.getItem(hashKey) || "{}") || {}; } catch { hashes = {}; }
  try {
    if (!ownSharesCache) ownSharesCache = (await api("/api/shares")).shares || [];
  } catch {
    return;
  }
  let changed = false;
  for (const share of ownSharesCache) {
    const shelf = allCustomShelves().find((item) => item.key === share.shelfKey);
    if (!shelf) continue;
    const current = { ...shelf, matches: shelfMatcher(shelf) };
    const payload = shelfShareBooks(current);
    // With the name shown, the name is part of the comparison, so a nickname change publishes the share again.
    const hash = JSON.stringify(share.showName ? [shelf.name, payload, shareOwnerName()] : [shelf.name, payload]);
    if (hashes[share.id] === hash) continue;
    // First run on a device: the list is only remembered if its content matches the shared one.
    if (!hashes[share.id] && share.count === payload.length && share.title === shelf.name) {
      hashes[share.id] = hash;
      changed = true;
      continue;
    }
    try {
      const updated = await api("/api/shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shelfKey: share.shelfKey, title: shelf.name, showName: share.showName, ownerName: shareOwnerName(), books: payload })
      });
      ownSharesCache = ownSharesCache.map((item) => item.id === updated.id ? updated : item);
      hashes[share.id] = hash;
      changed = true;
    } catch (error) {
      console.warn("Zdieľaný zoznam sa nepodarilo obnoviť.", error);
    }
  }
  if (changed) localStorage.setItem(hashKey, JSON.stringify(hashes));
}

// At the recipient: shelves that follow changes compare themselves with the shared list: when the app opens,
// on return to it and every 2 minutes while the app is on screen (at most once a minute).
// Added books are added, books removed from the shelf disappear. Books in the library are not deleted.
let followSyncAt = 0;

let followSyncRunning = false;

export async function syncFollowedShelves() {
  if (demoMode || !currentAccount || !navigator.onLine || followSyncRunning) return;
  if (Date.now() - followSyncAt < 60 * 1000) return;
  followSyncRunning = true;
  try {
    await waitForShelves();
    followSyncAt = Date.now();
    const followed = customShelves.filter((shelf) => shelf.kind === "tag" && shelf.shareId && shelf.follow);
    if (!followed.length) return;
    let nextShelves = customShelves;
    let booksChanged = false;
    const notes = [];
    for (const shelf of followed) {
      let share;
      try {
        share = await api(`/api/shares/${encodeURIComponent(shelf.shareId)}`);
      } catch (error) {
        if (/neexistuje|prestal/.test(String(error.message))) {
          nextShelves = nextShelves.map((item) => item.id === shelf.id ? { ...item, follow: false } : item);
          notes.push(`Autor prestal zdieľať poličku „${shelf.name}“. Ostáva ti ako kópia.`);
        }
        continue;
      }
      const result = await applySharedBooks(shelf.name, share.books, shelf.syncedKeys);
      if (result.added || result.removed) {
        booksChanged = true;
        notes.push(`Polička „${shelf.name}“ sa aktualizovala: pribudlo ${result.added}, odobraté ${result.removed}.`);
      }
      const keys = result.keys;
      const same = Array.isArray(shelf.syncedKeys) && shelf.syncedKeys.length === keys.length && keys.every((key, index) => shelf.syncedKeys[index] === key);
      // An old long link of the author got a short code: the shelf remembers the new one.
      if (!same || share.id !== shelf.shareId) nextShelves = nextShelves.map((item) => item.id === shelf.id ? { ...item, syncedKeys: keys, shareId: share.id } : item);
    }
    if (nextShelves !== customShelves) await saveShelves(nextShelves);
    if (booksChanged) await loadBooks();
    if (notes.length) showToast(notes.map(translateUi).join(" "), "ok");
  } catch (error) {
    console.warn("Odoberané poličky sa nepodarilo aktualizovať.", error);
  } finally {
    followSyncRunning = false;
  }
}

// Applies a shared list to a shelf. previousKeys = books from the source at the last sync:
// only books that were added in the source are added, and only those that vanished from the source are removed.
async function applySharedBooks(shelfName, sharedBooks, previousKeys) {
  const result = await withLibraryBatch(() => applySharedBooksNow(shelfName, sharedBooks, previousKeys));
  // Covers are filled in in the background, so that adding a shelf does not wait for the network.
  void fillMissingCovers(result.created);
  return result;
}

// Books from a shared shelf come without Martinus covers; they are filled in from the TyCitaj catalogue and Open Library.
async function fillMissingCovers(list) {
  const targets = (list || []).filter((book) => book && book.id && !book.cover && book.isbn);
  if (!targets.length || !navigator.onLine || demoMode) return;
  const total = targets.length;
  const found = new Map();
  let position = 0;
  let done = 0;
  const worker = async () => {
    while (position < total) {
      const book = targets[position];
      position += 1;
      let cover = "";
      try {
        const response = await fetch(`/api/catalog/isbn/${encodeURIComponent(book.isbn)}`);
        if (response.ok) cover = String((await response.json()).cover || "");
      } catch (error) {
        console.warn("Katalóg TyCitaj neodpovedá.", error);
      }
      if (!cover) cover = await openLibraryCoverByIsbn(book.isbn);
      if (cover) found.set(book.id, cover);
      done += 1;
      if (total >= 10 && done % 5 === 0 && done < total) showToast(`Dopĺňam obálky: ${done} / ${total}`, "ok");
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (!found.size) return;
  let filled = 0;
  await withLibraryBatch(async () => {
    for (const [id, cover] of found) {
      const current = books.find((book) => book.id === id);
      if (!current || current.cover) continue;
      try {
        await api(`/api/books/${encodeURIComponent(id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...current, cover }) });
        filled += 1;
      } catch (error) {
        console.warn("Obálku sa nepodarilo uložiť.", error);
      }
    }
  });
  if (filled) showToast(`Obálky doplnené: ${filled}.`, "ok");
}

async function applySharedBooksNow(shelfName, sharedBooks, previousKeys) {
  const keys = [...new Set((sharedBooks || []).map(shareBookKey))].slice(0, 1000);
  const before = new Set(Array.isArray(previousKeys) ? previousKeys : []);
  const now = new Set(keys);
  const onShelf = (book) => bookTags(book).some((tag) => sameName(tag, shelfName));
  let added = 0;
  const tagChanges = new Map();
  const seen = new Set();
  const created = [];
  // Progress is shown only for a larger batch of new books, not for a routine sync.
  const fresh = keys.filter((key) => !before.has(key)).length;
  let processed = 0;
  for (const shared of sharedBooks || []) {
    const key = shareBookKey(shared);
    if (before.has(key) || seen.has(key)) continue;
    seen.add(key);
    processed += 1;
    if (fresh >= 20 && processed % 10 === 0) {
      showToast(`Pridávam knihy: ${processed} / ${fresh}`, "ok");
      await new Promise((resolve) => setTimeout(resolve));
    }
    const local = findLocalDuplicate(shared);
    if (local) {
      if (!onShelf(local)) {
        tagChanges.set(local.id, { book: local, tags: [...bookTags(local), shelfName] });
        added += 1;
      }
      continue;
    }
    try {
      const book = await api("/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...shared, tags: [shelfName], status: "Chcem čítať", ownership: "Nevlastním", format: "Mäkká väzba" })
      });
      if (book && book.id) created.push(book);
      added += 1;
    } catch (error) {
      console.warn("Knihu zo zdieľaného zoznamu sa nepodarilo pridať.", error);
    }
  }
  let removed = 0;
  const gone = [...before].filter((key) => !now.has(key));
  if (gone.length) {
    const goneSet = new Set(gone);
    for (const book of books) {
      if (!onShelf(book) || !goneSet.has(shareBookKey(book))) continue;
      tagChanges.set(book.id, { book, tags: bookTags(book).filter((tag) => !sameName(tag, shelfName)) });
      removed += 1;
    }
  }
  if (tagChanges.size) await updateBookTags([...tagChanges.values()]);
  return { added, removed, keys, created };
}

export async function openPendingSharedList() {
  const id = localStorage.getItem("tycitaj-pending-share");
  if (!id || demoMode || !currentAccount || !navigator.onLine) return;
  await waitForShelves();
  localStorage.removeItem("tycitaj-pending-share");
  let share;
  try {
    share = await api(`/api/shares/${encodeURIComponent(id)}`);
  } catch (error) {
    showToast(error.message || "Zdieľaný zoznam sa nepodarilo otvoriť.", "warn");
    return;
  }
  if (share.mine) {
    await openOwnSharedList(share);
    return;
  }
  // The shelf already follows changes: nothing is asked, it is just updated at once and opened.
  const shareIds = [share.id, ...(share.previousIds || [])];
  const followedShelf = customShelves.find((shelf) => shelf.kind === "tag" && shareIds.includes(shelf.shareId) && shelf.follow);
  if (followedShelf) {
    followSyncAt = 0;
    await syncFollowedShelves();
    setShelfKey(`shelf:${followedShelf.id}`);
    localStorage.setItem("tycitaj-shelf", shelfKey);
    showView("shelf");
    render();
    showToast(`Poličku „${followedShelf.name}“ už máš a odoberá zmeny. Je aktuálna.`, "ok");
    return;
  }
  // A shared shelf is added as a shelf with the same name: new books go to Chcem čítať,
  // books the recipient already has only get the shelf tag. The shelf then shows the same as at the author.
  const owner = share.ownerName ? ` od používateľa ${share.ownerName}` : "";
  const existingShelf = customShelves.find((shelf) => shelf.kind === "tag" && sameName(shelf.name, share.title));
  const shelfName = existingShelf ? existingShelf.name : uniqueShelfName(share.title, share.ownerName);
  const owned = [...new Map(share.books.map((book) => findLocalDuplicate(book)).filter(Boolean).map((book) => [book.id, book])).values()];
  const fresh = share.books.filter((book) => !findLocalDuplicate(book));
  const details = [`Polička „${shelfName}“${owner}: ${formatBookCount(share.books.length)}.`];
  if (fresh.length) details.push(`Nové knihy (${fresh.length}) pribudnú do stavu Chcem čítať.`);
  if (owned.length) details.push(`Už máš v knižnici: ${formatBookCount(owned.length)}, tie sa len pridajú na poličku.`);
  const confirmed = await askConfirm({
    title: existingShelf ? `Doplniť poličku „${shelfName}“?` : `Pridať poličku „${shelfName}“?`,
    message: details.map(translateUi).join(" "),
    confirmLabel: existingShelf ? "Doplniť poličku" : "Pridať poličku",
    tone: "primary",
    choices: [
      { value: "follow", label: "Odoberať zmeny", hint: "Keď autor poličku zmení, zmení sa aj u teba. Knihy v knižnici ti ostanú." },
      { value: "copy", label: "Len kópia", hint: "Knihy sa prevezmú raz. Ďalšie zmeny autora sa ťa netýkajú." }
    ]
  });
  if (!confirmed) return;
  const follow = confirmChoice() !== "copy";
  try {
    let shelf = existingShelf;
    const link = follow ? { shareId: share.id, follow: true, syncedKeys: [] } : {};
    if (!shelf) {
      shelf = { id: createLocalId(), name: shelfName, kind: "tag", ...link };
      await saveShelves([...customShelves, shelf]);
    }
    const before = books.filter((book) => bookTags(book).some((tag) => sameName(tag, shelfName))).length;
    const result = await applySharedBooks(shelfName, share.books, []);
    const updatedShelf = { ...shelf, ...link, ...(follow ? { syncedKeys: result.keys } : {}) };
    await saveShelves(customShelves.map((item) => item.id === shelf.id ? updatedShelf : item));
    await loadBooks();
    const added = Math.max(0, books.filter((book) => bookTags(book).some((tag) => sameName(tag, shelfName))).length - before);
    setShelfKey(`shelf:${shelf.id}`);
    localStorage.setItem("tycitaj-shelf", shelfKey);
    showView("shelf");
    render();
    showToast(`Polička „${shelfName}“ je pridaná (${follow ? "odoberá zmeny" : "kópia"}). Na poličku pribudlo: ${added}.`, "ok");
  } catch (error) {
    showToast(`Poličku sa nepodarilo pridať: ${error.message}`);
  }
}

// The author opened their own shared link. If they deleted the shelf meanwhile, restoring it is offered:
// the shelf comes back with the same ID, so the link and the recipients who follow changes stay connected.
async function openOwnSharedList(share) {
  const existing = allCustomShelves().find((shelf) => shelf.key === share.shelfKey);
  if (existing) {
    setShelfKey(existing.key);
    localStorage.setItem("tycitaj-shelf", shelfKey);
    showView("shelf");
    render();
    showToast(`„${existing.name}“ je tvoja zdieľaná polička.`, "ok");
    return;
  }
  const confirmed = await askConfirm({
    title: `Obnoviť poličku „${share.title}“?`,
    message: translateUi(`Polička už v tvojej knižnici nie je, odkaz na ňu však stále funguje (${formatBookCount(share.books.length)}). Vyber, čo s ňou urobiť.`),
    confirmLabel: "Potvrdiť",
    tone: "primary",
    choices: [
      { value: "restore", label: "Obnoviť poličku", hint: "Polička sa vráti s knihami zo zdieľaného zoznamu. Odkaz ostane platný." },
      { value: "stop", label: "Prestať zdieľať", hint: "Odkaz prestane fungovať pre každého, komu bol poslaný." }
    ]
  });
  if (!confirmed) return;
  if (confirmChoice() === "stop") {
    try {
      await api(`/api/shares/${encodeURIComponent(share.id)}`, { method: "DELETE" });
      ownSharesCache = null;
      showToast("Polička sa už nezdieľa.", "ok");
    } catch (error) {
      showToast(`Zdieľanie sa nepodarilo zrušiť: ${error.message}`);
    }
    return;
  }
  try {
    const storedId = String(share.shelfKey || "").replace(/^shelf:/, "");
    const id = /^[\w-]{1,60}$/.test(storedId) && !customShelves.some((shelf) => shelf.id === storedId) ? storedId : createLocalId();
    const existingTag = customShelves.find((shelf) => shelf.kind === "tag" && sameName(shelf.name, share.title));
    const name = existingTag ? existingTag.name : uniqueShelfName(share.title, "");
    const shelf = existingTag || { id, name, kind: "tag" };
    if (!existingTag) await saveShelves([...customShelves, shelf]);
    await applySharedBooks(name, share.books, []);
    await loadBooks();
    // If the shelf could not come back with the original ID, the share is connected to the new shelf.
    if (`shelf:${shelf.id}` !== share.shelfKey) {
      await api("/api/shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shareId: share.id, shelfKey: `shelf:${shelf.id}`, title: name, showName: share.showName, ownerName: shareOwnerName(), books: share.books })
      });
    }
    ownSharesCache = null;
    setShelfKey(`shelf:${shelf.id}`);
    localStorage.setItem("tycitaj-shelf", shelfKey);
    showView("shelf");
    render();
    showToast(`Polička „${name}“ je obnovená. Zdieľaný odkaz platí ďalej.`, "ok");
  } catch (error) {
    showToast(`Poličku sa nepodarilo obnoviť: ${error.message}`);
  }
}

// An imported variable is read-only: other files change these through the functions below.
export function setFollowSyncAt(value) {
  followSyncAt = value;
}

export function setOwnSharesCache(value) {
  ownSharesCache = value;
}

// Runs once at start-up, called from app/main.js: listeners and first values.
export function setupShelfSharing() {
  pendingShareParam = new URLSearchParams(window.location.search).get("share");

  if (pendingShareParam && /^[A-Za-z0-9_-]{6,120}$/.test(pendingShareParam)) {
    localStorage.setItem("tycitaj-pending-share", pendingShareParam);
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete("share");
    history.replaceState(history.state, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void syncFollowedShelves();
      return;
    }
    // The author leaves the app: a pending change of a shared shelf is sent at once.
    if (shareRefreshTimer) {
      clearTimeout(shareRefreshTimer);
      shareRefreshTimer = 0;
      void refreshOwnShares();
    }
  });

  setInterval(() => {
    if (document.visibilityState === "visible") void syncFollowedShelves();
  }, 2 * 60 * 1000);

  $("#share-dialog-close").addEventListener("click", () => $("#share-dialog").close());

  $("#share-publish").addEventListener("click", publishShare);

  $("#share-stop").addEventListener("click", stopShare);

  $("#share-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("#share-link").value);
      showToast("Odkaz je skopírovaný.", "ok");
    } catch {
      $("#share-link").select();
      showToast("Odkaz označ a skopíruj ručne.");
    }
  });

  $("#share-send").addEventListener("click", () => {
    navigator.share({ title: $("#share-dialog-title").textContent, url: $("#share-link").value }).catch(() => {});
  });
}
