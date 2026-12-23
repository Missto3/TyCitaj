// A signed-in session for the UI tests without Google: the server answers and Google Drive are played by the test.
// The app code that runs is the real one (sign-in start-up, library in the device, Drive sync, offline store).
const { expect } = require("@playwright/test");

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const DAY = 86400000;

function sampleBook(id, fields) {
  const stamp = new Date(Date.now() - 3 * DAY).toISOString();
  return {
    id, title: id, author: "", isbn: "", cover: "", notes: "", genres: [], ownership: "Vlastním", format: "Mäkká väzba",
    status: "Chcem čítať", rating: 0, totalPages: 300, currentPage: 0, sessions: [], createdAt: stamp, updatedAt: stamp, ...fields
  };
}

function sampleLibrary() {
  const when = new Date(Date.now() - 2 * DAY).toISOString();
  return {
    app: "TyCitaj", version: 2, savedAt: when, deleted: {}, shelves: [], shelvesUpdatedAt: "", timer: null, profile: null,
    books: [
      sampleBook("kniha-citam", { title: "Skúšobná kniha", author: "Test Autor", status: "Čítam", totalPages: 400, currentPage: 120,
        sessions: [{ date: when, minutes: 30, page: 120, startPage: 90 }] }),
      sampleBook("kniha-precitana", { title: "Dočítaná kniha", author: "Iný Autor", status: "Prečítané", totalPages: 250, currentPage: 250,
        completedAt: new Date(Date.now() - 40 * DAY).toISOString(), rating: 4 }),
      sampleBook("kniha-chcem", { title: "Kniha na neskôr", author: "Tretí Autor" })
    ]
  };
}

// One user's Google Drive. Share it between pages to play two devices of the same person.
function createDrive(library = null) {
  return {
    folderId: library ? "folder-1" : "", fileId: library ? "file-1" : "", version: library ? 1 : 0,
    content: library ? JSON.stringify(library) : "", uploads: 0,
    library() { return this.content ? JSON.parse(this.content) : null; }
  };
}

const json = (route, data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  return errors;
}

async function startLight(page) {
  await page.addInitScript(() => {
    // Downloads go the plain way: the "save as" window of the browser cannot be answered by a test.
    delete window.showSaveFilePicker;
    if (sessionStorage.getItem("ui-test-ready")) return;
    sessionStorage.setItem("ui-test-ready", "1");
    localStorage.setItem("tycitaj-mode", "light");
    localStorage.setItem("tycitaj-lang", "sk");
  });
}

// Plays Google Drive for the page; every other outside address gets a blank picture or nothing.
async function playGoogle(page, drive) {
  await page.route((url) => url.hostname !== "localhost", async (route) => {
    const request = route.request(); const url = new URL(request.url()); const method = request.method();
    if (url.hostname !== "www.googleapis.com") {
      return request.resourceType() === "image" ? route.fulfill({ contentType: "image/png", body: PIXEL }) : route.abort();
    }
    if (request.headers().authorization !== "Bearer test-token") return json(route, { error: "unauthorized" }, 401);
    const file = url.pathname.match(/\/files\/([^/]+)$/);
    if (url.pathname === "/drive/v3/files" && method === "GET") {
      const query = url.searchParams.get("q") || "";
      if (query.includes("mimeType = 'application/vnd.google-apps.folder'")) return json(route, { files: drive.folderId ? [{ id: drive.folderId, version: "1" }] : [] });
      return json(route, { files: drive.fileId ? [{ id: drive.fileId, version: String(drive.version) }] : [] });
    }
    if (url.pathname === "/drive/v3/files" && method === "POST") {
      drive.folderId = "folder-1";
      return json(route, { id: drive.folderId });
    }
    if (url.pathname.endsWith("/revisions")) return json(route, { revisions: [] });
    if (url.pathname.startsWith("/drive/v3/files/") && file && method === "GET") {
      if (file[1] !== drive.fileId) return json(route, { error: "not found" }, 404);
      if (url.searchParams.get("alt") === "media") return route.fulfill({ contentType: "application/json", body: drive.content });
      return json(route, { id: drive.fileId, version: String(drive.version), trashed: false });
    }
    if (url.pathname.startsWith("/upload/drive/v3/files") && (method === "PATCH" || method === "POST")) {
      const body = request.postData() || "";
      if (method === "PATCH") {
        if (!file || file[1] !== drive.fileId) return json(route, { error: "not found" }, 404);
        drive.content = body;
      } else {
        // multipart: the library is the second part
        const start = body.indexOf("{", body.indexOf("\r\n\r\n", body.indexOf("\r\n\r\n") + 4));
        drive.content = body.slice(start, body.lastIndexOf("}") + 1);
        drive.fileId = "file-1";
      }
      JSON.parse(drive.content);
      drive.version += 1; drive.uploads += 1;
      return json(route, { id: drive.fileId, version: String(drive.version) });
    }
    return json(route, { error: `not played by the test: ${method} ${url.pathname}` }, 500);
  });
}

