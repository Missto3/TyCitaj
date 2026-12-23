const { test, expect } = require("@playwright/test");
const { openDemo, openView, themeColor } = require("./helpers");

for (const mode of ["light", "dark"]) {
  test(`every view opens without script errors (${mode})`, async ({ page }) => {
    const errors = await openDemo(page, { mode });
    for (const view of ["shelf", "list", "stats", "reading"]) {
      await openView(page, view);
      await expect(page.locator(`#${view}-view`)).toBeVisible();
    }
    expect(errors).toEqual([]);
  });
}

test("English shows no leftover Slovak on the main screens", async ({ page }) => {
  const errors = await openDemo(page, { lang: "en" });
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator(".nav")).toContainText("Statistics");
  await openView(page, "stats");
  await expect(page.locator("#reader-level")).toContainText("Reader level");
  expect(errors).toEqual([]);
});

test("reader level opens the path dialog and closes it again", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "stats");
  await page.locator("#reader-level-number").click();
  const dialog = page.locator("#level-dialog");
  await expect(dialog).toBeVisible();
  await page.locator("#level-close").click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test("add book dialog opens and closes", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "shelf");
  await page.locator("#fab-add:visible, #add-button:visible").first().click();
  const dialog = page.locator("#book-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.locator("#add-chooser")).toBeVisible();
  await dialog.locator(".modal-close").first().click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test("book details, edit form, profile and list search work", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "shelf");
  await page.locator("#search").fill("duna");
  const found = page.locator("#book-grid [data-book-details]");
  await expect(found).toHaveCount(1);
  await found.click();
  const details = page.locator("#book-details-dialog");
  await expect(details).toBeVisible();
  await expect(details).toContainText("Duna");
  await details.locator("[data-detail-edit]").click();
  const form = page.locator("#book-dialog");
  await expect(form).toBeVisible();
  await expect(form.locator('[name="title"]')).toHaveValue("Duna");
  await page.locator("#cancel-form").click();
  await expect(form).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();

  await openView(page, "reading");
  await page.locator("#profile-button").click();
  await expect(page.locator("#profile-dialog")).toBeVisible();
  await page.locator("#profile-close").click();
  await expect(page.locator("#profile-dialog")).toBeHidden();

  await openView(page, "stats");
  for (const button of await page.locator("[data-stats-period]").all()) if (await button.isVisible()) await button.click();
  expect(errors).toEqual([]);
});

test("the reader's path scrolls inside its dialog, not the page under it", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 640 });
  const errors = await openDemo(page);
  await openView(page, "stats");
  await page.locator("#reader-level-number").click();
  const body = page.locator("#level-body");
  await expect(body).toBeVisible();
  // Every level has its own name, the reached ones are ticked, and badges show what is earned and what is near.
  await expect(body.locator(".level-step.is-now")).toHaveCount(1);
  expect(await body.locator(".level-step.is-done").count()).toBeGreaterThan(0);
  const names = await body.locator(".level-step strong").allTextContents();
  expect(new Set(names).size).toBe(names.length);
  expect(names.length).toBeGreaterThanOrEqual(20);
  expect(await body.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  const pageScroll = await page.evaluate(() => window.scrollY);
  await body.hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
  expect(errors).toEqual([]);
});

test("the green pill of the bottom menu flies to the opened tab", async ({ page }) => {
  await openDemo(page);
  const pill = () => page.evaluate(() => {
    const nav = document.querySelector(".nav");
    const active = nav.querySelector("button.active").getBoundingClientRect();
    const matrix = new DOMMatrix(getComputedStyle(nav, "::before").transform);
    return { pill: Math.round(nav.getBoundingClientRect().left + matrix.m41), active: Math.round(active.left) };
  });
  for (const view of ["stats", "shelf", "reading"]) {
    await openView(page, view);
    await expect.poll(async () => { const now = await pill(); return Math.abs(now.pill - now.active); }, { timeout: 3000 }).toBeLessThanOrEqual(2);
  }
});

