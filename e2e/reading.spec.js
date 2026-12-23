const { test, expect } = require("@playwright/test");
const { openDemo, openReadingScreen, dragRuler, setReadingMinutes, themeColor } = require("./helpers");

test("reading mode: goal ruler, night switch and close", async ({ page }) => {
  const errors = await openDemo(page);
  const appColor = await themeColor(page);
  const screen = await openReadingScreen(page);

  // Goal: 5-minute steps under the finger.
  await expect(page.locator("#reading-goal-value")).toHaveText("Voľne");
  await dragRuler(page, "#reading-goal-ruler", 120);
  await expect(page.locator("#reading-goal-value")).toHaveText(/^\d+ min$/);
  const minutes = Number((await page.locator("#reading-goal-value").textContent()).replace(/\D/g, ""));
  expect(minutes % 5).toBe(0);
  expect(minutes).toBeGreaterThan(0);

  // Night switch recolours the system bar together with the screen.
  const dayColor = await themeColor(page);
  await page.locator("#reading-screen-dim").click();
  await expect(page.locator("#reading-screen-dim")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => themeColor(page)).not.toBe(dayColor);
  await page.locator("#reading-screen-dim").click();
  await expect.poll(() => themeColor(page)).toBe(dayColor);

  // Back to the library: screen goes away, the bar gets the app colour back.
  await page.locator("#reading-screen-close").click();
  await expect(screen).toBeHidden();
  await expect.poll(() => themeColor(page)).toBe(appColor);
  expect(errors).toEqual([]);
});

test("reading mode: the content cannot be dragged sideways", async ({ page }) => {
  await openDemo(page);
  const screen = await openReadingScreen(page);
  const width = await screen.evaluate((element) => [element.scrollWidth, element.clientWidth, document.documentElement.scrollWidth, window.innerWidth]);
  expect(width[0]).toBeLessThanOrEqual(width[1]);
  expect(width[2]).toBeLessThanOrEqual(width[3]);
});

test("reset closes reading mode and clears the stopwatch", async ({ page }) => {
  const errors = await openDemo(page);
  const screen = await openReadingScreen(page);
  await setReadingMinutes(page, 12);
  await expect(page.locator("#reading-screen-time")).toHaveText(/^00:12:/);
  await page.locator("#reading-screen-reset").click();
  await page.locator("#confirm-accept").click();
  await expect(screen).toBeHidden();
  await expect(page.locator("#timer-display")).toHaveText(/^(00:)?00:00$/);
  expect(errors).toEqual([]);
});

for (const mode of ["light", "dark"]) {
  test(`saving asks for the end page and stores it (${mode})`, async ({ page }) => {
    const errors = await openDemo(page, { mode });
    const screen = await openReadingScreen(page);
    await setReadingMinutes(page, 20);
    await page.locator("#reading-screen-save").click();

    // A reading is never saved without a page: the dialog comes first, prefilled with the start page.
    const dialog = page.locator("#end-page-dialog");
    await expect(dialog).toBeVisible();
    // The page is set with the ruler: the number field is not focused, so no keyboard comes up on a phone.
    await expect(page.locator("#end-page-input")).not.toBeFocused();
    await expect(page.locator("#end-page-cover")).toBeVisible();
    const start = Number(await page.locator("#end-page-input").inputValue());
    expect(start).toBeGreaterThan(0);

    // Same page is refused.
    await page.locator("#end-page-form button[type=submit]").click();
    await expect(page.locator("#end-page-error")).toBeVisible();
    await expect(dialog).toBeVisible();

    // The ruler moves the page: 10 px per page.
    await dragRuler(page, "#end-page-ruler", 250);
    await expect(page.locator("#end-page-input")).toHaveValue(String(start + 25));
    await page.locator("#end-page-form button[type=submit]").click();

    await expect(dialog).toBeHidden();
    await expect(screen).toBeHidden();
    await expect(page.locator("#timer-display")).toHaveText(/^(00:)?00:00$/);
    await expect(page.locator(".now-hero")).toContainText(String(start + 25));
    expect(errors).toEqual([]);
  });
}

