const { test, expect } = require("@playwright/test");
const { openDemo, openView } = require("./helpers");

const pickShelf = (page, name) => page.locator(`#shelf-chips [data-shelf-key="status:${name}"]`).click();
const cardTitles = (page) => page.locator("#book-grid .book-card .book-title").allTextContents();

async function chooseSort(page, value) {
  await page.locator("#shelf-menu-button").click();
  await page.locator(".shelf-sort .dd-trigger").click();
  await page.locator(`.dd-menu:visible [data-value="${value}"]`).click();
}

test("every shelf keeps its own order and offers only what suits it", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "shelf");
  await pickShelf(page, "Chcem čítať");
  // A wish list starts with the newest additions and has no "last read".
  await expect(page.locator("#shelf-sort")).toHaveValue("added");
  const wishes = await page.locator("#shelf-sort option").evaluateAll((options) => options.map((option) => option.value));
  expect(wishes).not.toContain("read");
  expect(wishes).toEqual(expect.arrayContaining(["added", "title", "author", "manual"]));
  await chooseSort(page, "title");
  const byTitle = await cardTitles(page);
  expect(byTitle).toEqual([...byTitle].sort((left, right) => left.localeCompare(right, "sk")));

  await pickShelf(page, "Prečítané");
  await expect(page.locator("#shelf-sort")).toHaveValue("completed");
  expect((await cardTitles(page))[0]).toBe("Harry Potter a Kameň mudrcov");
  await chooseSort(page, "author");

  await pickShelf(page, "Chcem čítať");
  await expect(page.locator("#shelf-sort")).toHaveValue("title");
  expect(await cardTitles(page)).toEqual(byTitle);
  await pickShelf(page, "Čítam");
  await expect(page.locator("#shelf-sort")).toHaveValue("read");
  await pickShelf(page, "Prečítané");
  await expect(page.locator("#shelf-sort")).toHaveValue("author");
  expect(errors).toEqual([]);
});

// Leaves only the books of one status in the list.
async function listStatus(page, status) {
  await openView(page, "list");
  await page.locator("#list-filter-toggle").click();
  await page.locator("#list-filter-status + .dd .dd-trigger").click();
  await page.locator(`.dd-menu:visible [data-value="${status}"]`).click();
}

test("several books get a new status at once", async ({ page }) => {
  const errors = await openDemo(page);
  await listStatus(page, "Chcem čítať");
  const cards = page.locator("#book-list .book-list-card");
  const count = await cards.count();
  await page.locator("#list-select-toggle").click();
  await expect(page.locator("#list-select-status")).toBeDisabled();
  await page.locator("#book-list [data-select-book]").nth(0).click();
  await page.locator("#book-list [data-select-book]").nth(1).click();
  await expect(page.locator("#list-select-count")).toHaveText("Označených: 2");
  await page.locator("#list-select-status").click();
  await page.locator('[data-bulk-status="Čítam"]').click();
  await expect(page.locator("#toast")).toContainText("2 knihy");
  await expect(page.locator("#list-select-bar")).toBeHidden();
  await expect(cards).toHaveCount(count - 2);
  expect(errors).toEqual([]);
});

test("a shelf has no bulk edit: holding a book there picks nothing", async ({ page }) => {
  await openDemo(page);
  await openView(page, "shelf");
  const box = await page.locator("#book-grid .book-card").first().boundingBox();
  await page.mouse.move(box.x + 40, box.y + 60);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await expect(page.locator("#list-select-bar")).toBeHidden();
  await expect(page.locator("#book-grid [data-select-book]")).toHaveCount(0);
  await page.mouse.up();
});