// A real session: the visitor signs in through the server (Google is played), so every /api route is the real one.
// Use it for what the server does itself: export and import of files.
async function signInThroughServer(page, { drive = createDrive(sampleLibrary()) } = {}) {
  const errors = watchErrors(page);
  await playGoogle(page, drive);
  await startLight(page);
  // The server sends the visitor to Google; the test stops there, plays Google's answer and comes back with a code.
  const start = await page.request.get("/auth/google", { maxRedirects: 0 });
  const google = new URL(start.headers().location);
  expect(google.hostname).toBe("accounts.google.com");
  const back = new URL(google.searchParams.get("redirect_uri"));
  back.searchParams.set("code", "test-code");
  back.searchParams.set("state", google.searchParams.get("state"));
  await page.goto(back.href);
  await expect(page.locator(".nav")).toBeVisible();
  return { errors, drive };
}

// Routes every request of the page: the server API, Google Drive and outside pictures.
async function signIn(page, { drive = createDrive(sampleLibrary()), user = {}, server = {} } = {}) {
  const account = { email: "citatel@example.com", name: "Skúšobný Čitateľ", picture: "", ...user };
  const state = { timer: null, shelves: [], shares: [], calls: [], backupLists: [], ...server };
  const errors = watchErrors(page);
  await playGoogle(page, drive);

  await page.route("**/api/**", async (route) => {
    const request = route.request(); const url = new URL(request.url()); const method = request.method(); const path = url.pathname;
    state.calls.push(`${method} ${path}`);
    const body = () => { try { return JSON.parse(request.postData() || "null"); } catch { return null; } };
    if (path === "/api/auth/status") {
      return json(route, { configured: true, baseUrl: url.origin, authenticated: true, user: account, features: { brandSources: false, lookup: true, drive: true } });
    }
    if (path === "/api/drive/token") return json(route, { accessToken: "test-token", expiresAt: Date.now() + 3600000, serverTime: Date.now() });
    if (path === "/api/legacy-library") return json(route, { migrated: true, books: [] });
    if (path === "/api/legacy-library/backup") return json(route, { lists: state.backupLists });
    if (path === "/api/legacy-library/done") return json(route, { ok: true });
    if (path === "/api/timer") {
      if (method === "PUT") state.timer = body();
      return json(route, { timer: state.timer, serverTime: Date.now() });
    }
    if (path === "/api/shares" && method === "GET") return json(route, { shares: state.shares });
    if (path === "/api/shares" && method === "POST") {
      const share = { id: `share-${state.shares.length + 1}`, ...body() };
      state.shares.push(share);
      return json(route, share, 201);
    }
    if (path === "/api/martinus-sync") return json(route, { running: false });
    if (path === "/api/lookup/series") return json(route, state.series || {});
    if (path === "/api/catalog/books") return json(route, { ok: true });
    if (path === "/api/auth/logout") return json(route, { ok: true });
    return json(route, { error: `not played by the test: ${method} ${path}` }, 501);
  });

  await startLight(page);
  await page.goto("/");
  await expect(page.locator(".nav")).toBeVisible();
  return { errors, drive, state, account };
}

module.exports = { signIn, signInThroughServer, createDrive, sampleLibrary, sampleBook };
