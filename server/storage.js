// Where a user's files live, reading a library file and the one queue all writes go through.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { dataDir } = require("./config");

let writeQueue = Promise.resolve();

function userLibraryFile(email) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!normalizedEmail) throw new Error("Pri používateľskej knižnici chýba e-mailová adresa.");
  const userId = createHash("sha256").update(normalizedEmail).digest("hex");
  return path.join(dataDir, "users", userId, "library.json");
}

async function readLibraryFile(filePath) {
  const contents = await fs.readFile(filePath, "utf8");
  const data = JSON.parse(contents);
  if (!data || !Array.isArray(data.books)) {
    throw new Error("Súbor knižnice nemá očakávaný formát.");
  }
  return data;
}

function serializedWrite(operation) {
  const result = writeQueue.then(operation);
  writeQueue = result.catch(() => {});
  return result;
}

module.exports = { readLibraryFile, serializedWrite, userLibraryFile };
