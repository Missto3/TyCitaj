// The library that was stored on this server before the move to Google Drive, and its routes.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { dataFile, primaryEmail } = require("./config");
const { readLibraryFile, serializedWrite, userLibraryFile } = require("./storage");
const {
  duplicateBookError, findDuplicateBook, legacyFormats, legacyStatuses, normalizeBook, normalizeShelves,
  withUniqueBookIds
} = require("./book-model");
const { isMigratedToDrive, migratedUsers, readDriveAccount, writeDriveAccount } = require("./drive");
const { readTimerState, timerStates, userTimerFile } = require("./timer");
const { rememberCatalogBooks } = require("./shared-catalog");

const legacyMigrations = new Map();

// Knižnica uložená na serveri pred presunom na Drive: appka si ju raz prevezme a potom ju server zmaže.
async function sendLegacyLibrary(req, res, next) {
  try {
    if (await isMigratedToDrive(req.user.email)) return res.json({ migrated: true, books: [] });
    const data = await readLibrary(req.user.email);
    // Knihy s rovnakým ID by sa v appke zliali do jednej; každá dostane vlastné ID.
    res.json({ migrated: false, books: withUniqueBookIds(data.books).books, shelves: normalizeShelves(data.shelves), timer: await readTimerState(req.user.email) });
  } catch (error) {
    next(error);
  }
}

// Záloha knižnice, ktorá ostala na serveri po presune na Drive (library-pred-drive-*.json).
// Appka z nej obnoví knihy, ktoré pri presune zmizli (zlúčenie kníh s rovnakým ID).
async function sendLegacyBackups(req, res, next) {
  try {
    const email = req.user.email;
    const candidates = [];
    const collect = async (dir, prefix) => {
      let files;
      try {
        files = await fs.readdir(dir);
      } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
      }
      for (const file of files) {
        if (file.startsWith(`${prefix}-pred-drive-`) && file.endsWith(".json")) candidates.push(path.join(dir, file));
      }
    };
    await collect(path.dirname(userLibraryFile(email)), "library");
    if (String(email).trim().toLowerCase() === primaryEmail) await collect(path.dirname(dataFile), path.basename(dataFile, ".json"));
    const lists = [];
    for (const file of candidates.sort().reverse().slice(0, 3)) {
      try {
        lists.push((await readLibraryFile(file)).books);
      } catch (error) {
        console.warn("Zálohu knižnice sa nepodarilo prečítať:", path.basename(file), error.message);
      }
    }
    res.json({ lists });
  } catch (error) {
    next(error);
  }
}

