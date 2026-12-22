const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash, randomBytes } = require("node:crypto");
const { readFileSync } = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

function randomToken(size = 32) {
  return randomBytes(size).toString("base64url");
}

test("native OAuth reports when Android resumes without delivering the deep link", async () => {
  const source = readFileSync(path.resolve(__dirname, "..", "public", "js", "platform", "native-android.js"), "utf8");
  const listeners = new Map();
  const localValues = new Map([["tycitaj-native-login", JSON.stringify({
    state: "pending-state",
    verifier: randomToken(),
    createdAt: Date.now()
  })]]);
  const sessionValues = new Map();
  let redirect = "";
  const localStorage = {
    getItem: (key) => localValues.get(key) || null,
    setItem: (key, value) => localValues.set(key, value),
    removeItem: (key) => localValues.delete(key)
  };
  const sessionStorage = {
    getItem: (key) => sessionValues.get(key) || null,
    setItem: (key, value) => sessionValues.set(key, value),
    removeItem: (key) => sessionValues.delete(key)
  };
  const appPlugin = {
    addListener: (name, listener) => {
      listeners.set(name, listener);
      return Promise.resolve({ remove() {} });
    },
    getLaunchUrl: () => Promise.resolve()
  };
  const browserPlugin = { close: () => Promise.resolve() };
  const window = {
    Capacitor: {
      isNativePlatform: () => true,
      registerPlugin: (name) => name === "App" ? appPlugin :
        name === "Browser" ? browserPlugin : {}
    },
    location: { replace: (value) => { redirect = value; } }
  };
  const context = {
    window,
    document: { getElementById: () => null },
    localStorage,
    sessionStorage,
    URL,
    Date,
    console,
    setTimeout: (callback) => {
      callback();
      return 1;
    }
  };
  vm.runInNewContext(source, context);

  listeners.get("appStateChange")({ isActive: true });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(redirect, "/?auth=failed");
  assert.match(sessionStorage.getItem("tycitaj-native-login-error"), /nedostalo prihlasovací odkaz/);
  assert.equal(localStorage.getItem("tycitaj-native-login"), null);
});

