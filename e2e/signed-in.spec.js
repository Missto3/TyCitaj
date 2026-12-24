const { test, expect } = require("@playwright/test");
const { openView, chooseInShelfMenu, showSpines, openReadingScreen, setReadingMinutes, dragRuler } = require("./helpers");
const { signIn, createDrive, sampleLibrary } = require("./signed-in");

// The shelf tab shows one shelf at a time; the search looks only inside it.
const pickShelf = (page, name) => page.locator(`#shelf-chips [data-shelf-key="status:${name}"]`).click();
const driveBook = (drive, id) => (drive.library() ? drive.library().books.find((book) => book.id === id) : undefined);

test("library from Google Drive shows up after sign-in", async ({ page }) => {
  const { errors } = await signIn(page);
  await expect(page.locator(".now-hero")).toContainText("Skúšobná kniha");
  await openView(page, "list");
  await expect(page.locator("#list-view")).toContainText("Dočítaná kniha");
  await expect(page.locator("#list-view")).toContainText("Kniha na neskôr");
  expect(errors).toEqual([]);
});

test("a saved reading goes to Drive and a second device gets it", async ({ page, browser }) => {
  const { errors, drive } = await signIn(page);
  const screen = await openReadingScreen(page);
  await setReadingMinutes(page, 25);
  await page.locator("#reading-screen-save").click();
  await expect(page.locator("#end-page-input")).toHaveValue("120");
  await dragRuler(page, "#end-page-ruler", 300);
  await expect(page.locator("#end-page-input")).toHaveValue("150");
  await page.locator("#end-page-form button[type=submit]").click();
  await expect(screen).toBeHidden();

  await expect.poll(() => driveBook(drive, "kniha-citam").currentPage, { timeout: 15000 }).toBe(150);
  const sessions = driveBook(drive, "kniha-citam").sessions;
  expect(sessions).toHaveLength(2);
  expect(sessions.some((session) => session.minutes === 25 && session.page === 150 && session.startPage === 120)).toBe(true);
  expect(errors).toEqual([]);

  const context = await browser.newContext();
  const second = await context.newPage();
  const other = await signIn(second, { drive });
  await expect(second.locator(".now-hero")).toContainText("150");
  expect(other.errors).toEqual([]);
  await context.close();
});

test("a new reader starts empty; the first book creates the library on Drive", async ({ page }) => {
  const drive = createDrive();
  const { errors } = await signIn(page, { drive });
  await openView(page, "shelf");
  await page.locator("#fab-add:visible, #add-button:visible").first().click();
  await page.locator("#add-manual").click();
  const form = page.locator("#book-form");
  await form.locator('[name="title"]').fill("Moja prvá kniha");
  await form.locator('[name="author"]').fill("Ja Sám");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator("#book-dialog")).toBeHidden();
  await pickShelf(page, "Chcem čítať");
  await expect(page.locator("#book-grid")).toContainText("Moja prvá kniha");
  await expect.poll(() => (drive.library() ? drive.library().books.map((book) => book.title) : []), { timeout: 15000 }).toEqual(["Moja prvá kniha"]);
  expect(drive.folderId).toBe("folder-1");
  expect(errors).toEqual([]);
});

test("editing and deleting a book reaches Drive", async ({ page }) => {
  const { errors, drive } = await signIn(page);
  await openView(page, "shelf");
  await pickShelf(page, "Chcem čítať");
  await page.locator("#search").fill("neskôr");
  await page.locator("#book-grid [data-book-details]").click();
  await page.locator("#book-details-dialog [data-detail-edit]").click();
  const form = page.locator("#book-form");
  await form.locator('[name="title"]').fill("Kniha premenovaná");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator("#book-dialog")).toBeHidden();
  await expect.poll(() => driveBook(drive, "kniha-chcem").title, { timeout: 15000 }).toBe("Kniha premenovaná");

  await page.keyboard.press("Escape");
  await page.locator("#search").fill("premenovaná");
  await page.locator("#book-grid [data-book-details]").click();
  await page.locator("#book-details-dialog [data-detail-edit]").click();
  await page.locator("#delete-book").click();
  await page.locator("#confirm-accept").click();
  await expect.poll(() => driveBook(drive, "kniha-chcem"), { timeout: 15000 }).toBeUndefined();
  expect(Object.keys(drive.library().deleted)).toContain("kniha-chcem");
  expect(drive.library().books).toHaveLength(2);
  expect(errors).toEqual([]);
});

