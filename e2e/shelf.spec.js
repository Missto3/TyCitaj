const { test, expect } = require("@playwright/test");
const { openDemo, openView, chooseInShelfMenu, showSpines, settle } = require("./helpers");

// Opens the 3D shelf with its look panel.
async function openShelfSheet(page) {
  await openView(page, "shelf");
  await showSpines(page);
  await expect(page.locator(".spine-shelf .spine").first()).toBeVisible();
  await chooseInShelfMenu(page, "#shelf-style-button");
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
  await showSpines(page);
  // The 3D shelf shows no search until it is chosen in the menu.
  await expect(page.locator("#search")).toBeHidden();
  await chooseInShelfMenu(page, "#shelf-find");
  await expect(page.locator("#search")).toBeFocused();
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

test("lights can hang as icicles; a figure can sit on the edge and a lamp glows", async ({ page }) => {
  const errors = await openDemo(page);
  await openShelfSheet(page);
  const shelf = page.locator(".spine-shelf");
  await page.locator('[data-figure="gnome-sit"]').click();
  await shelf.locator(".spine").first().click();
  await page.locator('[data-figure="moon-lamp"]').click();
  await shelf.locator(".spine").first().click();
  await expect(shelf.locator(".shelf-decor.is-sitting")).toHaveCount(1);
  await expect(shelf.locator(".shelf-decor[data-glow]")).toHaveCount(1);
  // The sitting figure reaches below the top of the board it sits on.
  const sitting = await shelf.locator(".shelf-decor.is-sitting").boundingBox();
  const standing = await shelf.locator(".shelf-decor[data-glow]").boundingBox();
  expect(sitting.y + sitting.height).toBeGreaterThan(standing.y + standing.height + 8);
  await page.locator('[data-sheet-tab="lights"]').click();
  // Choosing a shape switches the lights on.
  await page.locator('[data-shelf-light-shape="icicle"]').click();
  await expect(shelf).toHaveAttribute("data-light-shape", "icicle");
  await expect(shelf).toHaveAttribute("data-lights", "warm");
  await expect(page.locator('[data-shelf-light-shape="icicle"]')).toHaveAttribute("aria-checked", "true");
  // Bulbs in a shape are cut out of the colours by a picture; round ones are not.
  expect(await shelf.evaluate((element) => getComputedStyle(element, "::before").maskImage)).toBe("none");
  await page.locator('[data-shelf-light-bulb="star"]').click();
  await expect(shelf).toHaveAttribute("data-light-bulb", "star");
  expect(await shelf.evaluate((element) => getComputedStyle(element, "::before").maskImage)).toContain("svg");
  // A lamp stands about half as high as a book, not as a crumb next to it.
  const lamp = await shelf.locator(".shelf-decor[data-glow]").boundingBox();
  const book = await shelf.locator(".spine").first().boundingBox();
  expect(lamp.height).toBeGreaterThan(book.height * .45);
  expect(errors).toEqual([]);
});

// Presses on the middle of the first element, moves in steps to a point and lets go, like a hand with a mouse.
async function dragTo(page, from, x, y) {
  await from.scrollIntoViewIfNeeded();
  const box = await from.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 - 6, { steps: 3 });
  await page.mouse.move(x, y, { steps: 8 });
}