test("the shelf search looks in the whole library, not only in the open shelf", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "shelf");
  // The shelf that opens holds the books being read; this one waits on another shelf.
  await expect(page.locator("#book-grid")).not.toContainText("Krstný otec");
  await page.locator("#search").fill("krstný");
  await expect(page.locator("#book-grid")).toContainText("Krstný otec");
  await expect(page.locator("#search-scope")).toBeVisible();
  await page.locator("#search").fill("");
  await expect(page.locator("#search-scope")).toBeHidden();
  await expect(page.locator("#book-grid")).not.toContainText("Krstný otec");
  expect(errors).toEqual([]);
});

test("menu items show no tap highlight and take the colours of the library room", async ({ page }) => {
  await openDemo(page);
  const menu = page.locator("aside");
  expect(await page.locator(".nav button").first().evaluate((button) => getComputedStyle(button).webkitTapHighlightColor)).toBe("rgba(0, 0, 0, 0)");
  const plain = await menu.evaluate((element) => getComputedStyle(element).backgroundColor);
  await openView(page, "shelf");
  if (await page.locator("#shelf-style-button").isHidden()) await page.locator("#shelf-view-toggle").click();
  await expect(page.locator("body")).toHaveClass(/shelf-room/);
  await expect.poll(() => menu.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(plain);
  await openView(page, "reading");
  await expect.poll(() => menu.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(plain);
});

test("on a computer the menu is the same floating pill and the content is a centred column", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = await openDemo(page);
  const menu = await page.locator("aside").boundingBox();
  // Floating at the bottom, in the middle, no wider than on a phone; not a sidebar.
  expect(menu.width).toBeLessThanOrEqual(480);
  expect(menu.y).toBeGreaterThan(600);
  expect(Math.abs(menu.x + menu.width / 2 - 640)).toBeLessThan(3);
  const column = await page.locator(".now-hero").boundingBox();
  expect(column.width).toBeLessThanOrEqual(1000);
  expect(Math.abs(column.x + column.width / 2 - 640)).toBeLessThan(3);
  // It takes the colours of the library room like on a phone.
  const plain = await page.locator("aside").evaluate((element) => getComputedStyle(element).backgroundColor);
  await openView(page, "shelf");
  if (await page.locator("#shelf-style-button").isHidden()) await page.locator("#shelf-view-toggle").click();
  await expect.poll(() => page.locator("aside").evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(plain);
  expect(errors).toEqual([]);
});

test("opening the filters does not light up the select button next to it", async ({ page }) => {
  await openDemo(page);
  await openView(page, "list");
  const color = (selector) => page.locator(selector).evaluate((element) => getComputedStyle(element).backgroundColor);
  const resting = await color("#list-select-toggle");
  await page.locator("#list-filter-toggle").click();
  await expect(page.locator("#list-filters")).toBeVisible();
  expect(await color("#list-select-toggle")).toBe(resting);
  expect(await color("#list-filter-toggle")).not.toBe(resting);
});

test("badges and levels open as two separate windows", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "stats");
  await page.locator("#reader-level-badges").click();
  const body = page.locator("#level-body");
  await expect(page.locator("#level-title")).toHaveText("Odznaky");
  await expect(body.locator(".level-step")).toHaveCount(0);
  expect(await body.locator(".reward-medal.is-earned").count()).toBeGreaterThan(0);
  // A tapped medal says what it takes and how far it is.
  const locked = body.locator(".reward-family").first().locator(".reward-medal:not(.is-earned)").last();
  await locked.click();
  await expect(body.locator(".reward-family").first().locator(".reward-line")).toContainText(/\d+ \/ \d+/);
  await page.locator("#level-close").click();
  await page.locator("#reader-level-number").click();
  await expect(page.locator("#level-title")).toHaveText("Cesta čitateľa");
  await expect(body.locator(".reward-medal")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the period switch stays in view while the statistics scroll", async ({ page }) => {
  await openDemo(page);
  await openView(page, "stats");
  await page.mouse.wheel(0, 900);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await expect(page.locator(".stats-period-selector")).toBeInViewport();
});

test("the book card on the Reading tab ends above the bottom menu", async ({ page }) => {
  await openDemo(page);
  const hero = await page.locator(".now-hero").boundingBox();
  const menu = await page.locator(".nav").boundingBox();
  expect(hero.y + hero.height).toBeLessThanOrEqual(menu.y);
});

test("a date is chosen in the app's own calendar and an open dialog dims the top bar too", async ({ page }) => {
  const errors = await openDemo(page);
  const resting = await themeColor(page);
  await page.locator("[data-log-session]").first().click();
  await expect(page.locator("#reading-session-dialog")).toBeVisible();
  await expect.poll(() => themeColor(page)).not.toBe(resting);
  await page.locator("#reading-session-date-trigger").click();
  await expect(page.locator("#date-dialog")).toBeVisible();
  await page.locator("#date-prev").click();
  await page.locator('#date-grid button:has-text("15")').click();
  await expect(page.locator("#date-dialog")).toBeHidden();
  const expected = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 15);
  const value = `${expected.getFullYear()}-${String(expected.getMonth() + 1).padStart(2, "0")}-15`;
  await expect(page.locator("#reading-session-date")).toHaveValue(value);
  await expect(page.locator("#reading-session-date-trigger")).toContainText("15.");
  await page.keyboard.press("Escape");
  await expect.poll(() => themeColor(page)).toBe(resting);
  expect(errors).toEqual([]);
});