test("a new shelf is saved to Drive", async ({ page }) => {
  const { errors, drive } = await signIn(page);
  await openView(page, "shelf");
  await page.locator("#shelf-more").click();
  await page.locator("[data-shelf-new]").click();
  await expect(page.locator("#shelf-dialog")).toBeVisible();
  await page.locator("#shelf-name").fill("Vianočné darčeky");
  await page.locator("#shelf-form button[type=submit]").click();
  await expect.poll(() => drive.library().shelves.map((shelf) => shelf.name), { timeout: 15000 }).toEqual(["Vianočné darčeky"]);
  expect(errors).toEqual([]);
});

test("wrong completion dates are offered for repair once and removed", async ({ page }) => {
  // A read book without a date got today's noon as its date when it was edited (fixed on 2026-12-22).
  const library = sampleLibrary();
  const noon = new Date(); noon.setHours(12, 0, 0, 0);
  const read = library.books.find((book) => book.id === "kniha-precitana");
  const before = { ...read, completedAt: "" };
  read.completedAt = noon.toISOString();
  const drive = createDrive(library);
  const { errors } = await signIn(page, { drive, server: { backupLists: [[before]] } });
  await expect(page.locator("#confirm-dialog")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#confirm-dialog")).toContainText("Opraviť dátumy prečítania?");
  await page.locator("#confirm-accept").click();
  await expect.poll(() => driveBook(drive, "kniha-precitana").completedAt || "", { timeout: 15000 }).toBe("");
  expect(driveBook(drive, "kniha-precitana").status).toBe("Prečítané");
  expect(errors).toEqual([]);
});

test.describe("offline", () => {
  test.use({ serviceWorkers: "allow" });

  test("the library opens offline and a change made offline is sent after reconnecting", async ({ page, context }) => {
    const { drive } = await signIn(page);
    await expect(page.locator(".now-hero")).toContainText("Skúšobná kniha");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator(".now-hero")).toContainText("Skúšobná kniha", { timeout: 15000 });
    const screen = await openReadingScreen(page);
    await setReadingMinutes(page, 10);
    await page.locator("#reading-screen-save").click();
    await dragRuler(page, "#end-page-ruler", 100);
    await expect(page.locator("#end-page-input")).toHaveValue("130");
    await page.locator("#end-page-form button[type=submit]").click();
    await expect(screen).toBeHidden();
    await expect(page.locator(".now-hero")).toContainText("130");
    expect(driveBook(drive, "kniha-citam").currentPage).toBe(120);

    await context.setOffline(false);
    await expect.poll(() => driveBook(drive, "kniha-citam").currentPage, { timeout: 30000 }).toBe(130);
  });
});

const shelfWood = (page) => page.locator(".spine-shelf").getAttribute("data-wood");

async function chooseWood(page, wood) {
  await chooseInShelfMenu(page, "#shelf-style-button");
  await page.locator('[data-sheet-tab="wood"]').click();
  await page.locator(`[data-shelf-wood="${wood}"]`).click();
  await expect.poll(() => shelfWood(page)).toBe(wood);
}

test("the look of the shelf belongs to the account", async ({ page }) => {
  const { account, drive } = await signIn(page);
  await openView(page, "shelf");
  await showSpines(page);
  await chooseWood(page, "walnut");
  await expect.poll(() => JSON.stringify(drive.library().settings || {}), { timeout: 15000 }).toContain("walnut");

  // Another account on the same device, with its own Drive, starts with its own, untouched shelf.
  const first = { ...drive };
  Object.assign(drive, createDrive(sampleLibrary()));
  account.email = "druhy@example.com";
  await page.reload();
  await openView(page, "shelf");
  await expect(page.locator("body")).not.toHaveClass(/shelf-room/);
  await showSpines(page);
  await expect.poll(() => shelfWood(page)).toBe("oak");

  Object.assign(drive, first);
  account.email = "citatel@example.com";
  await page.reload();
  await openView(page, "shelf");
  await expect.poll(() => shelfWood(page)).toBe("walnut");
});

