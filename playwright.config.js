// UI tests: real clicks in Chrome against the demo mode. Run with `npm run test:ui`.
const os = require("node:os");
const path = require("node:path");
const { defineConfig } = require("@playwright/test");

const port = Number(process.env.UI_TEST_PORT || 3100);

module.exports = defineConfig({
  testDir: "e2e",
  timeout: 30000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    baseURL: `http://localhost:${port}`,
    // The installed Chrome: no browser download needed. CI can set UI_TEST_CHANNEL=chromium.
    channel: process.env.UI_TEST_CHANNEL || "chrome",
    viewport: { width: 412, height: 915 },
    locale: "sk-SK",
    serviceWorkers: "block",
    trace: "retain-on-failure"
  },
  webServer: {
    // fake-google.js answers the server's calls to Google, so tests can sign in for real.
    command: "node --require ./e2e/fake-google.js server.js",
    url: `http://localhost:${port}/`,
    // Own port, made-up sign-in settings and an empty data folder: the tests never touch a real library.
    env: {
      PORT: String(port),
      APP_BASE_URL: `http://localhost:${port}`,
      GOOGLE_CLIENT_ID: "ui-test",
      GOOGLE_CLIENT_SECRET: "ui-test",
      GOOGLE_ALLOWED_EMAIL: "ui-test@example.com",
      // The tests run with the content policy switched on, so a script or style it would stop fails a test.
      CSP_MODE: "enforce",
      DATA_FILE: path.join(os.tmpdir(), "tycitaj-ui-test", "library.json")
    },
    reuseExistingServer: !process.env.CI,
    timeout: 30000
  }
});
