// The server fills in both placeholders (see "One version for every static asset" in server.js):
// the version is a hash of public/, the shell is the list of files index.html loads.
const CACHE_NAME = "tycitaj-shell-__ASSET_VERSION__";
const APP_SHELL = "__APP_SHELL__";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("tycitaj-shell-") && key !== CACHE_NAME)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => "focus" in client);
      return open ? open.focus() : self.clients.openWindow("/");
    })
  );
});

// A page comes from the network, so a new version shows at once. On a dead connection the saved page is used.
// On a slow one the app itself does not wait longer than APP_PAGE_WAIT: the saved page opens and the fresh one is
// kept for the next start. Only the app page has this limit; sign-in addresses must always get the server's answer.
const APP_PAGE_WAIT = 3000;

async function openPage(event, request, url) {
  const isAppPage = url.pathname === "/" || url.pathname === "/index.html";
  const savedPage = async () => (await caches.match(request)) || (await caches.match("/index.html"));
  const fromNetwork = fetch(request).then((response) => {
    if (response.ok && isAppPage) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy)));
    }
    return response;
  });
  let timer;
  try {
    if (!isAppPage) return await fromNetwork;
    const slow = new Promise((resolve) => { timer = setTimeout(resolve, APP_PAGE_WAIT, null); });
    const first = await Promise.race([fromNetwork, slow]);
    if (first) return first;
    const saved = await savedPage();
    if (!saved) return await fromNetwork;
    event.waitUntil(fromNetwork.catch(() => {}));
    return saved;
  } catch {
    return (await savedPage()) || Response.error();
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/downloads/")
  ) return;

  if (request.mode === "navigate") {
    event.respondWith(openPage(event, request, url));
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