test("the look of the shelf is the same on every device of the reader", async ({ page, browser }) => {
  // A look from the time before it travelled with the library is offered to Drive by itself.
  await page.addInitScript(() => {
    if (sessionStorage.getItem("old-look")) return;
    sessionStorage.setItem("old-look", "1");
    localStorage.setItem("tycitaj-shelf-style", JSON.stringify({ wood: "walnut" }));
    localStorage.setItem("tycitaj-shelf-view", "spines");
  });
  const { drive, errors } = await signIn(page);
  await expect.poll(() => JSON.stringify(drive.library().settings || {}), { timeout: 15000 }).toContain("walnut");

  const context = await browser.newContext();
  const second = await context.newPage();
  // The other device had a look of its own; the one on Drive wins.
  await second.addInitScript(() => localStorage.setItem("tycitaj-shelf-style", JSON.stringify({ wood: "birch" })));
  const other = await signIn(second, { drive });
  await openView(second, "shelf");
  await expect.poll(() => shelfWood(second)).toBe("walnut");

  // A change on the second device comes back to the first one.
  await chooseWood(second, "mahogany");
  await expect.poll(() => JSON.stringify(drive.library().settings), { timeout: 15000 }).toContain("mahogany");
  await page.reload();
  await openView(page, "shelf");
  await expect.poll(() => shelfWood(page), { timeout: 15000 }).toBe("mahogany");
  expect(errors).toEqual([]);
  expect(other.errors).toEqual([]);
  await context.close();
});

test("confetti only for the first saved reading of a day, never for a start", async ({ page }) => {
  const { errors } = await signIn(page);
  const burst = page.locator(".confetti-burst");
  const read = async () => {
    await page.locator("#reading-screen-save").click();
    await dragRuler(page, "#end-page-ruler", 200);
    await page.locator("#end-page-form button[type=submit]").click();
    await expect(page.locator(".session-slip")).toBeVisible();
  };
  await page.locator(".now-hero [data-read-now]").first().click();
  await expect(page.locator("#reading-screen-save")).toBeVisible();
  await expect(burst).toHaveCount(0);
  await setReadingMinutes(page, 25);
  await read();
  await expect(burst).toHaveCount(1);
  await expect(page.locator(".session-slip")).toContainText("deň v rade");
  await page.locator(".session-slip").click();
  await expect(page.locator(".session-slip")).toHaveCount(0);
  await expect(burst).toHaveCount(0, { timeout: 9000 });
  while (await page.locator("#celebrate-dialog").isVisible()) {
    await page.locator("#celebrate-close").click();
    await page.waitForTimeout(500);
  }

  await openReadingScreen(page);
  await expect(burst).toHaveCount(0);
  await setReadingMinutes(page, 10);
  await read();
  await expect(burst).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a book nobody checked gets its series when its detail opens", async ({ page }) => {
  const { drive, errors } = await signIn(page, { server: { series: { name: "Skúšobná séria", number: 2, volumes: [{ number: 1, title: "Prvý diel" }, { number: 2, title: "Skúšobná kniha" }] } } });
  await openView(page, "list");
  await page.locator("#book-list .book-list-card", { hasText: "Skúšobná kniha" }).locator("[data-book-details]").click();
  await expect(page.locator(".bd-series-row.is-missing")).toHaveText(/Prvý diel.*Chýba/);
  await expect.poll(() => driveBook(drive, "kniha-citam").seriesNumber, { timeout: 15000 }).toBe(2);
  expect(errors).toEqual([]);
});

test("an own shelf can be dragged to the second place and stays there on another device", async ({ page, browser }) => {
  const library = sampleLibrary();
  library.shelves = [1, 2, 3, 4].map((number) => ({ id: `vlastna-${number}`, name: `Moja ${number}`, kind: "tag" }));
  library.shelvesUpdatedAt = library.savedAt;
  const { drive, errors } = await signIn(page, { drive: createDrive(library) });
  await page.setViewportSize({ width: 1280, height: 860 });
  await openView(page, "shelf");
  const names = (where) => where.locator("#shelf-chips [data-shelf-key]").evaluateAll((chips) => chips.map((chip) => chip.firstChild.textContent));
  await expect.poll(() => names(page)).toEqual(["Čítam", "Chcem čítať", "Prečítané", "Mám požičané", "Moja 1", "Moja 2", "Moja 3"]);
  // The fourth shelf is picked in the panel, which puts it into the row.
  await page.locator("#shelf-more").click();
  await page.locator('#shelf-more-panel [data-shelf-key="shelf:vlastna-4"]').click();
  const chip = page.locator('#shelf-chips [data-shelf-key="shelf:vlastna-4"]');
  const from = await chip.boundingBox();
  const to = await page.locator('#shelf-chips [data-shelf-key="status:Chcem čítať"]').boundingBox();
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + 22, to.y + 20, { steps: 12 });
  await page.waitForTimeout(100);
  await page.mouse.up();
  const wanted = ["Čítam", "Moja 4", "Chcem čítať", "Prečítané", "Mám požičané", "Moja 1", "Moja 2", "Moja 3"];
  await expect.poll(() => names(page)).toEqual(wanted);
  await expect.poll(() => JSON.stringify(drive.library().settings || {}), { timeout: 15000 }).toContain("tycitaj-shelf-chips");
  // A tap still opens a shelf and the order holds.
  await pickShelf(page, "Prečítané");
  await expect(page.locator("#shelf-title")).toHaveText("Prečítané");
  expect(await names(page)).toEqual(wanted);

  const context = await browser.newContext();
  const second = await context.newPage();
  await signIn(second, { drive });
  await openView(second, "shelf");
  await expect.poll(() => names(second)).toEqual(wanted);
  await context.close();

  await page.locator("#shelf-more").click();
  await page.locator("[data-chips-reset]").click();
  await expect.poll(() => names(page)).toEqual(["Čítam", "Chcem čítať", "Prečítané", "Mám požičané", "Moja 1", "Moja 2", "Moja 3"]);
  expect(errors).toEqual([]);
});