test("native OAuth processes the launch URL only once across page reloads", async () => {
  const source = readFileSync(path.resolve(__dirname, "..", "public", "js", "platform", "native-android.js"), "utf8");
  const values = new Map([["tycitaj-native-login", JSON.stringify({
    state: "launch-state",
    verifier: randomToken(),
    createdAt: Date.now()
  })]]);
  const sessionValues = new Map();
  const storage = (map) => ({
    getItem: (key) => map.get(key) || null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key)
  });
  const redirects = [];
  let exchanges = 0;
  const appPlugin = {
    addListener: () => Promise.resolve({ remove() {} }),
    getLaunchUrl: () => Promise.resolve({ url: "tycitaj://auth?state=launch-state&ticket=test-ticket" })
  };
  const load = async () => {
    vm.runInNewContext(source, {
      window: {
        Capacitor: {
          isNativePlatform: () => true,
          registerPlugin: (name) => name === "App" ? appPlugin : { close: () => Promise.resolve() }
        },
        location: { replace: (value) => redirects.push(value) }
      },
      document: { getElementById: () => null },
      localStorage: storage(values),
      sessionStorage: storage(sessionValues),
      fetch: async () => {
        exchanges += 1;
        return { ok: true };
      },
      URL,
      Date,
      console,
      setTimeout
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
  };

  await load();
  await load();

  assert.equal(exchanges, 1);
  assert.deepEqual(redirects, ["/"]);
});

function cookieValue(headers, name) {
  const header = headers.get("set-cookie") || "";
  const match = header.match(new RegExp(`(?:^|,\\s*)${name}=([^;,]*)`));
  assert.ok(match, `Expected ${name} cookie`);
  return match[1];
}

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

test("native OAuth exchanges a one-time PKCE ticket without changing web login", async (t) => {
  const port = await availablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const serverPath = path.resolve(__dirname, "..", "server.js");
  const childScript = `
    global.fetch = async (input) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "test-access-token" }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }
      if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
        return new Response(JSON.stringify({
          email: "reader@example.com",
          email_verified: true,
          name: "Test Reader",
          picture: "https://example.com/avatar.png"
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.startsWith("https://www.martinus.sk/search")) {
        return new Response('<div class="mj-product listing__item"><a class="product-cover" href="/123-duna/kniha"></a><h3 class="listing__item__title"><a href="/123-duna/kniha">Duna</a></h3></div>', {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" }
        });
      }
      throw new Error("Unexpected test network request: " + url);
    };
    require(process.env.TYCITAJ_TEST_SERVER);
  `;
  const child = spawn(process.execPath, ["-e", childScript], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      APP_BASE_URL: baseUrl,
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_ALLOWED_EMAIL: "reader@example.com",
      BRAND_SOURCES_EMAIL: "tester@example.com",
      TYCITAJ_TEST_SERVER: serverPath
    },
    stdio: "ignore"
  });
  t.after(() => {
    if (child.exitCode === null) child.kill();
  });

  let ready = false;
  let startupError;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/auth/status`);
      ready = response.ok;
      if (ready) break;
    } catch (error) {
      startupError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, `test server did not start: ${startupError && startupError.message}`);

  const indexResponse = await fetch(`${baseUrl}/`);
  const index = await indexResponse.text();
  const capacitorScriptPosition = index.search(/\/capacitor\.js\?v=\d+\.\d+\.\d+"/);
  const nativeBridgePosition = index.indexOf("/js/platform/native-android.js?v=");
  assert.equal(indexResponse.status, 200);
  assert.ok(capacitorScriptPosition >= 0 && capacitorScriptPosition < nativeBridgePosition);

  const androidPage = await fetch(`${baseUrl}/android.html`);
  assert.equal(androidPage.status, 200);
  assert.match(await androidPage.text(), /releases\/latest\/download\/tycitaj\.apk/);

  const capacitorResponse = await fetch(`${baseUrl}/capacitor.js`);
  assert.equal(capacitorResponse.status, 200);
  assert.match(await capacitorResponse.text(), /isNativePlatform/);

  const verifier = randomToken();
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const appState = randomToken(24);
  const authStart = await fetch(
    `${baseUrl}/auth/google?native=1&state=${appState}&code_challenge=${challenge}`,
    { redirect: "manual" }
  );
  assert.equal(authStart.status, 302);
  const oauthState = new URL(authStart.headers.get("location")).searchParams.get("state");
  const nativeCookie = cookieValue(authStart.headers, "tycitaj_oauth_native_state");
  const stateCookie = cookieValue(authStart.headers, "tycitaj_oauth_state");
  assert.equal(nativeCookie, appState);

  const callback = await fetch(
    `${baseUrl}/auth/google/callback?state=${oauthState}&code=test-code`,
    {
      redirect: "manual",
      headers: { Cookie: `tycitaj_oauth_native_state=${nativeCookie}; tycitaj_oauth_state=${stateCookie}` }
    }
  );
  assert.equal(callback.status, 302);
  const nativeRedirect = new URL(callback.headers.get("location"));
  assert.equal(nativeRedirect.protocol, "tycitaj:");
  assert.equal(nativeRedirect.hostname, "auth");
  assert.equal(nativeRedirect.searchParams.get("state"), appState);
  const ticket = nativeRedirect.searchParams.get("ticket");
  assert.ok(ticket);

  const exchangeUrl = `${baseUrl}/api/auth/native/exchange`;
  const badExchange = await fetch(exchangeUrl, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ ticket, verifier: randomToken() })
  });
  assert.equal(badExchange.status, 401);

  const exchange = await fetch(exchangeUrl, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ ticket, verifier })
  });
  assert.equal(exchange.status, 200);
  const sessionCookie = cookieValue(exchange.headers, "tycitaj_session");
  const status = await fetch(`${baseUrl}/api/auth/status`, {
    headers: { Cookie: `tycitaj_session=${sessionCookie}` }
  });
  const account = await status.json();
  assert.equal(account.authenticated, true);
  assert.equal(account.user.email, "reader@example.com");
  // Vyhľadávať smie každý účet; názov zdroja, odkaz a hodnotenie ostávajú len účtom v BRAND_SOURCES_EMAIL.
  assert.equal(account.features.brandSources, false);
  assert.equal(account.features.lookup, true);
  const brandLookup = await fetch(`${baseUrl}/api/lookup/martinus-search`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json", Cookie: `tycitaj_session=${sessionCookie}` },
    body: JSON.stringify({ q: "Duna" })
  });
  assert.equal(brandLookup.status, 200);
  assert.equal((await brandLookup.json()).results[0].title, "Duna");
  const otherLink = await fetch(`${baseUrl}/api/lookup/link`, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json", Cookie: `tycitaj_session=${sessionCookie}` },
    body: JSON.stringify({ url: "https://example.com/kniha" })
  });
  assert.equal(otherLink.status, 403);

  const replay = await fetch(exchangeUrl, {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/json" },
    body: JSON.stringify({ ticket, verifier })
  });
  assert.equal(replay.status, 401);

  const webStart = await fetch(`${baseUrl}/auth/google`, { redirect: "manual" });
  const webState = new URL(webStart.headers.get("location")).searchParams.get("state");
  const webStateCookie = cookieValue(webStart.headers, "tycitaj_oauth_state");
  const webCallback = await fetch(
    `${baseUrl}/auth/google/callback?state=${webState}&code=test-code`,
    { redirect: "manual", headers: { Cookie: `tycitaj_oauth_state=${webStateCookie}` } }
  );
  assert.equal(webCallback.status, 302);
  assert.equal(webCallback.headers.get("location"), "/");
  assert.ok(cookieValue(webCallback.headers, "tycitaj_session"));
});
