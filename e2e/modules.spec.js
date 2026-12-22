const { test, expect } = require("@playwright/test");
const { openDemo, openView } = require("./helpers");

test("the app starts whatever order the modules load in", async ({ page }) => {
  // A module only declares things when it loads; the work is done by the setup functions main.js calls.
  // So loading every module in reverse order before main.js must change nothing.
  await page.route((url) => url.pathname === "/", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const files = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((match) => match[1]).reverse();
    expect(files.length).toBeGreaterThan(40);
    const early = `<script type="module">${files.map((file) => `import "${file}";`).join("")}window.__reversed = true;</script>`;
    // The script added by this test is not in the content policy, so the changed page is sent without it.
    const headers = { ...response.headers() };
    delete headers["content-security-policy"];
    await route.fulfill({ response, headers, body: html.replace('<script type="module" src=', `${early}<script type="module" src=`) });
  });
  const errors = await openDemo(page);
  expect(await page.evaluate(() => window.__reversed)).toBe(true);
  await openView(page, "shelf");
  await openView(page, "stats");
  await page.locator("#reader-level-number").click();
  await expect(page.locator("#level-dialog")).toBeVisible();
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