test.describe("finger", () => {
  test.use({ hasTouch: true, viewport: { width: 412, height: 860 } });
  test("a finger moves a shelf after a hold; a quick swipe scrolls the row", async ({ page }) => {
    await signIn(page);
    await openView(page, "shelf");
    const keys = () => page.locator("#shelf-chips [data-shelf-key]").evaluateAll((chips) => chips.map((chip) => chip.dataset.shelfKey));
    const before = await keys();
    const client = await page.context().newCDPSession(page);
    const touch = (type, x, y) => client.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    const box = await page.locator('#shelf-chips [data-shelf-key="status:Chcem čítať"]').boundingBox();
    const y = box.y + 20;
    const swipe = async (hold, distance) => {
      await touch("touchStart", box.x + 30, y);
      await page.waitForTimeout(hold);
      for (let step = 1; step <= 10; step += 1) {
        await touch("touchMove", box.x + 30 + (distance * step) / 10, y);
        await page.waitForTimeout(16);
      }
      await touch("touchEnd");
      await page.waitForTimeout(150);
    };
    await swipe(0, -90);
    expect(await keys()).toEqual(before);
    expect(await page.locator("#shelf-chips").evaluate((row) => row.scrollLeft)).toBeGreaterThan(0);
    await page.locator("#shelf-chips").evaluate((row) => { row.scrollLeft = 0; });
    await page.waitForTimeout(300);
    await swipe(500, -100);
    expect((await keys()).slice(0, 2)).toEqual(["status:Chcem čítať", "status:Čítam"]);
    // Letting go does not open the moved shelf.
    await expect(page.locator("#shelf-title")).toHaveText("Čítam");
  });
});

test("the yearly goal is the same on another device and the newer one wins", async ({ page, browser }) => {
  // A goal set before it travelled with the library is taken over.
  await page.addInitScript(() => {
    if (!localStorage.getItem("goal-seeded")) localStorage.setItem("tycitaj-year-goal", "31");
    localStorage.setItem("goal-seeded", "1");
  });
  const { drive, errors } = await signIn(page);
  const savedGoal = () => ((drive.library().settings || {})["tycitaj-year-goal"] || {}).value;
  await openView(page, "stats");
  await expect(page.locator("#reading-challenge-goal")).toHaveText("31");
  await expect.poll(savedGoal, { timeout: 15000 }).toBe("31");

  const context = await browser.newContext();
  const second = await context.newPage();
  await signIn(second, { drive });
  await openView(second, "stats");
  await expect(second.locator("#reading-challenge-goal")).toHaveText("31");
  await second.locator("#reading-goal-edit").click();
  await second.locator("#goal-input").fill("12");
  await second.locator("#goal-form").evaluate((form) => form.requestSubmit());
  await expect(second.locator("#reading-challenge-goal")).toHaveText("12");
  await expect.poll(savedGoal, { timeout: 15000 }).toBe("12");
  await context.close();

  await page.reload();
  await openView(page, "stats");
  await expect(page.locator("#reading-challenge-goal")).toHaveText("12", { timeout: 15000 });
  expect(errors).toEqual([]);
});