test("books marked as read in bulk can stay without a date", async ({ page }) => {
  await openDemo(page);
  await openView(page, "stats");
  const before = await page.locator("#reading-challenge-count").textContent();
  await listStatus(page, "Chcem čítať");
  await page.locator("#list-select-toggle").click();
  await page.locator("#list-select-all").click();
  await page.locator("#list-select-status").click();
  await page.locator('[data-bulk-status="Prečítané"]').click();
  await expect(page.locator("#confirm-dialog, dialog.confirm-dialog[open]").first()).toBeVisible();
  await page.locator("#confirm-accept").click();
  // So many finished books bring badges; the numbers are looked at after them.
  await expect(page.locator("#celebrate-dialog")).toBeVisible();
  await expect(async () => {
    if (await page.locator("#celebrate-dialog").isVisible()) await page.locator("#celebrate-close").click();
    await page.waitForTimeout(400);
    await expect(page.locator("#celebrate-dialog")).toBeHidden({ timeout: 100 });
  }).toPass({ timeout: 15000 });
  await openView(page, "stats");
  await expect(page.locator("#reading-challenge-count")).toHaveText(before);
});

test("holding a book starts the selection and deleting asks first", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "list");
  const cards = page.locator("#book-list .book-list-card");
  const count = await cards.count();
  const box = await cards.nth(0).locator("h3").boundingBox();
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.down();
  await expect(page.locator("#list-select-bar")).toBeVisible();
  await page.mouse.up();
  // Letting go neither opens the book nor cancels the pick.
  await expect(page.locator("#list-select-count")).toHaveText("Označených: 1");
  await expect(page.locator("#book-details-dialog")).toBeHidden();
  await cards.nth(2).locator("[data-select-book]").click();
  await page.locator("#list-select-delete").click();
  await page.locator("#confirm-cancel").click();
  await expect(cards).toHaveCount(count);
  await page.locator("#list-select-delete").click();
  await page.locator("#confirm-accept").click();
  await expect(cards).toHaveCount(count - 2);
  await expect(page.locator("#toast")).toContainText("2 knihy");
  expect(errors).toEqual([]);
});

test("the selection ends with another tab", async ({ page }) => {
  await openDemo(page);
  await openView(page, "list");
  await page.locator("#list-select-toggle").click();
  await openView(page, "shelf");
  await expect(page.locator("#list-select-bar")).toBeHidden();
  await openView(page, "list");
  await expect(page.locator("#list-select-bar")).toBeHidden();
});

test("a series shows owned and missing volumes and can be edited in the detail", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "list");
  await page.locator("#book-list .book-list-card", { hasText: "Štvrté krídlo" }).locator("[data-book-details]").click();
  const detail = page.locator("#book-details-content");
  await expect(detail.locator(".bd-series-row")).toHaveCount(4);
  await expect(detail.locator(".bd-series-row.is-missing")).toHaveCount(2);
  await expect(detail.locator(".bd-series-summary")).toHaveText("Prečítané 1 z 4 · chýba 2");

  await detail.locator("[data-series-edit]").click();
  await detail.locator("#series-number").fill("7");
  await detail.locator("#series-form button[type=submit]").click();
  await expect(detail.locator(".bd-series-name .bd-chip")).toHaveText("7. diel");
  // Emptying the name takes the book out of the series.
  await detail.locator("[data-series-edit]").click();
  await detail.locator("#series-name").fill("");
  await detail.locator("#series-form button[type=submit]").click();
  await expect(detail.locator(".bd-series-row")).toHaveCount(0);
  await expect(detail.locator("[data-series-edit]")).toContainText("Pridať do série");

  // A missing volume opens the form of a new book with everything known filled in.
  await page.locator("#book-details-close").click();
  await page.locator("#book-list .book-list-card", { hasText: "Železný plameň" }).locator("[data-book-details]").click();
  await detail.locator(".bd-series-row.is-missing", { hasText: "Ónyxová smršť" }).click();
  await expect(page.locator("#title")).toHaveValue("Ónyxová smršť");
  await expect(page.locator("#series")).toHaveValue("Empyreum");
  await expect(page.locator("#seriesNumber")).toHaveValue("3");
  expect(errors.filter((error) => !/Failed to load resource|ERR_FAILED/.test(error))).toEqual([]);
});
