// Loaded into the test server before server.js (see playwright.config.js). The server itself is unchanged: only its
// calls to Google are answered here, so a UI test can go through the real sign-in and get a real session.
// Every other outside address is refused: the tests never reach the internet.
const realFetch = globalThis.fetch;
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

globalThis.fetch = async (input, options) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return realFetch(input, options);
  if (url.href === "https://oauth2.googleapis.com/token") {
    return json({ access_token: "test-token", refresh_token: "test-refresh", expires_in: 3600, scope: "openid email profile https://www.googleapis.com/auth/drive.file" });
  }
  if (url.href === "https://openidconnect.googleapis.com/v1/userinfo") {
    return json({ email: process.env.GOOGLE_ALLOWED_EMAIL, email_verified: true, name: "Skúšobný Čitateľ" });
  }
  throw new Error(`The test server does not reach outside addresses: ${url.origin}`);
};