test("the period switch is glued to the top edge once the statistics scroll past it", async ({ page }) => {
  await openDemo(page);
  await openView(page, "stats");
  const block = page.locator("#stats-period-block");
  await expect(block).not.toHaveClass(/is-stuck/);
  await page.mouse.wheel(0, 900);
  await expect(block).toHaveClass(/is-stuck/);
  // Glued: its top is at the top edge of the screen and the bar behind it has round corners only at the bottom.
  await expect.poll(() => block.evaluate((element) => Math.round(element.getBoundingClientRect().top))).toBe(0);
  const corners = await block.evaluate((element) => {
    const style = getComputedStyle(element, "::before");
    return [style.borderTopLeftRadius, style.borderBottomLeftRadius];
  });
  expect(corners[0]).toBe("0px");
  expect(corners[1]).not.toBe("0px");
  await page.mouse.wheel(0, -2000);
  await expect(block).not.toHaveClass(/is-stuck/);
});

test("the period and the buttons of its switch are in one font", async ({ page }) => {
  await openDemo(page);
  await openView(page, "stats");
  const font = (selector) => page.locator(selector).first().evaluate((element) => getComputedStyle(element).fontFamily);
  expect(await font("#stats-period-label")).toBe(await font(".stats-period-button"));
});

test("changing the language keeps the reader in the open profile", async ({ page }) => {
  const errors = await openDemo(page);
  await page.locator("#profile-button").click();
  const english = page.locator('#profile-dialog [data-lang="en"]');
  await english.scrollIntoViewIfNeeded();
  await english.click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  // Still the demo, the profile is open again and English is the chosen option.
  await expect(page.locator("#profile-dialog")).toBeVisible();
  await expect(page.locator("#profile-title")).toHaveText("Profile");
  await expect(english).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".demo-bar")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a switch in the profile has one pill that moves to the chosen option", async ({ page }) => {
  await openDemo(page);
  await page.locator("#profile-button").click();
  const group = page.locator("#export-format-switch");
  await group.scrollIntoViewIfNeeded();
  const pillLeft = () => group.evaluate((element) => new DOMMatrix(getComputedStyle(element, "::before").transform).m41);
  const before = await pillLeft();
  await group.locator("button").nth(2).click();
  await expect.poll(pillLeft).toBeGreaterThan(before + 50);
});

