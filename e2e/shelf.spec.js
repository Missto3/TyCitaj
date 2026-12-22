const { test, expect } = require("@playwright/test");
const { openDemo, openView, settle } = require("./helpers");

// Opens the 3D shelf with its look panel.
async function openShelfSheet(page) {
  await openView(page, "shelf");
  if (await page.locator("#shelf-style-button").isHidden()) await page.locator("#shelf-view-toggle").click();
  await expect(page.locator(".spine-shelf .spine").first()).toBeVisible();
  await page.locator("#shelf-style-button").click();
  const sheet = page.locator("#shelf-sheet");
  await expect(sheet).toBeVisible();
  await settle(page, sheet);
  return sheet;
}

const tab = (page, id) => page.locator(`#shelf-sheet [data-sheet-tab="${id}"]`);
const spineIds = (page) => page.locator(".spine-shelf .spine").evaluateAll((spines) => spines.map((spine) => spine.dataset.book3d));

test("look panel keeps its height on every tab", async ({ page }) => {
  const errors = await openDemo(page);
  const sheet = await openShelfSheet(page);
  const height = (await sheet.boundingBox()).height;
  for (const id of ["order", "wood", "lights", "books", "decor"]) {
    await tab(page, id).click();
    await expect(tab(page, id)).toHaveAttribute("aria-selected", "true");
    expect((await sheet.boundingBox()).height).toBe(height);
  }
  expect(errors).toEqual([]);
});

test("figure goes behind the tapped book and the book does not open", async ({ page }) => {
  const errors = await openDemo(page);
  await openShelfSheet(page);
  await tab(page, "decor").click();
  await page.locator("#shelf-sheet [data-figure]").first().click();
  await page.locator(".spine-shelf .spine").first().click();
  await expect(page.locator(".spine-shelf .shelf-decor")).toHaveCount(1);
  await expect(page.locator("#book3d-dialog")).toBeHidden();
  // The figure stands right after the book that was tapped.
  const order = await page.locator(".spine-shelf > *").evaluateAll((items) => items.map((item) => item.className.split(" ")[0]));
  expect(order.indexOf("shelf-decor")).toBe(order.indexOf("spine") + 1);
  expect(errors).toEqual([]);
});

test("two taps move a book to the place of the other", async ({ page }) => {
  const errors = await openDemo(page);
  await openShelfSheet(page);
  await tab(page, "order").click();
  const before = await spineIds(page);
  await page.locator(".spine-shelf .spine").nth(0).click();
  await expect(page.locator(".spine-shelf .spine.is-moving")).toHaveCount(1);
  await page.locator(".spine-shelf .spine").nth(1).click();
  await expect.poll(() => spineIds(page)).toEqual([before[1], before[0], ...before.slice(2)]);
  await expect(page.locator("#book3d-dialog")).toBeHidden();
  expect(errors).toEqual([]);
});

test("wood, wall and lights show on the shelf; undo brings the old look back", async ({ page }) => {
  const errors = await openDemo(page);
  const sheet = await openShelfSheet(page);
  const shelf = page.locator(".spine-shelf").first();
  const wood = await shelf.getAttribute("data-wood");
  const wall = await shelf.getAttribute("data-wall");
  await expect(page.locator("#shelf-sheet-undo")).toBeDisabled();

  await tab(page, "wood").click();
  await page.locator('#shelf-sheet [data-shelf-wood][aria-pressed="false"]').first().click();
  await page.locator('#shelf-sheet [data-shelf-wall][aria-pressed="false"]').first().click();
  await tab(page, "lights").click();
  await page.locator('#shelf-sheet [data-shelf-lights][aria-pressed="false"]').first().click();
  await tab(page, "books").click();
  await page.locator('#shelf-sheet [data-shelf-toggle="even"]').click();
  await expect(page.locator('#shelf-sheet [data-shelf-toggle="even"]')).toHaveAttribute("aria-checked", "true");

  await expect(shelf).not.toHaveAttribute("data-wood", wood);
  await expect(shelf).not.toHaveAttribute("data-wall", wall);
  await expect(shelf).toHaveAttribute("data-lights", /.+/);
  const heights = await page.locator(".spine-shelf .spine").evaluateAll((spines) => new Set(spines.map((spine) => spine.style.getPropertyValue("--spine-h"))).size);
  expect(heights).toBe(1);

  await page.locator("#shelf-sheet-undo").click();
  await expect(shelf).toHaveAttribute("data-wood", wood);
  await expect(shelf).toHaveAttribute("data-wall", wall);
  await expect(shelf).not.toHaveAttribute("data-lights", /.+/);

  await page.locator("#shelf-sheet-done").click();
  await expect(sheet).toBeHidden();
  // Outside the panel a tap on a book opens it again.
  await page.locator(".spine-shelf .spine").first().click();
  await expect(page.locator("#book3d-dialog")).toBeVisible();
  expect(errors).toEqual([]);
});

