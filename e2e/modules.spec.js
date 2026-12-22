const { test, expect } = require("@playwright/test");
const { openDemo } = require("./helpers");

test("modules run in the order index.html lists them", async ({ page }) => {
  // Each module reports itself when it has finished running.
  await page.route(/\/js\/(core|features|app)\/.*\.js/, async (route) => {
    const response = await route.fetch();
    const file = new URL(route.request().url()).pathname;
    await route.fulfill({ response, body: `${await response.text()}\n;(globalThis.__loadOrder ||= []).push(${JSON.stringify(file)});` });
  });
  const errors = await openDemo(page);
  const listed = await page.evaluate(() => [
    ...[...document.querySelectorAll('link[rel="modulepreload"]')].map((link) => new URL(link.href).pathname),
    new URL(document.querySelector('script[type="module"]').src).pathname
  ]);
  expect(listed.length).toBeGreaterThan(40);
  expect(await page.evaluate(() => globalThis.__loadOrder)).toEqual(listed);
  expect(errors).toEqual([]);
});

test("every module is fetched once, from its versioned address", async ({ page }) => {
  const requested = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/^\/js\/(core|features|app)\//.test(url.pathname)) requested.push(url.pathname + url.search);
  });
  await openDemo(page);
  expect(requested.length).toBeGreaterThan(40);
  expect(new Set(requested).size).toBe(requested.length);
  expect(requested.filter((address) => !/\?v=[0-9a-f]{12}$/.test(address))).toEqual([]);
});

test.describe("offline", () => {
  test.use({ serviceWorkers: "allow" });

  test("the app starts from the offline cache", async ({ page, context }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto("/");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await context.setOffline(true);
    await page.reload();
    // The sign-in check cannot reach the server; the message comes from the app code, so the modules did run.
    await expect(page.locator("body")).toContainText("Prihlásenie sa nepodarilo overiť.");
    expect(errors).toEqual([]);
  });
});