test("a book is dragged to a new place and does not open", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "shelf");
  await page.locator("#shelf-chips .shelf-chip", { hasText: "Prečítané" }).click();
  await openShelfSheet(page);
  await tab(page, "order").click();
  const before = await spineIds(page);
  expect(before.length).toBeGreaterThan(2);
  const last = await page.locator(".spine-shelf .spine").nth(2).boundingBox();
  // The first book is carried behind the third one.
  await dragTo(page, page.locator(".spine-shelf .spine").first(), last.x + last.width - 3, last.y + last.height / 2);
  await expect(page.locator(".shelf-drag-ghost")).toHaveCount(1);
  await expect(page.locator(".spine-shelf .shelf-drop-mark")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".shelf-drag-ghost")).toHaveCount(0);
  await expect.poll(() => spineIds(page)).toEqual([before[1], before[2], before[0], ...before.slice(3)]);
  await expect(page.locator("#book3d-dialog")).toBeHidden();
  await expect(page.locator(".spine-shelf .spine.is-moving")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a figure is dragged from the panel onto the shelf, along the shelf and off it", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "shelf");
  await page.locator("#shelf-chips .shelf-chip", { hasText: "Prečítané" }).click();
  await openShelfSheet(page);
  await tab(page, "decor").click();
  const order = () => page.locator(".spine-shelf > :is(.spine, .shelf-decor)").evaluateAll((items) => items.map((item) => item.classList.contains("spine") ? "book" : "figure"));
  const second = await page.locator(".spine-shelf .spine").nth(1).boundingBox();
  await dragTo(page, page.locator('#shelf-sheet [data-figure="moon-lamp"]'), second.x + second.width - 2, second.y + second.height / 2);
  await page.mouse.up();
  await expect(page.locator(".spine-shelf .shelf-decor")).toHaveCount(1);
  expect((await order()).slice(0, 4)).toEqual(["book", "book", "figure", "book"]);
  // Along the shelf: in front of the first book.
  await page.locator(".spine-shelf .shelf-decor").scrollIntoViewIfNeeded();
  const first = await page.locator(".spine-shelf .spine").first().boundingBox();
  await dragTo(page, page.locator(".spine-shelf .shelf-decor"), first.x + 2, first.y + first.height / 2);
  await page.mouse.up();
  await expect.poll(async () => (await order())[0]).toBe("figure");
  await expect(page.locator(".spine-shelf .shelf-decor")).toHaveCount(1);
  // Let go over the panel: the figure leaves the shelf.
  const sheet = await page.locator("#shelf-sheet").boundingBox();
  await dragTo(page, page.locator(".spine-shelf .shelf-decor"), sheet.x + sheet.width / 2, sheet.y + 120);
  await page.mouse.up();
  await expect(page.locator(".spine-shelf .shelf-decor")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe("finger", () => {
  test.use({ hasTouch: true });

  test("a finger carries a book after a short hold; a quick swipe still scrolls", async ({ page }) => {
    const errors = await openDemo(page);
    await openView(page, "shelf");
  await page.locator("#shelf-chips .shelf-chip", { hasText: "Prečítané" }).click();
    await openShelfSheet(page);
    await tab(page, "order").click();
    const before = await spineIds(page);
    const touch = await page.context().newCDPSession(page);
    const finger = (type, x, y) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    const from = await page.locator(".spine-shelf .spine").first().boundingBox();
    const to = await page.locator(".spine-shelf .spine").nth(1).boundingBox();
    const startX = from.x + from.width / 2;
    const startY = from.y + from.height / 2;
    // A swipe without a hold picks nothing up.
    await finger("touchStart", startX, startY);
    await finger("touchMove", startX, startY - 40);
    await finger("touchEnd");
    await expect(page.locator(".shelf-drag-ghost")).toHaveCount(0);
    expect(await spineIds(page)).toEqual(before);
    // The swipe leaves the page gliding for a moment; a touch during the glide belongs to the scroll.
    await page.waitForTimeout(800);
    const again = await page.locator(".spine-shelf .spine").first().boundingBox();
    const target = await page.locator(".spine-shelf .spine").nth(1).boundingBox();
    await finger("touchStart", again.x + again.width / 2, again.y + again.height / 2);
    await page.waitForTimeout(350);
    await expect(page.locator(".shelf-drag-ghost")).toHaveCount(1);
    for (const step of [0.3, 0.6, 1]) {
      await finger("touchMove", again.x + again.width / 2 + (target.x + target.width - 3 - again.x - again.width / 2) * step, again.y + again.height / 2);
    }
    await finger("touchEnd");
    await expect.poll(() => spineIds(page)).toEqual([before[1], before[0], ...before.slice(2)]);
    expect(to.width).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});

test("the wood tab offers the new colours, board styles and walls, and each shows on the shelf", async ({ page }) => {
  const errors = await openDemo(page);
  await openShelfSheet(page);
  await tab(page, "wood").click();
  await expect(page.locator("#shelf-sheet [data-shelf-wood]")).toHaveCount(14);
  await expect(page.locator("#shelf-sheet [data-shelf-grain]")).toHaveCount(4);
  await expect(page.locator("#shelf-sheet [data-shelf-wall]")).toHaveCount(8);
  const shelf = page.locator(".spine-shelf");
  const board = () => shelf.evaluate((element) => getComputedStyle(element).getPropertyValue("--plank-b").trim());
  const oak = await board();
  await page.locator('[data-shelf-wood="teal"]').click();
  expect(await board()).not.toBe(oak);
  await page.locator('[data-shelf-grain="brass"]').click();
  expect(await shelf.evaluate((element) => getComputedStyle(element).getPropertyValue("--plank-art"))).toContain("f3dc97");
  await page.locator('[data-shelf-wall="stars"]').click();
  expect(await shelf.evaluate((element) => getComputedStyle(element, "::after").backgroundImage)).toContain("svg");
  // The wall keeps its pattern under bulbs in a shape (both once wanted the same layer).
  await tab(page, "lights").click();
  await page.locator('[data-shelf-light-bulb="heart"]').click();
  expect(await shelf.evaluate((element) => getComputedStyle(element, "::after").backgroundImage)).toContain("svg");
  expect(await shelf.evaluate((element) => getComputedStyle(element, "::after").maskImage)).toContain("linear-gradient");
  expect(errors).toEqual([]);
});

test("above the shelf there are only its name and the row of shelves; the rest is in the menu", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "shelf");
  await expect(page.locator("#search")).toBeVisible();
  await showSpines(page);
  const buttons = await page.locator("#shelf-view button:visible:not(.spine):not(.shelf-decor):not([data-shelf-key])").evaluateAll((items) => items.map((item) => item.id));
  expect(buttons).toEqual(["shelf-menu-button", "shelf-more"]);
  await page.locator("#shelf-menu-button").click();
  for (const id of ["#shelf-view-toggle", "#shelf-style-button", "#shelf-find", "#shelf-find-scan", ".shelf-sort .dd-trigger"]) await expect(page.locator(`#shelf-menu ${id}`)).toBeVisible();
  await page.locator("#shelf-menu-close").click();
  // The search is hidden again the same way and leaves the shelf as it was.
  const count = await page.locator(".spine-shelf .spine").count();
  await chooseInShelfMenu(page, "#shelf-find");
  await page.locator("#search").fill("krstný");
  await expect(page.locator(".spine-shelf .spine")).toHaveCount(1);
  await chooseInShelfMenu(page, "#shelf-find");
  await expect(page.locator("#search")).toBeHidden();
  await expect(page.locator(".spine-shelf .spine")).toHaveCount(count);
  expect(errors).toEqual([]);
});
