const { test, expect } = require("@playwright/test");

// The static pages carry their own small scripts and styles. The test server runs with the content policy
// switched on, so anything the policy would stop on them shows here.
for (const address of ["/privacy", "/terms", "/android.html", "/s/abcdef"]) {
  test(`the content policy stops nothing on ${address}`, async ({ page }) => {
    const stopped = [];
    page.on("console", (message) => {
      if (/Content Security Policy/i.test(message.text())) stopped.push(message.text());
    });
    // Nothing leaves the machine: the check for the newest APK gets a made-up answer.
    await page.route((url) => url.hostname !== "localhost", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify({ tag_name: "v1.0.1", assets: [] }) }));
    const response = await page.goto(address);
    expect(response.headers()["content-security-policy"]).toContain("default-src 'self'");
    await expect(page.locator("h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(stopped).toEqual([]);
  });
}
