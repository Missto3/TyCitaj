// Shared steps for the UI tests. Tests use only what a person can see and click,
// never the app's internal variables, so they keep working when the scripts are reorganised.
const { expect } = require("@playwright/test");

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

// Opens the app in demo mode. Returns the list of script errors seen so far (it keeps filling).
async function openDemo(page, { mode = "light", lang = "sk" } = {}) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  // Nothing leaves the machine: covers and other outside files are answered locally.
  await page.route((url) => url.hostname !== "localhost", (route) =>
    route.request().resourceType() === "image" ? route.fulfill({ contentType: "image/png", body: PIXEL }) : route.abort());
  await page.addInitScript(([savedMode, savedLang]) => {
    if (sessionStorage.getItem("ui-test-ready")) return;
    sessionStorage.setItem("ui-test-ready", "1");
    localStorage.setItem("tycitaj-mode", savedMode);
    localStorage.setItem("tycitaj-lang", savedLang);
  }, [mode, lang]);
  await page.goto("/");
  await page.locator("#demo-start").click();
  await expect(page.locator(".nav")).toBeVisible();
  await expect(page.locator(".now-hero")).toBeVisible();
  return errors;
}

async function openView(page, view) {
  await page.locator(`.nav button[data-view="${view}"]`).click();
  await expect(page.locator(`.nav button[data-view="${view}"]`)).toHaveClass(/active/);
}

// The order, look, sharing and other actions of a shelf are in its menu.
async function chooseInShelfMenu(page, selector) {
  await page.locator("#shelf-menu-button").click();
  await page.locator(`#shelf-menu ${selector}`).click();
  await expect(page.locator("#shelf-menu")).toBeHidden();
}

async function showSpines(page) {
  const room = await page.locator("body").evaluate((body) => body.classList.contains("shelf-room"));
  if (!room) await chooseInShelfMenu(page, "#shelf-view-toggle");
}

// Starts reading the featured book and waits until the reading screen has finished opening.
async function openReadingScreen(page) {
  await page.locator(".now-hero [data-read-now]").first().click();
  const screen = page.locator("#reading-screen");
  await expect(screen).toBeVisible();
  await expect(page.locator("#reading-screen-save")).toBeVisible();
  await settle(page, screen);
  return screen;
}

// Waits until the element stops moving (open and close animations).
async function settle(page, locator) {
  let last = "";
  await expect(async () => {
    const box = JSON.stringify(await locator.boundingBox());
    const same = box === last;
    last = box;
    expect(same).toBe(true);
  }).toPass({ intervals: [150], timeout: 5000 });
}

// Drags a ruler with the mouse: a positive distance moves to higher values.
async function dragRuler(page, selector, distance) {
  const box = await page.locator(selector).boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(x - (distance * step) / 10, y);
  await page.mouse.up();
}

// Sets the stopwatch through the "edit time" dialog, as a reader would.
async function setReadingMinutes(page, minutes) {
  await page.locator("#reading-screen-edit").click();
  await expect(page.locator("#timer-edit-dialog")).toBeVisible();
  await page.locator("#timer-edit-hours").fill(String(Math.floor(minutes / 60)));
  await page.locator("#timer-edit-mins").fill(String(minutes % 60));
  await page.locator("#timer-edit-form button[type=submit]").click();
  await expect(page.locator("#timer-edit-dialog")).toBeHidden();
}

const themeColor = (page) => page.locator('meta[name="theme-color"]').getAttribute("content");

module.exports = { openDemo, openView, chooseInShelfMenu, showSpines, openReadingScreen, settle, dragRuler, setReadingMinutes, themeColor };
