const { test, expect } = require("@playwright/test");
const { openDemo, openView, openReadingScreen } = require("./helpers");

// Motion that never ends keeps the phone drawing and drains the battery. After a while without a touch nothing may move.
const running = (page) => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running")
  .map((animation) => animation.animationName || animation.transitionProperty));

test("nothing moves on any tab once the app rests", async ({ page }) => {
  test.setTimeout(90000);
  await openDemo(page);
  await openView(page, "shelf");
  if (await page.locator("#shelf-style-button").isHidden()) await page.locator("#shelf-view-toggle").click();
  await page.locator("#shelf-style-button").click();
  await page.locator('#shelf-sheet [data-sheet-tab="lights"]').click();
  await page.locator('#shelf-sheet [data-shelf-lights="xmas"]').click();
  await page.locator("#shelf-sheet-done").click();
  await expect(page.locator(".spine-shelf[data-lights]").first()).toBeVisible();
  await expect.poll(() => running(page)).toContain("shelf-lights");
  await expect(page.locator("body")).toHaveClass(/is-resting/, { timeout: 30000 });
  expect(await running(page)).toEqual([]);
  // A touch brings the lights back.
  await page.mouse.click(200, 200);
  await expect(page.locator("body")).not.toHaveClass(/is-resting/);
});

test("reading mode with the timer running rests too", async ({ page }) => {
  test.setTimeout(90000);
  await openDemo(page);
  await openReadingScreen(page);
  await expect(page.locator("#reading-screen")).toHaveClass(/is-running/);
  await expect(page.locator("body")).toHaveClass(/is-resting/, { timeout: 30000 });
  // The clock still counts, but nothing animates between the seconds.
  const before = await page.locator("#reading-screen-time").textContent();
  await expect.poll(() => running(page), { timeout: 4000 }).toEqual([]);
  await expect(page.locator("#reading-screen-time")).not.toHaveText(before);
});