test("the end page cannot go below the page the reading started on", async ({ page }) => {
  const errors = await openDemo(page);
  await openReadingScreen(page);
  await setReadingMinutes(page, 15);
  await page.locator("#reading-screen-save").click();
  await expect(page.locator("#end-page-dialog")).toBeVisible();
  const start = Number(await page.locator("#end-page-input").inputValue());
  // Dragging back does nothing; dragging forward still counts from the start page.
  await dragRuler(page, "#end-page-ruler", -150);
  await page.waitForTimeout(400);
  await expect(page.locator("#end-page-input")).toHaveValue(String(start));
  await dragRuler(page, "#end-page-ruler", 100);
  await expect(page.locator("#end-page-input")).toHaveValue(String(start + 10));
  // A typed lower page is refused too.
  await page.locator("#end-page-input").fill(String(start - 5));
  await page.locator("#end-page-form button[type=submit]").click();
  await expect(page.locator("#end-page-error")).toBeVisible();
  await expect(page.locator("#end-page-dialog")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the book sits inside the ring and dialogs over reading mode take its look", async ({ page }) => {
  const errors = await openDemo(page);
  await openReadingScreen(page);
  // Every corner of the cover is inside the circle.
  const fits = await page.evaluate(() => {
    const ring = document.querySelector("#reading-screen-ring").getBoundingClientRect();
    const cover = document.querySelector("#reading-screen-cover").getBoundingClientRect();
    const radius = ring.width * 0.45;
    const corner = Math.hypot(cover.width / 2, cover.height / 2);
    return { corner, radius };
  });
  expect(fits.corner).toBeLessThan(fits.radius);

  await page.locator("#reading-screen-dim").click();
  await page.locator("#reading-screen-edit").click();
  const dialog = page.locator("#timer-edit-dialog");
  await expect(dialog).toHaveClass(/rs-themed/);
  // Night was switched on a moment ago: the dialog has the night colours, not a mix from the middle of the change.
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector("#reading-screen")).color)).toBe("rgb(236, 230, 216)");
  expect(await page.evaluate(() => getComputedStyle(document.querySelector("#timer-edit-dialog")).color)).toBe("rgb(236, 230, 216)");
  await page.locator("#timer-edit-cancel").click();
  await expect(dialog).not.toHaveClass(/rs-themed/);
  expect(errors).toEqual([]);
});

test("the goal can be a clock time: read until 40 minutes from now", async ({ page }) => {
  const errors = await openDemo(page);
  await openReadingScreen(page);
  await setReadingMinutes(page, 10);
  const clockIn = (minutes) => {
    const at = new Date(Date.now() + minutes * 60000);
    return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  };
  const lengthMode = page.locator('[data-goal-mode="length"]');
  const untilMode = page.locator('[data-goal-mode="until"]');
  await expect(lengthMode).toHaveAttribute("aria-checked", "true");
  // The switch turns the same ruler into a ruler of clock times; no time picker of the phone opens.
  await untilMode.click();
  await expect(untilMode).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#reading-goal-value")).toHaveText("Voľne");
  await expect(page.locator('input[type="time"]')).toHaveCount(0);
  // The ruler goes minute by minute, 4 px each: 160 px is 40 minutes from now.
  await dragRuler(page, "#reading-goal-ruler", 160);
  await expect(page.locator("#reading-goal-value")).toHaveText(new RegExp(`^Do (${clockIn(39)}|${clockIn(40)}|${clockIn(41)})$`));
  // 10 minutes are on the timer and about 40 remain: the state line counts down to the goal.
  await expect(page.locator("#reading-screen-state")).toHaveText(/ešte (38|39|40|41) min do cieľa/);
  // Dragging on stays with clock times: it used to jump back to minutes.
  await dragRuler(page, "#reading-goal-ruler", 40);
  await expect(page.locator("#reading-goal-value")).toHaveText(new RegExp(`^Do (${clockIn(49)}|${clockIn(50)}|${clockIn(51)})$`));
  await expect(untilMode).toHaveAttribute("aria-checked", "true");
  // Back to minutes keeps the goal as a length of reading.
  await lengthMode.click();
  await expect(page.locator("#reading-goal-value")).toHaveText(/^\d+ min$/);
  await expect(lengthMode).toHaveAttribute("aria-checked", "true");
  expect(errors).toEqual([]);
});