test("selecting all books does not move the buttons of the selection bar", async ({ page }) => {
  await openDemo(page);
  await openView(page, "list");
  await page.locator("#list-select-toggle").click();
  const places = () => page.locator("#list-select-bar button").evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect();
    return [Math.round(box.right), Math.round(box.top)].join(":");
  }));
  const before = await places();
  await page.locator("#list-select-all").click();
  await expect(page.locator("#list-select-all")).toHaveText("Zrušiť výber");
  expect(await places()).toEqual(before);
});

test("the profile is in the menu on every tab and the menu ends with all books", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const errors = await openDemo(page);
  expect(await page.locator(".nav button[data-view]").evaluateAll((items) => items.map((item) => item.dataset.view))).toEqual(["reading", "shelf", "stats", "list"]);
  for (const view of ["shelf", "stats", "list", "reading"]) {
    await openView(page, view);
    // The name of the open tab fits even on a small phone.
    const label = page.locator(".nav button.active span:last-child");
    expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.locator(".nav #profile-button").click();
    await expect(page.locator("#profile-dialog")).toBeVisible();
    await page.locator("#profile-close").click();
    await expect(page.locator("#profile-dialog")).toBeHidden();
    await expect(page.locator(`.nav button[data-view="${view}"]`)).toHaveClass(/active/);
  }
  expect(errors).toEqual([]);
});

test("a reader can use an own photo instead of the one from the Google account", async ({ page }) => {
  await openDemo(page);
  await page.locator("#profile-button").click();
  await expect(page.locator("#profile-photo-remove")).toBeHidden();
  const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  await page.locator("#profile-photo-input").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: picture });
  await expect(page.locator("#profile-avatar")).toHaveAttribute("src", /^data:image\/jpeg/);
  await expect(page.locator("#account-avatar")).toHaveAttribute("src", /^data:image\/jpeg/);
  // In the menu the photo fills its circle: the placeholder is gone and the picture is not pushed aside.
  await expect(page.locator("#account-avatar-placeholder")).toBeHidden();
  const circle = await page.locator("#profile-button").boundingBox();
  const photo = await page.locator("#account-avatar").boundingBox();
  expect(Math.abs(photo.x - circle.x) + Math.abs(photo.y - circle.y)).toBeLessThan(2);
  expect(Math.abs(photo.width - circle.width) + Math.abs(photo.height - circle.height)).toBeLessThan(3);
  await page.locator("#profile-photo-remove").click();
  await expect(page.locator("#profile-avatar")).toBeHidden();
  await expect(page.locator("#profile-photo-remove")).toBeHidden();
});

test("eight colour themes fit the dialog, each with its name, and a new one recolours the app", async ({ page }) => {
  await openDemo(page);
  await page.locator("#profile-button").click();
  await expect(page.locator("#theme-swatches .theme-swatch")).toHaveCount(8);
  // Nothing sticks out of the dialog and no name is covered (the row of circles used to run over its label).
  const fits = await page.locator("#profile-dialog").evaluate((dialog) => {
    const box = dialog.getBoundingClientRect();
    return [...dialog.querySelectorAll(".theme-swatch, [data-mode-choice]")].every((item) => {
      const place = item.getBoundingClientRect();
      return place.left >= box.left && place.right <= box.right;
    }) && [...dialog.querySelectorAll(".profile-content, .profile-panel")].every((part) => part.scrollWidth <= part.clientWidth + 1);
  });
  expect(fits).toBe(true);
  const before = await page.locator(".nav").evaluate((nav) => getComputedStyle(nav, "::before").backgroundColor);
  await page.locator('[data-theme-choice="lavender"]').click();
  await expect(page.locator("#theme-name")).toHaveText("Levanduľa");
  expect(await page.locator(".nav").evaluate((nav) => getComputedStyle(nav, "::before").backgroundColor)).not.toBe(before);
});

