const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const { openView } = require("./helpers");
const { signInThroughServer, createDrive } = require("./signed-in");

// Export and import go through the real server (the files are made and read there), with a real session.
const titles = (drive) => (drive.library() ? drive.library().books.map((book) => book.title).sort() : []);
const SAMPLE = ["Dočítaná kniha", "Kniha na neskôr", "Skúšobná kniha"];

async function openProfile(page) {
  await openView(page, "reading");
  await page.locator("#profile-button").click();
  await expect(page.locator("#profile-dialog")).toBeVisible();
}

// Exports the library in the given format and returns the downloaded file.
async function exportLibrary(page, format, testInfo) {
  await openProfile(page);
  await page.locator(`[data-export-format="${format}"]`).click();
  const waiting = page.waitForEvent("download");
  await page.locator("#export-library").click();
  const download = await waiting;
  const file = testInfo.outputPath(`export.${format}`);
  await download.saveAs(file);
  await page.locator("#profile-close").click();
  return file;
}

// Chooses a file for import and waits for the dialog that asks what to do with it.
async function chooseImport(page, file) {
  await openProfile(page);
  await page.locator("#library-import-file").setInputFiles(file);
  await expect(page.locator("#import-confirm-dialog")).toBeVisible({ timeout: 15000 });
}

test("the server signs a visitor in and the library from Drive opens", async ({ page }) => {
  const { errors } = await signInThroughServer(page);
  await expect(page.locator(".now-hero")).toContainText("Skúšobná kniha");
  expect(errors).toEqual([]);
});

test("JSON export holds the whole library and can be added to an empty one", async ({ page, browser }, testInfo) => {
  const { errors } = await signInThroughServer(page);
  const file = await exportLibrary(page, "json", testInfo);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  expect(saved.books.map((book) => book.title).sort()).toEqual(SAMPLE);
  expect(saved.books.find((book) => book.title === "Skúšobná kniha").sessions).toHaveLength(1);
  expect(errors).toEqual([]);

  const context = await browser.newContext();
  const second = await context.newPage();
  const drive = createDrive();
  const other = await signInThroughServer(second, { drive });
  await chooseImport(second, file);
  await second.locator("#import-merge").click();
  await expect.poll(() => titles(drive), { timeout: 20000 }).toEqual(SAMPLE);
  const reading = drive.library().books.find((book) => book.title === "Skúšobná kniha");
  expect(reading.currentPage).toBe(120);
  expect(reading.sessions).toHaveLength(1);
  expect(other.errors).toEqual([]);
  await context.close();
});

test("importing the same file again adds nothing", async ({ page }, testInfo) => {
  const { errors, drive } = await signInThroughServer(page);
  const file = await exportLibrary(page, "json", testInfo);
  await chooseImport(page, file);
  await page.locator("#import-merge").click();
  await expect(page.locator("#import-confirm-dialog")).toBeHidden({ timeout: 15000 });
  await page.waitForTimeout(2500);
  expect(titles(drive)).toEqual(SAMPLE);
  expect(errors).toEqual([]);
});

test("replacing the library with a file removes the books that are not in it", async ({ page }, testInfo) => {
  const { errors, drive } = await signInThroughServer(page);
  const file = await exportLibrary(page, "json", testInfo);
  const smaller = JSON.parse(fs.readFileSync(file, "utf8"));
  smaller.books = smaller.books.filter((book) => book.title !== "Kniha na neskôr");
  const cut = testInfo.outputPath("smaller.json");
  fs.writeFileSync(cut, JSON.stringify(smaller));
  await chooseImport(page, cut);
  await page.locator("#import-confirm-accept").click();
  await expect.poll(() => titles(drive), { timeout: 20000 }).toEqual(["Dočítaná kniha", "Skúšobná kniha"]);
  expect(errors).toEqual([]);
});

test("CSV export lists every book and can be imported", async ({ page, browser }, testInfo) => {
  const { errors } = await signInThroughServer(page);
  const file = await exportLibrary(page, "csv", testInfo);
  const text = fs.readFileSync(file, "utf8");
  for (const title of SAMPLE) expect(text).toContain(title);
  expect(text.split(/\r?\n/).filter(Boolean).length).toBe(SAMPLE.length + 1);
  expect(errors).toEqual([]);

  const context = await browser.newContext();
  const second = await context.newPage();
  const drive = createDrive();
  const other = await signInThroughServer(second, { drive });
  await chooseImport(second, file);
  await second.locator("#import-merge").click();
  await expect.poll(() => titles(drive), { timeout: 20000 }).toEqual(SAMPLE);
  expect(drive.library().books.find((book) => book.title === "Dočítaná kniha").status).toBe("Prečítané");
  expect(other.errors).toEqual([]);
  await context.close();
});

test("ZIP export is a Bookmory backup and can be imported", async ({ page, browser }, testInfo) => {
  const { errors } = await signInThroughServer(page);
  const file = await exportLibrary(page, "zip", testInfo);
  const bytes = fs.readFileSync(file);
  expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");
  expect(errors).toEqual([]);

  const context = await browser.newContext();
  const second = await context.newPage();
  const drive = createDrive();
  const other = await signInThroughServer(second, { drive });
  await chooseImport(second, file);
  await second.locator("#import-merge").click();
  await expect.poll(() => titles(drive), { timeout: 20000 }).toEqual(SAMPLE);
  expect(other.errors).toEqual([]);
  await context.close();
});