async function finishLegacyMigration(req, res, next) {
  try {
    const email = req.user.email;
    await serializedWrite(async () => {
      const account = await readDriveAccount(email);
      await writeDriveAccount(email, { ...account, migratedAt: account.migratedAt || new Date().toISOString() });
      migratedUsers.add(email);
      // Podľa plánu presunu: pôvodná knižnica sa nemaže hneď, ostane ako záloha mimo appky,
      // kým presun nebude potvrdený; potom ju správca zmaže (súbory library-pred-drive-*.json).
      const stamp = new Date().toISOString().slice(0, 10);
      const keep = async (file) => {
        try {
          await fs.rename(file, path.join(path.dirname(file), `${path.basename(file, ".json")}-pred-drive-${stamp}.json`));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      };
      await keep(userLibraryFile(email));
      await keep(userTimerFile(email));
      if (String(email).trim().toLowerCase() === primaryEmail) await keep(dataFile);
      timerStates.delete(email);
    });
    console.log("Knižnica používateľa bola presunutá na jeho Google Drive; serverová kópia ostala ako záloha.");
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
}

// Po presune na Drive server knižnicu nemá; staršia appka dostane jasnú hlášku namiesto prázdnej knižnice.
async function refuseMigratedLibrary(req, res, next) {
  try {
    if (req.originalUrl.startsWith("/api/import/preview")) return next();
    if (await isMigratedToDrive(req.user.email)) {
      return res.status(410).json({ error: "Knižnica je uložená na tvojom Google Drive. Aktualizuj appku TyCitaj." });
    }
    next();
  } catch (error) {
    next(error);
  }
}

async function readLibrary(email) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const filePath = userLibraryFile(normalizedEmail);
  try {
    return await readLibraryFile(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  if (normalizedEmail !== primaryEmail) return { version: 1, books: [] };

  let migration = legacyMigrations.get(filePath);
  if (!migration) {
    migration = (async () => {
      try {
        return await readLibraryFile(filePath);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }

      let legacy;
      try {
        legacy = await readLibraryFile(dataFile);
      } catch (error) {
        if (error.code === "ENOENT") return { version: 1, books: [] };
        throw error;
      }
      await writeLibraryFile(legacy, filePath);
      return legacy;
    })();
    legacyMigrations.set(filePath, migration);
  }

  try {
    return await migration;
  } finally {
    if (legacyMigrations.get(filePath) === migration) legacyMigrations.delete(filePath);
  }
}

async function writeLibraryFile(data, filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });

  try {
    await fs.access(filePath);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await fs.copyFile(filePath, `${filePath}.${stamp}.bak`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const temporaryFile = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporaryFile, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    await fs.rename(temporaryFile, filePath);
  } catch (error) {
    await fs.rm(temporaryFile, { force: true });
    throw error;
  }
}

async function writeLibrary(data, email) {
  await writeLibraryFile(data, userLibraryFile(email));
  rememberCatalogBooks(data.books);
}

async function listBooks(req, res, next) {
  try {
    let data = await readLibrary(req.user.email);
    if (new Set(data.books.map((book) => book.id)).size !== data.books.length) {
      // Dve rôzne knihy s rovnakým ID: ťuknutie na jednu otváralo druhú. Oprava sa uloží raz.
      data = await serializedWrite(async () => {
        const fresh = await readLibrary(req.user.email);
        const { books, duplicates } = withUniqueBookIds(fresh.books);
        if (!duplicates) return fresh;
        const repaired = { ...fresh, books };
        await writeLibrary(repaired, req.user.email);
        console.warn(`Knižnica: opravených ${duplicates} duplicitných ID kníh.`);
        return repaired;
      });
    }
    res.json(data.books.map((book) => legacyFormats.has(book.format) || legacyStatuses.has(book.status)
      ? { ...book, format: legacyFormats.get(book.format) || book.format, status: legacyStatuses.get(book.status) || book.status }
      : book));
  } catch (error) {
    next(error);
  }
}

async function listShelves(req, res, next) {
  try {
    const data = await readLibrary(req.user.email);
    res.json({ shelves: normalizeShelves(data.shelves) });
  } catch (error) {
    next(error);
  }
}

async function saveShelves(req, res, next) {
  try {
    if (!req.body || !Array.isArray(req.body.shelves)) return res.status(400).json({ error: "Chýba zoznam políc." });
    const shelves = normalizeShelves(req.body.shelves);
    await serializedWrite(async () => {
      const data = await readLibrary(req.user.email);
      await writeLibrary({ ...data, shelves }, req.user.email);
    });
    res.json({ shelves });
  } catch (error) {
    next(error);
  }
}

async function addBook(req, res, next) {
  try {
    const book = normalizeBook(req.body);
    let duplicate;
    await serializedWrite(async () => {
      const data = await readLibrary(req.user.email);
      duplicate = findDuplicateBook(data.books, book);
      if (duplicate) return;
      // Nová kniha nikdy neprevezme ID inej knihy.
      if (data.books.some((item) => item.id === book.id)) book.id = randomUUID();
      data.books.unshift(book);
      await writeLibrary(data, req.user.email);
    });
    if (duplicate) return res.status(409).json({ error: duplicateBookError(duplicate), duplicateBook: duplicate });
    res.status(201).json(book);
  } catch (error) {
    if (error.message.includes("povinný") || error.message.includes("príliš dlhý") || error.message.includes("objekt")) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
}

async function updateBook(req, res, next) {
  try {
    let updated;
    let duplicate;
    let conflictBook;
    let unchangedBook;
    const expectedUpdatedAt = req.get("if-match");
    await serializedWrite(async () => {
      const data = await readLibrary(req.user.email);
      const index = data.books.findIndex((book) => book.id === req.params.id);
      if (index < 0) return;
      unchangedBook = data.books[index];
      if (expectedUpdatedAt && (data.books[index].updatedAt || "__missing__") !== expectedUpdatedAt) {
        conflictBook = data.books[index];
        return;
      }
      updated = normalizeBook(req.body, data.books[index]);
      duplicate = findDuplicateBook(data.books, updated, updated.id);
      // Duplicita, ktorá v knižnici už bola, neblokuje úpravu (napr. uloženie čítania); blokuje sa len nová.
      if (duplicate && findDuplicateBook(data.books, data.books[index], updated.id) === duplicate) duplicate = null;
      if (duplicate) return;
      data.books[index] = updated;
      await writeLibrary(data, req.user.email);
    });
    if (conflictBook) return res.status(409).json({ error: "Kniha sa medzitým zmenila na serveri.", currentBook: conflictBook });
    if (!updated) return res.status(404).json({ error: "Kniha sa nenašla." });
    if (duplicate) return res.status(409).json({
      error: duplicateBookError(duplicate),
      duplicateBook: duplicate,
      currentBook: unchangedBook
    });
    res.json(updated);
  } catch (error) {
    if (error.message.includes("povinný") || error.message.includes("príliš dlhý") || error.message.includes("objekt")) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
}

async function deleteBook(req, res, next) {
  try {
    let removed = false;
    let conflictBook;
    const expectedUpdatedAt = req.get("if-match");
    await serializedWrite(async () => {
      const data = await readLibrary(req.user.email);
      const currentBook = data.books.find((book) => book.id === req.params.id);
      if (currentBook && expectedUpdatedAt && (currentBook.updatedAt || "__missing__") !== expectedUpdatedAt) {
        conflictBook = currentBook;
        return;
      }
      const remaining = data.books.filter((book) => book.id !== req.params.id);
      if (remaining.length === data.books.length) return;
      data.books = remaining;
      await writeLibrary(data, req.user.email);
      removed = true;
    });
    if (conflictBook) return res.status(409).json({ error: "Kniha sa medzitým zmenila na serveri.", currentBook: conflictBook });
    if (!removed) return res.status(404).json({ error: "Kniha sa nenašla." });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

module.exports = {
  addBook, deleteBook, finishLegacyMigration, listBooks, listShelves, readLibrary, refuseMigratedLibrary,
  saveShelves, sendLegacyBackups, sendLegacyLibrary, updateBook, writeLibrary
};
