const { test, expect } = require("@playwright/test");
const { openDemo, openView } = require("./helpers");

for (const mode of ["light", "dark"]) {
  test(`every view opens without script errors (${mode})`, async ({ page }) => {
    const errors = await openDemo(page, { mode });
    for (const view of ["shelf", "list", "stats", "reading"]) {
      await openView(page, view);
      await expect(page.locator(`#${view}-view`)).toBeVisible();
    }
    expect(errors).toEqual([]);
  });
}

test("English shows no leftover Slovak on the main screens", async ({ page }) => {
  const errors = await openDemo(page, { lang: "en" });
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator(".nav")).toContainText("Statistics");
  await openView(page, "stats");
  await expect(page.locator("#reader-level")).toContainText("Reader level");
  expect(errors).toEqual([]);
});

test("reader level opens the path dialog and closes it again", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "stats");
  await page.locator("#reader-level").click();
  const dialog = page.locator("#level-dialog");
  await expect(dialog).toBeVisible();
  await page.locator("#level-close").click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test("add book dialog opens and closes", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "shelf");
  await page.locator("#fab-add:visible, #add-button:visible").first().click();
  const dialog = page.locator("#book-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.locator("#add-chooser")).toBeVisible();
  await dialog.locator(".modal-close").first().click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test("book details, edit form, profile and list search work", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "shelf");
  await page.locator("#search").fill("duna");
  const found = page.locator("#book-grid [data-book-details]");
  await expect(found).toHaveCount(1);
  await found.click();
  const details = page.locator("#book-details-dialog");
  await expect(details).toBeVisible();
  await expect(details).toContainText("Duna");
  await details.locator("[data-detail-edit]").click();
  const form = page.locator("#book-dialog");
  await expect(form).toBeVisible();
  await expect(form.locator('[name="title"]')).toHaveValue("Duna");
  await page.locator("#cancel-form").click();
  await expect(form).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();

  await openView(page, "reading");
  await page.locator("#profile-button").click();
  await expect(page.locator("#profile-dialog")).toBeVisible();
  await page.locator("#profile-close").click();
  await expect(page.locator("#profile-dialog")).toBeHidden();

  await openView(page, "stats");
  for (const button of await page.locator("[data-stats-period]").all()) if (await button.isVisible()) await button.click();
  expect(errors).toEqual([]);
});
