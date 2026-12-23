// Demo mode without sign-in.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { $ } from "../core/dom.js";
import { translateUi } from "../core/i18n.js";
import { createLocalId } from "../core/local-book.js";
import { setDemoMode, setOfflineStorageAvailable } from "../core/state.js";
import { initializeAuth } from "./account.js";

// ---- Demo without sign-in: a made-up library and a server simulated in the browser ----
function demoLibrary() {
  const day = 86400000;
  const now = Date.now();
  const iso = (daysAgo, hour = 20) => {
    const date = new Date(now - daysAgo * day);
    date.setHours(hour, 15, 0, 0);
    return date.toISOString();
  };
  const dueIn = (days) => {
    const date = new Date(now + days * day);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  // Reading over time: a few pages every few days, so that statistics and the streak have something to show.
  const sessions = (fromDay, toDay, pagesPerSession, startPage = 0) => {
    const list = [];
    let page = startPage;
    for (let daysAgo = fromDay; daysAgo >= toDay; daysAgo -= daysAgo % 3 === 0 ? 2 : 1) {
      page += pagesPerSession + (daysAgo % 4) * 3;
      list.push({ date: iso(daysAgo, 19 + (daysAgo % 3)), minutes: 20 + (daysAgo % 5) * 7, page, startPage: page - pagesPerSession - (daysAgo % 4) * 3 });
    }
    return list;
  };
  const book = (id, fields) => ({
    id: `demo-${id}`, author: "", isbn: "", cover: "", notes: "", genres: [], ownership: "Vlastním", format: "Mäkká väzba",
    rating: 0, totalPages: 0, currentPage: 0, sessions: [], createdAt: iso(60), updatedAt: iso(1), ...fields
  });
  const reading = sessions(13, 0, 18);
  const finished = sessions(40, 22, 16);
  const trip = sessions(20, 16, 16);
  const empyreum = { series: "Empyreum", seriesVolumes: [
    { number: 1, title: "Štvrté krídlo" }, { number: 2, title: "Železný plameň" }, { number: 3, title: "Ónyxová smršť" }, { number: 3.5, title: "Kresanie" }
  ] };
  // Books from the TyCitaj library (bibliographic data only); reading and loans are made up.
  return [
    book("duna", { title: "Duna", author: "Frank Herbert", isbn: "9788026917434", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1633968969i/59317367.jpg", status: "Čítam", totalPages: 640, currentPage: reading[reading.length - 1].page, sessions: reading, genres: ["Beletria", "Sci-fi a fantasy"], format: "Pevná väzba" }),
    book("do-polnoci-doma", { title: "Do polnoci doma", author: "T.M. Logan", isbn: "9788022213844", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1675426312i/96269617.jpg", status: "Čítam", totalPages: 416, currentPage: trip[trip.length - 1].page, sessions: trip, genres: ["Beletria", "Detektívky, trilery a horory"], format: "Pevná väzba", ownership: "Požičané", loanFrom: "Zuzka", loanDate: dueIn(-21), loanDue: dueIn(2) }),
    book("harry-potter", { title: "Harry Potter a Kameň mudrcov", author: "J.K. Rowling", isbn: "9788071189718", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1306825456i/11502420.jpg", status: "Prečítané", totalPages: 320, currentPage: 320, sessions: finished.map((entry, index, list) => index === list.length - 1 ? { ...entry, page: 320 } : entry), completedAt: iso(22), rating: 5, genres: ["Pre deti a mládež", "Sci-fi, fantasy a komiksy"], format: "Pevná väzba" }),
    book("stvrte-kridlo", { ...empyreum, seriesNumber: 1, title: "Štvrté krídlo", author: "Rebecca Yarros", isbn: "9788055194288", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1719227587i/215173496.jpg", status: "Prečítané", totalPages: 560, currentPage: 560, completedAt: iso(75), rating: 5, genres: ["Beletria", "Sci-fi a fantasy"], format: "Pevná väzba", createdAt: iso(120) }),
    book("volanie-kukucky", { title: "Volanie kukučky", author: "Robert Galbraith", isbn: "9788025902592", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1389979595i/20565610.jpg", status: "Prečítané", totalPages: 448, currentPage: 448, completedAt: iso(95), rating: 4, genres: ["Beletria", "Detektívky, trilery a horory"], format: "Pevná väzba", createdAt: iso(150), lentOut: true, lentTo: "Peter", lentDate: dueIn(-10), lentDue: dueIn(12) }),
    book("mucha", { title: "Mucha", author: "Dominik Dán", isbn: "9788080858650", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1425031071i/8497650.jpg", status: "Prečítané", totalPages: 312, currentPage: 312, completedAt: iso(130), rating: 4, genres: ["Beletria", "Detektívky, trilery a horory"], format: "Pevná väzba", createdAt: iso(180) }),
    book("traja-kamarati", { title: "Traja kamaráti", author: "Erich Maria Remarque", isbn: "9788022019101", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1349089003i/16058072.jpg", status: "Pozastavené", totalPages: 490, currentPage: 142, genres: ["Beletria", "Spoločenská beletria"], format: "Pevná väzba" }),
    book("zelezny-plamen", { ...empyreum, seriesNumber: 2, title: "Železný plameň", author: "Rebecca Yarros", isbn: "9788055193922", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1719227332i/215173424.jpg", status: "Chcem čítať", totalPages: 784, genres: ["Beletria", "Sci-fi a fantasy"], format: "Pevná väzba" }),
    book("hra-o-trony", { title: "Hra o tróny", author: "George R.R. Martin", isbn: "9788022207010", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1405080121i/22708493.jpg", status: "Chcem čítať", totalPages: 656, genres: ["Beletria", "Sci-fi a fantasy"], format: "Pevná väzba" }),
    book("krstny-otec", { title: "Krstný otec", author: "Mario Puzo", isbn: "9788055153490", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1495749979i/35225116.jpg", status: "Chcem čítať", totalPages: 472, genres: ["Beletria", "Detektívky, trilery a horory"] }),
    book("dievca-vo-vlaku", { title: "Dievča vo vlaku", author: "Paula Hawkins", isbn: "9788055624549", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1473444569i/31930223.jpg", status: "Chcem čítať", totalPages: 320, genres: ["Beletria", "Detektívky, trilery a horory"], format: "E-kniha", ownership: "Nevlastním" }),
    book("mlcanie-jahniat", { title: "Mlčanie jahniat", author: "Thomas Harris", isbn: "9788055153506", cover: "https://images-na.ssl-images-amazon.com/images/S/compressed.photo.goodreads.com/books/1495750738i/35225161.jpg", status: "Chcem čítať", totalPages: 312, genres: ["Beletria", "Detektívky, trilery a horory"] })
  ];
}

export function startDemo() {
  setDemoMode(true);
  setOfflineStorageAvailable(false);
  let library = demoLibrary();
  let demoTimer = null;
  let demoShelves = [];
  const realFetch = window.fetch.bind(window);
  const reply = (status, data) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const unavailable = () => reply(403, { error: "V ukážke táto funkcia nie je dostupná. Prihlás sa a vyskúšaj ju na vlastnej knižnici." });
  window.fetch = async (input, options = {}) => {
    const rawUrl = typeof input === "string" ? input : input.url;
    const url = new URL(rawUrl, window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, options);
    const method = String(options.method || "GET").toUpperCase();
    const body = (() => { try { return JSON.parse(options.body || "null"); } catch { return null; } })();
    const path = url.pathname;
    if (path === "/api/auth/status") {
      return reply(200, { configured: true, baseUrl: window.location.origin, authenticated: true, user: { email: "ukazka@tycitaj.local", name: translateUi("Ukážka"), picture: "" }, features: { brandSources: false } });
    }
    if (path === "/api/auth/logout") return reply(200, { ok: true });
    if (path === "/api/books" && method === "GET") return reply(200, library);
    if (path === "/api/books" && method === "POST") {
      const created = { ...body, id: `demo-${createLocalId()}`, sessions: Array.isArray(body && body.sessions) ? body.sessions : [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      library = [created, ...library];
      return reply(201, created);
    }
    if (path === "/api/shelves") {
      if (method === "PUT") demoShelves = Array.isArray(body && body.shelves) ? body.shelves : demoShelves;
      return reply(200, { shelves: demoShelves });
    }
    const bookMatch = path.match(/^\/api\/books\/([^/]+)$/);
    if (bookMatch) {
      const id = decodeURIComponent(bookMatch[1]);
      const existing = library.find((item) => item.id === id);
      if (!existing) return reply(404, { error: "Kniha sa nenašla." });
      if (method === "DELETE") {
        library = library.filter((item) => item.id !== id);
        return reply(204);
      }
      const updated = { ...existing, ...body, id, updatedAt: new Date().toISOString() };
      library = library.map((item) => item.id === id ? updated : item);
      return reply(200, updated);
    }
    if (path === "/api/timer") {
      if (method === "PUT") demoTimer = body;
      return reply(200, { timer: demoTimer, serverTime: Date.now() });
    }
    if (path === "/api/export" && url.searchParams.get("format") !== "csv" && url.searchParams.get("format") !== "zip") {
      return reply(200, { version: 1, books: library, shelves: demoShelves, exportedAt: new Date().toISOString() });
    }
    if (path === "/api/lookup/google-books") {
      // Without sign-in the request goes straight to the public Google Books.
      return realFetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(url.searchParams.get("q") || "")}&maxResults=5`);
    }
    if (path === "/api/lookup/complete") return reply(200, {});
    if (path === "/api/martinus-sync") return reply(200, { running: false });
    return unavailable();
  };
  localStorage.removeItem("tycitaj-timer");
  localStorage.removeItem("tycitaj-timer-dirty");
  $("#demo-bar").hidden = false;
  $("#auth-screen").classList.remove("is-landing");
  void initializeAuth();
}