test("the Reading tab fits every phone without scrolling, also with a return reminder", async ({ page }) => {
  const library = sampleLibrary();
  const errors = (await signIn(page, { drive: createDrive(library) })).errors;
  const layout = () => page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollHeight - window.innerHeight,
      cover: box(".now-hero-cover").height,
      actionsInside: box(".now-hero-actions").bottom <= box(".now-hero").bottom,
      todayAboveMenu: box("#reading-today").bottom <= box("aside").top
    };
  });
  const phones = [[320, 568], [360, 640], [375, 667], [360, 740], [390, 844], [412, 915], [430, 932]];
  const measure = async () => {
    const covers = [];
    for (const [width, height] of phones) {
      await page.setViewportSize({ width, height });
      const now = await layout();
      expect(now, `${width}x${height}`).toMatchObject({ actionsInside: true, todayAboveMenu: true });
      expect(now.overflow, `${width}x${height}`).toBeLessThanOrEqual(0);
      expect(now.cover, `${width}x${height}`).toBeGreaterThan(90);
      covers.push(now.cover);
    }
    return covers;
  };
  const plain = await measure();
  // A taller phone gives the book more room.
  expect(plain.at(-1)).toBeGreaterThan(plain[1]);

  const due = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const other = await page.context().newPage();
  library.books.push({ ...library.books[0], id: "kniha-pozicana", title: "Požičaná kniha", ownership: "Požičané", loanFrom: "Zuzka", loanDue: due });
  await signIn(other, { drive: createDrive(library) });
  await expect(other.locator("#now-reading .loan-banner")).toBeVisible();
  page = other;
  const reminded = await measure();
  // The reminder takes its room from the book, not from the page.
  expect(reminded[4]).toBeLessThan(plain[4]);
  expect(errors).toEqual([]);
});

// An entry written in by hand, the given number of days ago.
async function logReading(page, daysAgo, pages) {
  await page.locator("[data-log-session]").first().click();
  await expect(page.locator("#reading-session-dialog")).toBeVisible();
  const date = new Date(Date.now() - daysAgo * 86400000);
  const value = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  if (daysAgo) {
    await page.locator("#reading-session-date-trigger").click();
    if (date.getMonth() !== new Date().getMonth()) await page.locator("#date-prev").click();
    await page.locator(`#date-grid [data-date="${value}"]`).click();
  }
  await page.locator('[data-session-minutes="15"]').click();
  await page.locator("#reading-session-end-page").fill(String(pages));
  await page.locator("#reading-session-form button[type=submit]").click();
  await expect(page.locator("#reading-session-dialog")).toBeHidden();
}

async function closeStreak(page, days) {
  const dialog = page.locator("#celebrate-dialog[data-kind=streak]");
  // A badge may come first.
  await expect(async () => {
    if (await page.locator("#celebrate-dialog").isVisible() && !await dialog.isVisible()) await page.locator("#celebrate-close").click();
    await expect(dialog).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15000 });
  await expect(page.locator("#celebrate-badge strong")).toHaveText(String(days));
  while (await page.locator("#celebrate-dialog").isVisible()) {
    await page.locator("#celebrate-close").click();
    await page.waitForTimeout(500);
  }
}

test("the streak window opens for yesterday written in later and again for the reading of today", async ({ page }) => {
  // The sample library was read two days ago, so yesterday makes the streak two days long.
  const { errors } = await signIn(page);
  await logReading(page, 1, 130);
  await closeStreak(page, 2);
  await openReadingScreen(page);
  await setReadingMinutes(page, 20);
  await page.locator("#reading-screen-save").click();
  await dragRuler(page, "#end-page-ruler", 200);
  await page.locator("#end-page-form button[type=submit]").click();
  await page.locator(".session-slip").click();
  await closeStreak(page, 3);
  expect(errors).toEqual([]);
});

test("the streak window opens when an older day joins the reading of today", async ({ page }) => {
  const { errors } = await signIn(page);
  await logReading(page, 0, 130);
  await expect(page.locator("#celebrate-dialog[data-kind=streak]")).toHaveCount(0);
  await logReading(page, 1, 140);
  await closeStreak(page, 3);
  // Another entry of the same day changes no streak.
  await logReading(page, 1, 150);
  await page.waitForTimeout(800);
  await expect(page.locator("#celebrate-dialog")).toBeHidden();
  expect(errors).toEqual([]);
});

test("a finished book counts with all its pages, also without entries", async ({ page }) => {
  const { errors } = await signIn(page);
  await openView(page, "stats");
  await page.locator('[data-stats-period="all"]').click();
  const tile = page.locator('[data-stat-detail="pages"]');
  // 30 pages from an entry of the open book and 250 of the finished one: about 1.5 cm of paper.
  await expect(tile.locator(".reading-stat-value")).toHaveText("280");
  await expect(tile).toContainText("1,5 cm");
  await tile.click();
  await expect(page.locator("#stats-detail-content")).toContainText("250 strán");
  expect(errors).toEqual([]);
});