test("saving the timer always asks for the page, also after a reading written in by hand meanwhile", async ({ page }) => {
  const errors = await openDemo(page);
  const screen = await openReadingScreen(page);
  const startPage = 219;
  await page.locator("#reading-screen-close").click();
  await expect(screen).toBeHidden();
  // While the timer runs, a reading is written in by hand: the book moves 11 pages on.
  await page.locator(".now-hero [data-book-details]").first().click();
  await page.locator("#book-details-dialog [data-detail-add-session]").click();
  await expect(page.locator("#reading-session-dialog")).toBeVisible();
  await page.locator("#reading-session-mins").fill("15");
  await page.locator("#reading-session-end-page").fill(String(startPage + 11));
  await page.locator("#reading-session-form button[type=submit]").click();
  await expect(page.locator("#reading-session-dialog")).toBeHidden();
  if (await page.locator("#celebrate-dialog").isVisible()) await page.locator("#celebrate-close").click();
  if (await page.locator("#book-details-dialog").isVisible()) await page.keyboard.press("Escape");
  // Back in reading mode the save must still ask, starting from the page the book is on now.
  await page.locator(".now-hero [data-read-now]").first().click();
  await expect(screen).toBeVisible();
  await setReadingMinutes(page, 20);
  await page.locator("#reading-screen-save").click();
  await expect(page.locator("#end-page-dialog")).toBeVisible();
  await expect(page.locator("#end-page-input")).toHaveValue(String(startPage + 11));
  expect(errors).toEqual([]);
});

test("the goal bell is as high as the switch next to it and its filled part as high as the chosen option", async ({ page }) => {
  await openDemo(page);
  await openReadingScreen(page);
  const height = (selector, pseudo) => page.locator(selector).evaluate((element, part) => part ? parseFloat(getComputedStyle(element, part).height) : element.getBoundingClientRect().height, pseudo);
  expect(await height(".rs-goal-sound")).toBe(await height(".rs-goal-mode"));
  expect(await height(".rs-goal-sound", "::before")).toBe(await height(".rs-goal-mode", "::before"));
});

// Reads for a while and saves, moving the page forward by the given number of pages.
async function readAndSave(page, minutes, pages) {
  await openReadingScreen(page);
  await setReadingMinutes(page, minutes);
  await page.locator("#reading-screen-save").click();
  await expect(page.locator("#end-page-dialog")).toBeVisible();
  await dragRuler(page, "#end-page-ruler", pages * 10);
  await page.locator("#end-page-form button[type=submit]").click();
}

test("the slip after reading shows pages, pace and streak, waits while held and goes with a tap", async ({ page }) => {
  const errors = await openDemo(page);
  await readAndSave(page, 20, 25);
  const slip = page.locator(".session-slip");
  await expect(slip).toBeVisible();
  await expect(slip.locator(".session-slip-figures span").nth(0)).toHaveText("25strán");
  await expect(slip.locator(".session-slip-figures span").nth(1)).toHaveText("75strán/h");
  await expect(slip.locator(".session-slip-figures span").nth(2)).toContainText("v rade");
  // Held longer than the slip would stay by itself.
  await page.mouse.move(200, 200);
  await page.mouse.down();
  await page.waitForTimeout(6000);
  await expect(slip).toBeVisible();
  await page.mouse.up();
  await page.mouse.click(200, 200);
  await expect(slip).toHaveCount(0, { timeout: 3000 });
  expect(errors).toEqual([]);
});

test("no pace is shown when it would be unreal", async ({ page }) => {
  await openDemo(page);
  // 60 pages in one minute: pages caught up later, not a pace.
  await readAndSave(page, 1, 60);
  const slip = page.locator(".session-slip");
  await expect(slip).toBeVisible();
  await expect(slip).toContainText("60");
  await expect(slip).not.toContainText("strán/h");
});

test("a finished book without a rating asks how it was; later is one tap", async ({ page }) => {
  const errors = await openDemo(page);
  await openReadingScreen(page);
  await setReadingMinutes(page, 30);
  await page.locator("#reading-screen-save").click();
  await page.locator("#end-page-all").click();
  await page.locator(".session-slip").click();
  await expect(page.locator("#celebrate-dialog")).toBeVisible();
  while (await page.locator("#celebrate-dialog").isVisible()) {
    await page.locator("#celebrate-close").click();
    await page.waitForTimeout(500);
  }
  const dialog = page.locator("#rate-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.locator("#rate-save")).toBeDisabled();
  const stars = await page.locator("#rate-slider").boundingBox();
  await page.mouse.click(stars.x + stars.width * 0.7, stars.y + stars.height / 2);
  await expect(page.locator("#rate-slider")).toHaveAttribute("aria-valuenow", "3.5");
  await page.locator("#rate-note").fill("Dobré tempo.");
  await page.locator("#rate-save").click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#toast")).toContainText("Hodnotenie je uložené");
  expect(errors).toEqual([]);
});