test("on a phone the rows of the profile leave no empty space and the themes fit", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openDemo(page);
  await page.locator("#profile-button").click();
  await expect(page.locator(".theme-swatch").first()).toBeVisible();
  const rows = await page.locator("#profile-dialog .profile-row").evaluateAll((items) => items.filter((row) => row.offsetHeight).map((row) => {
    const copy = row.querySelector(".profile-row-copy");
    const text = [...(copy ? copy.children : [])].reduce((sum, part) => sum + part.getBoundingClientRect().height, 0);
    return copy ? copy.getBoundingClientRect().height - text : 0;
  }));
  expect(rows.length).toBeGreaterThan(3);
  expect(Math.max(...rows)).toBeLessThan(24);
  const swatches = await page.locator(".theme-swatch").evaluateAll((items) => items.every((item) => item.getBoundingClientRect().right <= innerWidth && item.scrollWidth <= item.clientWidth + 1));
  expect(swatches).toBe(true);
});

test("text is readable in every theme, light and dark", async ({ page }) => {
  await openDemo(page);
  const problems = [];
  for (const mode of ["light", "dark"]) {
    for (const theme of ["forest", "ocean", "lavender", "rose", "terracotta", "graphite", "library", "midnight"]) {
      await page.evaluate(([nextMode, nextTheme]) => {
        localStorage.setItem("tycitaj-mode", nextMode);
        localStorage.setItem("tycitaj-theme", nextTheme);
      }, [mode, theme]);
      await page.reload();
      await page.locator("#demo-start").click();
      await expect(page.locator(".nav")).toBeVisible();
      problems.push(...await page.evaluate((name) => {
        const style = getComputedStyle(document.documentElement);
        const light = (token) => {
          const hex = style.getPropertyValue(token).trim();
          const part = (at) => { const value = parseInt(hex.slice(at, at + 2), 16) / 255; return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
        };
        const pairs = [["--t-242822", "--b-f5f2eb", 7], ["--t-242822", "--b-fffefa", 7], ["--t-5d6257", "--b-fffefa", 4.5], ["--t-49624d", "--b-fffefa", 4.5],
          ["--t-49624d", "--b-f5f2eb", 4.5], ["--t-ffffff", "--b-49624d", 4.5], ["--t-405d44", "--b-e2ebdd", 4.5], ["--t-7f5b1b", "--b-f6e7c6", 4.5]];
        return pairs.map(([text, back, least]) => {
          const [high, low] = [light(text), light(back)].sort((a, b) => b - a);
          return [`${name} ${text} on ${back}`, (high + 0.05) / (low + 0.05), least];
        }).filter(([, ratio, least]) => ratio < least).map(([what, ratio]) => `${what}: ${ratio.toFixed(2)}`);
      }, `${mode} ${theme}`));
    }
  }
  expect(problems).toEqual([]);
});

test("the statistics keep every number and nothing sticks out, on a phone and on a wide screen", async ({ page }) => {
  const errors = await openDemo(page);
  await openView(page, "stats");
  for (const [width, period] of [[360, "month"], [360, "all"], [1280, "month"], [1280, "year"]]) {
    await page.setViewportSize({ width, height: 860 });
    await page.locator(`[data-stats-period="${period}"]`).click();
    const tiles = page.locator("#reading-stats-grid .reading-stat");
    await expect(tiles).toHaveCount(8);
    await expect(page.locator("#reading-stats-grid .reading-stat-value")).toHaveCount(8);
    // The grid is full: the tiles leave no hole and end on one line.
    const grid = await page.locator("#reading-stats-grid").evaluate((element) => {
      const gap = parseFloat(getComputedStyle(element).columnGap);
      const own = element.getBoundingClientRect();
      const area = [...element.children].reduce((sum, item) => sum + (item.offsetWidth + gap) * (item.offsetHeight + gap), 0);
      return area / ((own.width + gap) * (own.height + gap));
    });
    expect(Math.abs(grid - 1)).toBeLessThan(0.02);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const cut = await page.locator(".reading-stat-value, .reading-stat-note, .stats-record strong, .stats-place strong").evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth + 1 && item.clientWidth).map((item) => item.textContent));
    expect(cut).toEqual([]);
  }
  await page.locator('[data-stat-detail="pages"]').click();
  await expect(page.locator("#stats-detail-dialog")).toBeVisible();
  expect(errors).toEqual([]);
});

