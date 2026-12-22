const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

// The server is started as its own process with a made-up Google and an empty data folder.
const childScript = `
  global.fetch = async (input) => {
    const url = String(input);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url === "https://oauth2.googleapis.com/token") return json({ access_token: "test-access-token" });
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") return json({ email: "reader@example.com", email_verified: true, name: "Test Reader" });
    throw new Error("Unexpected test network request: " + url);
  };
  require(process.env.TYCITAJ_TEST_SERVER);
`;

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function startServer(t, port, dataDir, extraEnv = {}) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["-e", childScript], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      APP_BASE_URL: baseUrl,
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_ALLOWED_EMAIL: "reader@example.com",
      DATA_FILE: path.join(dataDir, "library.json"),
      TYCITAJ_TEST_SERVER: path.resolve(__dirname, "..", "server.js"),
      ...extraEnv
    },
    stdio: "ignore"
  });
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", resolve);
    child.kill();
  });
  t.after(stop);
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if ((await fetch(`${baseUrl}/api/auth/status`)).ok) return { baseUrl, stop };
    } catch { /* not listening yet */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("test server did not start");
}

function cookieValue(headers, name) {
  const match = (headers.get("set-cookie") || "").match(new RegExp(`(?:^|,\\s*)${name}=([^;,]*)`));
  assert.ok(match, `Expected ${name} cookie`);
  return match[1];
}

async function signIn(baseUrl) {
  const start = await fetch(`${baseUrl}/auth/google`, { redirect: "manual" });
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const callback = await fetch(`${baseUrl}/auth/google/callback?state=${state}&code=test-code`, {
    redirect: "manual",
    headers: { Cookie: `tycitaj_oauth_state=${cookieValue(start.headers, "tycitaj_oauth_state")}` }
  });
  assert.equal(callback.headers.get("location"), "/");
  return cookieValue(callback.headers, "tycitaj_session");
}

test("a session survives a restart of the server and the file does not hold the session id", async (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "tycitaj-test-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const port = await availablePort();
  const first = await startServer(t, port, dataDir);
  const session = await signIn(first.baseUrl);
  // The file is written a moment after the change; the stop here is a hard kill, as after a power cut.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await first.stop();
  const saved = readFileSync(path.join(dataDir, "sessions.json"), "utf8");
  assert.equal(saved.includes(decodeURIComponent(session)), false);

  // A new port: the connection the test kept open to the first server is of no use.
  const second = await startServer(t, await availablePort(), dataDir);
  const status = await (await fetch(`${second.baseUrl}/api/auth/status`, { headers: { Cookie: `tycitaj_session=${session}` } })).json();
  assert.equal(status.authenticated, true);
  assert.equal(status.user.email, "reader@example.com");

  const logout = await fetch(`${second.baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: { Origin: second.baseUrl, Cookie: `tycitaj_session=${session}` }
  });
  assert.equal(logout.status, 200);
  const after = await (await fetch(`${second.baseUrl}/api/auth/status`, { headers: { Cookie: `tycitaj_session=${session}` } })).json();
  assert.equal(after.authenticated, false);
});

test("every answer carries the security headers and the app page allows only its own import map", async (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "tycitaj-test-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const { baseUrl } = await startServer(t, await availablePort(), dataDir, { CSP_MODE: "enforce" });

  const page = await fetch(`${baseUrl}/`);
  const html = await page.text();
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.ok(page.headers.get("referrer-policy"));
  const policy = page.headers.get("content-security-policy");
  const importMap = html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1];
  assert.ok(policy.includes(`script-src 'self' 'sha256-${createHash("sha256").update(importMap).digest("base64")}'`));
  assert.equal(/script-src[^;]*unsafe-inline/.test(policy), false);
  assert.ok(policy.includes("frame-ancestors 'none'"));

  const script = await fetch(`${baseUrl}/js/app/main.js`);
  assert.equal(script.headers.get("x-content-type-options"), "nosniff");
  const worker = await fetch(`${baseUrl}/service-worker.js`);
  assert.equal(worker.headers.get("content-security-policy"), null);
  assert.ok((await fetch(`${baseUrl}/privacy`)).headers.get("content-security-policy").includes("default-src 'self'"));

  const report = await fetch(`${baseUrl}/csp-report`, {
    method: "POST",
    headers: { "Content-Type": "application/csp-report" },
    body: JSON.stringify({ "csp-report": { "effective-directive": "script-src", "blocked-uri": "inline" } })
  });
  assert.equal(report.status, 204);
});

test("the policy only reports unless it is switched on", async (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "tycitaj-test-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const { baseUrl } = await startServer(t, await availablePort(), dataDir, { CSP_MODE: "" });
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.headers.get("content-security-policy"), null);
  assert.ok(page.headers.get("content-security-policy-report-only").includes("report-uri /csp-report"));
});

test("a large request body is refused before sign-in and where no library is sent", async (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "tycitaj-test-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const { baseUrl } = await startServer(t, await availablePort(), dataDir);
  const big = JSON.stringify({ ticket: "x".repeat(400 * 1024) });
  const json = { Origin: baseUrl, "Content-Type": "application/json" };

  const anonymous = await fetch(`${baseUrl}/api/auth/native/exchange`, { method: "POST", headers: json, body: big });
  assert.equal(anonymous.status, 413);
  // A library route does not even read the body of a visitor who is not signed in.
  const unsigned = await fetch(`${baseUrl}/api/files/export`, { method: "POST", headers: json, body: big });
  assert.equal(unsigned.status, 401);

  const session = await signIn(baseUrl);
  const signed = { ...json, Cookie: `tycitaj_session=${session}` };
  const timer = await fetch(`${baseUrl}/api/timer`, { method: "PUT", headers: signed, body: big });
  assert.equal(timer.status, 413);
  const library = await fetch(`${baseUrl}/api/files/export`, {
    method: "POST",
    headers: signed,
    body: JSON.stringify({ format: "csv", books: [{ title: "Duna", notes: "x".repeat(400 * 1024) }] })
  });
  assert.equal(library.status, 200);
});