test("wood has a colour and a board style; figures are drawn pictures", async ({ page }) => {
  const errors = await openDemo(page);
  await openShelfSheet(page);
  const shelf = page.locator(".spine-shelf").first();
  await tab(page, "wood").click();
  await expect(page.locator("#shelf-sheet .look-title")).toHaveText(["Farba", "Štýl", "Zadná stena"]);
  await expect(shelf).toHaveAttribute("data-grain", "classic");
  await page.locator('#shelf-sheet [data-shelf-grain="rustic"]').click();
  await expect(shelf).toHaveAttribute("data-grain", "rustic");
  await expect(page.locator('#shelf-sheet [data-shelf-grain="rustic"]')).toHaveAttribute("aria-pressed", "true");

  await tab(page, "decor").click();
  const figures = page.locator("#shelf-sheet [data-figure]");
  expect(await figures.count()).toBeGreaterThan(25);
  expect(await page.locator("#shelf-sheet [data-figure] svg").count()).toBe(await figures.count());
  await page.locator('#shelf-sheet [data-figure="sword"]').click();
  await page.locator(".spine-shelf .spine").first().click();
  await expect(page.locator(".spine-shelf .shelf-decor svg")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("books can be ordered by their height on the shelf", async ({ page }) => {
  const errors = await openDemo(page);
  await openShelfSheet(page);
  // The demo opens on a shelf with two books; all books give something to sort.
  await tab(page, "order").click();
  await page.locator('#shelf-sheet [data-shelf-order="height"]').click();
  const heights = await page.locator(".spine-shelf .spine").evaluateAll((spines) => spines.map((spine) => Number.parseInt(spine.style.getPropertyValue("--spine-h"), 10)));
  expect(heights.length).toBeGreaterThan(1);
  expect(heights).toEqual([...heights].sort((left, right) => right - left));
  expect(errors).toEqual([]);
});

test("books at rest on the 3D shelf are flat (no graphics layer per book)", async ({ page }) => {
  // As 3D solids 155 books made 942 layers and the shelf stuttered on every switch and scroll.
  await openDemo(page);
  await openView(page, "shelf");
  if (await page.locator("#shelf-style-button").isHidden()) await page.locator("#shelf-view-toggle").click();
  await page.locator("#search").fill("a");
  await expect.poll(() => page.locator(".spine-shelf .spine").count()).toBeGreaterThan(5);
  await page.mouse.move(5, 5);
  const solid = await page.locator(".spine-shelf .spine").evaluateAll((spines) => spines.filter((spine) => {
    const side = spine.querySelector(".sp-side");
    return getComputedStyle(spine).transform !== "none" || getComputedStyle(spine).transformStyle !== "flat" || getComputedStyle(side).display !== "none" ||
      getComputedStyle(spine.querySelector(".sp-top")).transform !== "none";
  }).length);
  expect(solid).toBe(0);
  // The strip of page tops is still drawn above every book.
  expect(await page.locator(".spine-shelf .spine .sp-top").first().evaluate((top) => top.getBoundingClientRect().height)).toBeGreaterThan(4);
});