test("every finished book lies on the pile of its month and has a place on the shelf of the challenge", async ({ page }) => {
  await openDemo(page);
  await openView(page, "stats");
  const count = Number(await page.locator("#reading-challenge-count").textContent());
  await expect(page.locator("#reading-challenge-shelf i:not(.is-free)")).toHaveCount(await page.locator(".stats-pile i").count());
  await expect(page.locator("#reading-challenge-shelf i")).toHaveCount(24);
  expect(count).toBeGreaterThan(0);
});

test("statistics tell more from less: the podium by reading time, months of the year by reading days", async ({ page }) => {
  await openDemo(page);
  await openView(page, "stats");
  await page.locator('[data-stats-period="year"]').click();
  const bars = await page.locator("#stats-authors .stats-step-block").evaluateAll((items) => items.map((item) => item.offsetHeight));
  expect(bars.length).toBeGreaterThan(2);
  // Every author here has one book; the steps still differ, because the time spent with them differs.
  expect(new Set(bars).size).toBeGreaterThan(1);
  const months = await page.locator('.cal-year button:not([data-level="0"])').evaluateAll((items) => items.map((item) => [item.querySelector("small").textContent, getComputedStyle(item).backgroundColor]));
  const shades = new Map(months);
  // As many shades as there are different numbers of days.
  expect(new Set(shades.values()).size).toBe(shades.size);
});

test("a message is a round floating card, not a box with a coloured edge", async ({ page }) => {
  await openDemo(page);
  await page.locator("#profile-button").click();
  await page.locator("#profile-photo-input").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64") });
  const toast = page.locator("#toast.show");
  await expect(toast).toBeVisible();
  const look = await toast.evaluate((element) => { const style = getComputedStyle(element); return [style.borderLeftWidth, style.borderTopWidth, parseFloat(style.borderTopLeftRadius)]; });
  expect(look[0]).toBe(look[1]);
  expect(look[2]).toBeGreaterThanOrEqual(26);
});

test("the Library theme is a dark room with light buttons, whatever mode is set", async ({ page }) => {
  const errors = await openDemo(page, { mode: "light" });
  await page.locator("#profile-button").click();
  await page.locator('[data-theme-choice="library"]').click();
  await expect(page.locator("#theme-name")).toHaveText("Knižnica");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
  await expect(page.locator('[data-mode-choice="light"]')).toBeDisabled();
  await expect(page.locator("#mode-note")).toHaveText("Táto téma je vždy tmavá.");
  const light = (colour) => { const [red, green, blue] = colour.match(/\d+/g).map(Number); return (red + green + blue) / 3; };
  // The page is dark, the pill of the open tab is light and the words on it are dark.
  expect(light(await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor))).toBeLessThan(60);
  expect(light(await page.locator(".nav").evaluate((nav) => getComputedStyle(nav, "::before").backgroundColor))).toBeGreaterThan(200);
  expect(light(await page.locator(".nav button.active").evaluate((tab) => getComputedStyle(tab).color))).toBeLessThan(80);
  // Back to a theme that follows the mode.
  await page.locator('[data-theme-choice="forest"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
  await expect(page.locator('[data-mode-choice="light"]')).toBeEnabled();
  expect(errors).toEqual([]);
});
