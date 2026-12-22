const { test, expect } = require("@playwright/test");
const { openView, openReadingScreen, setReadingMinutes, dragRuler } = require("./helpers");
const { signIn, createDrive, sampleLibrary } = require("./signed-in");

// The shelf tab shows one shelf at a time; the search looks only inside it.
const pickShelf = (page, name) => page.locator(`#shelf-chips [data-shelf-key="status:${name}"]`).click();
const driveBook = (drive, id) => (drive.library() ? drive.library().books.find((book) => book.id === id) : undefined);

test("library from Google Drive shows up after sign-in", async ({ page }) => {
  const { errors } = await signIn(page);
  await expect(page.locator(".now-hero")).toContainText("Skúšobná kniha");
  await openView(page, "list");
  await expect(page.locator("#list-view")).toContainText("Dočítaná kniha");
  await expect(page.locator("#list-view")).toContainText("Kniha na neskôr");
  expect(errors).toEqual([]);
});

test("a saved reading goes to Drive and a second device gets it", async ({ page, browser }) => {
  const { errors, drive } = await signIn(page);
  const screen = await openReadingScreen(page);
  await setReadingMinutes(page, 25);
  await page.locator("#reading-screen-save").click();
  await expect(page.locator("#end-page-input")).toHaveValue("120");
  await dragRuler(page, "#end-page-ruler", 300);
  await expect(page.locator("#end-page-input")).toHaveValue("150");
  await page.locator("#end-page-form button[type=submit]").click();
  await expect(screen).toBeHidden();

  await expect.poll(() => driveBook(drive, "kniha-citam").currentPage, { timeout: 15000 }).toBe(150);
  const sessions = driveBook(drive, "kniha-citam").sessions;
  expect(sessions).toHaveLength(2);
  expect(sessions.some((session) => session.minutes === 25 && session.page === 150 && session.startPage === 120)).toBe(true);
  expect(errors).toEqual([]);

  const context = await browser.newContext();
  const second = await context.newPage();
  const other = await signIn(second, { drive });
  await expect(second.locator(".now-hero")).toContainText("150");
  expect(other.errors).toEqual([]);
  await context.close();
});

test("a new reader starts empty; the first book creates the library on Drive", async ({ page }) => {
  const drive = createDrive();
  const { errors } = await signIn(page, { drive });
  await openView(page, "shelf");
  await page.locator("#fab-add:visible, #add-button:visible").first().click();
  await page.locator("#add-manual").click();
  const form = page.locator("#book-form");
  await form.locator('[name="title"]').fill("Moja prvá kniha");
  await form.locator('[name="author"]').fill("Ja Sám");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator("#book-dialog")).toBeHidden();
  await pickShelf(page, "Chcem čítať");
  await expect(page.locator("#book-grid")).toContainText("Moja prvá kniha");
  await expect.poll(() => (drive.library() ? drive.library().books.map((book) => book.title) : []), { timeout: 15000 }).toEqual(["Moja prvá kniha"]);
  expect(drive.folderId).toBe("folder-1");
  expect(errors).toEqual([]);
});

test("editing and deleting a book reaches Drive", async ({ page }) => {
  const { errors, drive } = await signIn(page);
  await openView(page, "shelf");
  await pickShelf(page, "Chcem čítať");
  await page.locator("#search").fill("neskôr");
  await page.locator("#book-grid [data-book-details]").click();
  await page.locator("#book-details-dialog [data-detail-edit]").click();
  const form = page.locator("#book-form");
  await form.locator('[name="title"]').fill("Kniha premenovaná");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator("#book-dialog")).toBeHidden();
  await expect.poll(() => driveBook(drive, "kniha-chcem").title, { timeout: 15000 }).toBe("Kniha premenovaná");

  await page.keyboard.press("Escape");
  await page.locator("#search").fill("premenovaná");
  await page.locator("#book-grid [data-book-details]").click();
  await page.locator("#book-details-dialog [data-detail-edit]").click();
  await page.locator("#delete-book").click();
  await page.locator("#confirm-accept").click();
  await expect.poll(() => driveBook(drive, "kniha-chcem"), { timeout: 15000 }).toBeUndefined();
  expect(Object.keys(drive.library().deleted)).toContain("kniha-chcem");
  expect(drive.library().books).toHaveLength(2);
  expect(errors).toEqual([]);
});

test("a new shelf is saved to Drive", async ({ page }) => {
  const { errors, drive } = await signIn(page);
  await openView(page, "shelf");
  await page.locator("#shelf-more").click();
  await page.locator("[data-shelf-new]").click();
  await expect(page.locator("#shelf-dialog")).toBeVisible();
  await page.locator("#shelf-name").fill("Vianočné darčeky");
  await page.locator("#shelf-form button[type=submit]").click();
  await expect.poll(() => drive.library().shelves.map((shelf) => shelf.name), { timeout: 15000 }).toEqual(["Vianočné darčeky"]);
  expect(errors).toEqual([]);
});

test("wrong completion dates are offered for repair once and removed", async ({ page }) => {
  // A read book without a date got today's noon as its date when it was edited (fixed on 2026-12-22).
  const library = sampleLibrary();
  const noon = new Date(); noon.setHours(12, 0, 0, 0);
  const read = library.books.find((book) => book.id === "kniha-precitana");
  const before = { ...read, completedAt: "" };
  read.completedAt = noon.toISOString();
  const drive = createDrive(library);
  const { errors } = await signIn(page, { drive, server: { backupLists: [[before]] } });
  await expect(page.locator("#confirm-dialog")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#confirm-dialog")).toContainText("Opraviť dátumy prečítania?");
  await page.locator("#confirm-accept").click();
  await expect.poll(() => driveBook(drive, "kniha-precitana").completedAt || "", { timeout: 15000 }).toBe("");
  expect(driveBook(drive, "kniha-precitana").status).toBe("Prečítané");
  expect(errors).toEqual([]);
});

test.describe("offline", () => {
  test.use({ serviceWorkers: "allow" });

  test("the library opens offline and a change made offline is sent after reconnecting", async ({ page, context }) => {
    const { drive } = await signIn(page);
    await expect(page.locator(".now-hero")).toContainText("Skúšobná kniha");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator(".now-hero")).toContainText("Skúšobná kniha", { timeout: 15000 });
    const screen = await openReadingScreen(page);
    await setReadingMinutes(page, 10);
    await page.locator("#reading-screen-save").click();
    await dragRuler(page, "#end-page-ruler", 100);
    await expect(page.locator("#end-page-input")).toHaveValue("130");
    await page.locator("#end-page-form button[type=submit]").click();
    await expect(screen).toBeHidden();
    await expect(page.locator(".now-hero")).toContainText("130");
    expect(driveBook(drive, "kniha-citam").currentPage).toBe(120);

    await context.setOffline(false);
    await expect.poll(() => driveBook(drive, "kniha-citam").currentPage, { timeout: 30000 }).toBe(130);
  });
});
