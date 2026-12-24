# TyCitaj architecture

This is the map of the app: what lives where, and the rules for changing it. Read it before adding code, so that
nothing is built twice. It was written on 2026-12-22, when the single 12 900-line `public/index.html` was split into files; the scripts became ES modules the same day.

## How the app is built and served

- `server.js` (Express 5, Node 24) serves `public/` and the `/api` routes. There is no build step: the browser loads the files in `public/` as they are.
- The Android app (Capacitor, `android/`) is a shell that loads the same web app from the server (`server.url` in `capacitor.config.json`).
- `public/index.html` is markup only. Styles are in `public/css/`, scripts in `public/js/`.
- **Asset versions are automatic.** `server.js` hashes all files in `public/` and puts the hash in place of `__ASSET_VERSION__` in `index.html` and `service-worker.js`; it also fills the offline file list (`__APP_SHELL__`) and the import map (`__IMPORT_MAP__`) from what `index.html` loads. Never write a version number by hand. In production the hash is computed at start, so a deploy needs a server restart (the Docker rebuild does that).

## Folder map

```
public/
  index.html            markup only: screens, dialogs, <link> and <script> tags, the list of app modules
  service-worker.js     offline cache (template, filled in by server.js)
  css/                  styles, see below
  js/
    boot/               runs in <head> before the first paint
    platform/           offline store (IndexedDB) and the Android bridge
    i18n/               English dictionary
    core/               shared building blocks: no feature depends on another feature through these
    features/           one file per feature: its functions, its state and its event listeners
    app/                whole-app pieces: render, navigation, start-up
server.js               the list of routes, in the order they are tried
server/                 what the routes do, one file per concern (see "Server")
bookmory.js             Bookmory import and export
android/                Capacitor Android project (Java plugin, widget, notifications)
test/                   node --test: Bookmory, series, native sign-in, server (sessions, headers, body limits), file structure, lint
e2e/                    Playwright: real clicks in Chrome against the demo mode
docs/                   this file, upravy.md (change log in Slovak)
```

## Scripts

All files in `js/core`, `js/features` and `js/app` are **ES modules**. Nothing is global: a file uses a name from
another file only after importing it, and others can use only what it exports. `index.html` loads one script,
`js/app/main.js`, which pulls in the rest. The four files in `boot/`, `platform/` and `i18n/` stay classic scripts;
they run first and publish what they offer on `window`.

- **Imports are plain relative paths** (`import { $ } from "../core/dom.js";`), with no version. `index.html` lists every module in a `<link rel="modulepreload">`; from that list `server.js` builds the import map that sends each import to the versioned address. So every module is fetched once, in parallel, and the offline cache holds the same addresses.
- **A module does nothing when it loads.** It only declares functions, constants and variables. Listener registration, start-up calls and first values that are computed (a call, `localStorage`, the date) are in the file's `setup<File>()` function at the end of the file; a variable set there is declared with `let` at the top. `app/main.js` calls every setup function once, in the order of the module list in `index.html`, each in its own `try` so that one failing file does not stop the rest. Because of this the order in which the browser loads the modules does not matter, and files may import each other in a circle (30 of them do). Lint enforces it, and a UI test loads all modules in reverse order.
- **Imports go one way.** `core` never imports from `features` or `app`, and no imports make a circle (checked by `npm test`). A module that needs something from above asks for it through `core/actions.js`. Before adding an action there, see whether the function can move down instead: a helper or a piece of state that two modules share belongs in a lower module.
- **An imported variable is read-only.** A `let` that other files change has a setter next to it (`setBooks(value)` in `core/state.js`); inside its own file it is assigned directly. Changing the contents of an object or array (`books.push`, `timer.elapsed = 0`) needs no setter.
- A name that is used but not imported fails only when that line runs. `npm test` runs ESLint (`no-undef`, unused imports) to catch it before that.
- Start-up calls belong in `app/main.js`, which runs last.

| File | What lives there |
| --- | --- |
| `js/core/dom.js` | DOM helpers used everywhere: element lookup and HTML escaping. |
| `js/core/i18n.js` | Interface language and the render-time Slovak to English translation. |
| `js/core/elements.js` | References to the dialogs and forms that several features share. |
| `js/core/state.js` | Shared application state: books, account, timer, filters, scanner. |
| `js/core/actions.js` | Actions any module may ask for (`render`, `loadBooks`, `openBookDetails` and others) without importing the module that does them; `app/main.js` connects them with `provideActions`. |
| `js/core/color.js` | Colour arithmetic: hex to hue, saturation and lightness, and back. |
| `js/core/wake-lock.js` | Keeps the screen on while reading. |
| `js/core/account-settings.js` | Settings kept per account (`name:email` in localStorage): the look of the shelf, its orders, the yearly goal, the flags of the first reading of a day. Those in `SYNCED_SETTINGS` (look, orders and view of the shelves, yearly goal) also travel with the library as its `settings`, each with its own time of change; the newer one wins. The first account that signs in takes over the old value without an account. |
| `js/core/synced-settings.js` | Settings of an account read from the device, and those that arrive with the library from Drive. |
| `js/core/icons.js` | Inline SVG icons shared by several features. |
| `js/core/format.js` | Formatting of durations, dates and counts. |
| `js/core/toast.js` | Toast messages. |
| `js/core/dialogs.js` | Confirmation dialog (askConfirm). |
| `js/core/dropdown.js` | Custom dropdown over native selects and the hours/minutes duration input. |
| `js/core/date-picker.js` | The app's own calendar dialog over every `<input type="date">` (the field keeps its value, a button shows it). |
| `js/core/ruler.js` | Finger-dragged ruler input (reading goal in minutes or as a clock time, end page). |
| `js/core/rest.js` | Resting state: no touch for a while stops decorative motion and slows background checks. |
| `js/core/appearance.js` | Light and dark mode and the colour themes computed from the design tokens. Eight themes. Six are a hue and a saturation in `THEMES` with a light paper tinted in the same family (`light`); a removed theme is sent to its nearest relative by `THEME_ALIASES`. Gold and red keep their meaning in every theme. A UI test measures the contrast of the main pairs of text and background in every theme, light and dark. Two themes (Library, Midnight) are of another character: always dark (`force`), a coloured dark background (`paper`) and light buttons with dark text (`button`). `theme-preload.js` repeats the list of always-dark themes. |
| `js/core/book-model.js` | Pure helpers over a book record: status, progress, ownership, tags, activity times. |
| `js/core/book-markup.js` | Small pieces of markup of a book used in several places: stars, cover. |
| `js/core/local-book.js` | A book made and compared in the device: new id, ISBN-13, duplicates, the record before the server has seen it. |
| `js/core/offline-queue.js` | Queued changes and service worker registration. |
| `js/core/offline-cache.js` | Values kept in the device for offline use. |
| `js/core/sync-status.js` | What the reader sees about syncing: the banner and the Google Drive row in the profile. |
| `js/core/drive-sync.js` | Library stored on the device and synced to the user's Google Drive. |
| `js/core/drive-state.js` | State of the library on Google Drive: the library in memory, the mode, the last sync and its error. |
| `js/core/api.js` | api(): one entry point for server and local library requests. |
| `js/core/android-bridge.js` | Whether the app runs inside the Android app. |
| `js/features/account.js` | Sign-in, account profile, nickname and the reader's own photo (kept with the nickname in the library's `profile`). |
| `js/features/account-identity.js` | Name and photo of the signed-in reader. |
| `js/features/library-repair.js` | Recovery of lost books and merging of duplicate books. |
| `js/features/open-library.js` | Opening the library from Google Drive, and the one-time move of an old library from the server. |
| `js/features/sync-conflicts.js` | Dialog for conflicts between the device and the server. |
| `js/features/catalog-sync.js` | Background refresh of book data and ratings from shop catalogues. |
| `js/features/cover-color.js` | Colour picked from a book cover and the palette it is matched to. |
| `js/features/system-bars.js` | Colour of the bars around the app (Android system bars, theme-color on the web). |
| `js/features/home-widget.js` | Data for the Android home screen widget. |
| `js/features/loans.js` | Borrowed and lent books: labels, due banner, reminders, return. |
| `js/features/ratings.js` | Star rating: display, drag input, external rating sources. |
| `js/features/shelves.js` | Shelf tab: taps on books and buttons, search by ISBN, and the menu of the shelf (`#shelf-menu`): order, covers or 3D, look, sharing. A new action of a shelf goes into the menu, not above the books. On the 3D shelf the search is there too and shows after it is chosen. |
| `js/features/shelf-model.js` | Shelves as data: which there are, which books belong to them, saving. Nothing is drawn here. |
| `js/features/shelf-dialog.js` | Dialog of an own shelf: name, kind, filter, picking of books, deleting. |
| `js/features/shelf-chips.js` | The row of shelves above the books, the choice of a shelf and the order of the row: hold and drag (Alt and an arrow on the keyboard), kept in the account setting `tycitaj-shelf-chips`, which travels with the library. |
| `js/features/shelf-figures.js` | Drawn figures for the 3D shelf (SVG pictures): things from books and things people keep between books at home. A figure has a kind: it stands, sits on the edge of the board (`sit`, drawn in a taller box) or gives light (`glow:<colour>`); `FIGURE_GROUPS` is the order in the look sheet, `FIGURE_SIZES` how big a figure stands next to the books. |
| `js/features/shelf-3d.js` | 3D shelf with spines, its look (wood, wall, lights: how they hang (garland, icicles, curtain) and the shape of a bulb (round, stars, hearts, snowflakes; the shaped ones are a mask written into `shelf-lights.css` by `TyCitaj_temp/tools/lights/bulbs.cjs`); figures) and the look sheet. Also the order of every shelf: `SHELF_ORDER_RULES` says which orders suit a kind of shelf and which is the default; the choice is remembered per shelf and account and holds for covers and spines alike. |
| `js/features/spine-style.js` | Look of a book spine (colour, label) and the colours of the library room. |
| `js/features/shelf-drag.js` | Dragging on the 3D shelf while its look is edited: a book to a new place, a figure along the shelf or off it, a figure from the look sheet onto the shelf. A finger picks up after a short hold (a swipe still scrolls), a mouse at once; a tap keeps working. |
| `js/features/book-3d.js` | 3D book dialog. |
| `js/features/shelf-sharing.js` | Sharing a shelf by link, followed shelves, import of a shared list. |
| `js/features/book-list.js` | All books list: filters. Selection and bulk edit (status, shelf, tag, delete), started by the button or by holding a book; only here, a shelf has none. |
| `js/features/stats.js` | Statistics: period, numbers, piles of finished books, genres and authors, yearly goal. |
| `js/features/stats-records.js` | Records and curiosities. |
| `js/features/stats-details.js` | Detail dialogs: what is behind a number, a genre or an author; opening the list filtered by it. |
| `js/features/reading-streaks.js` | Days with reading and the streaks they make. |
| `js/features/stats-pictures.js` | Drawings of the statistics, markup only: a stack of paper for pages, a dial for the pace, a clock, a flame with the last seven days, piles of finished books, the challenge as a shelf, genres as bubbles, authors on a podium, records as cards. A new number gets a picture here, not another row of a table. |
| `js/features/reader-level.js` | Rewards: reader level (every level its own name), badges, the reader's path dialog and the badges dialog (two doors of one card), celebration of a new level or badge. |
| `js/features/reading-goal.js` | Reading goal for one session: ruler, alert, sound. |
| `js/features/reading-screen.js` | Full-screen reading mode, opening and closing of the book, shelving. |
| `js/features/reading-state.js` | Whether the reading screen is open or just closing, and who waits for its end. |
| `js/features/reading-motion.js` | How the reading screen grows out of the cover and shrinks back (transform and opacity only). |
| `js/features/session-slip.js` | Slip with pages, pace and streak shown after a reading. |
| `js/features/reading-timer.js` | Reading timer: start, save, display, notification, screen kept on. |
| `js/features/timer-sync.js` | State of the timer: kept in the device, sent to the account, taken over from other devices. |
| `js/features/end-page.js` | Dialog that asks for the last page when a reading is saved. |
| `js/features/timer-book-picker.js` | Choosing the book for the timer. |
| `js/features/now-reading.js` | Reading tab: current book hero, today, next reads. |
| `js/features/reading-sessions.js` | Manual reading entries: add, edit, delete. |
| `js/features/reading-rewards.js` | What follows a saved reading, in this order: the slip over the shelving animation (pages, pace, streak; no pace when it would be unreal), confetti for the first saved reading of a day, the window of the streak whenever it grew (`grownStreak`, also after an entry written in by hand or edited), the question for a rating after a finished book. |
| `js/features/dnf.js` | Did-not-finish dialog. |
| `js/features/celebration.js` | Full-screen celebration of a streak or a finished book (waits until the reading screen is closed) and the short burst of confetti. |
| `js/features/book-details.js` | Book detail dialog. |
| `js/features/series.js` | Series of a book: found by the server once per book (`seriesChecked`), volumes in the detail matched with the library, missing ones added with one tap, edit by hand. A name the reader wrote is never replaced. |
| `js/features/series-lookup.js` | Series of a book looked up and filled into the form. |
| `js/features/book-form.js` | Add and edit book form. |
| `js/features/book-form-fields.js` | Fields of the book form that depend on each other: cover, loan, release, pages, date, choices, tags. |
| `js/features/book-lookup.js` | Book data for the form: lookup by title, ISBN or link, from the server or straight from the device. |
| `js/features/isbn-scanner.js` | ISBN scanner: camera, barcode and OCR. |
| `js/features/scan-target.js` | What happens with a scanned ISBN: search, timer, shelf or the form. |
| `js/features/passage-ocr.js` | Photo of a passage into notes. |
| `js/features/import-export.js` | Library export and import (JSON, CSV, Bookmory). |
| `js/features/app-update.js` | Android app update check. |
| `js/features/demo.js` | Demo mode without sign-in. |
| `js/app/render.js` | render() and loadBooks(): redraw of the whole app after a data change. |
| `js/app/navigation.js` | Tabs, back button history and overlays. |
| `js/app/events.js` | Event listeners that do not belong to one feature. |
| `js/app/main.js` | Start-up: first calls and intervals. |

Also: `js/boot/theme-preload.js` (mode and cached theme before the first paint), `js/platform/offline-store.js`,
`js/platform/native-android.js`, `js/i18n/en.js`: classic scripts, loaded by their own `<script>` tags before the app module.

### Speed and battery

Measured on 2026-12-22 with a 211-book library and a slowed-down processor; these rules came out of it.

- **A tab that is not on screen is not redrawn.** `render()` draws the shared parts and the tab that is open; the others are marked and drawn by `renderPendingView(view)` when they open (the statistics also when the profile dialog opens). New per-tab drawing goes into `renderShelfView`, `renderListView` or `renderStatsView` in `app/render.js`.
- **Once a second only the clock.** `tickTimer()` updates the time, the ring and the goal; the full `updateTimerDisplay()` (today's minutes over the whole library, Android notification) runs on a state change and once a minute.
- **Nothing moves when the app rests.** `core/rest.js` puts `is-resting` on `<body>` after 20 seconds without a touch; every endless animation must be listed in the pause rule at the end of `css/base.css`. `e2e/battery.spec.js` fails if one keeps running. Endless motion over a large area (the shelf lights) goes in steps, not as a smooth fade.
- **No transition restarted on a timer.** A transition restarted every second is an animation that never ends (the timer ring did that).
- **No 3D transform on things that come in hundreds.** A transformed solid is several graphics layers; 155 books on the 3D shelf were 942 layers and every switch to the shelf and every scroll stuttered. Books at rest are drawn flat and become solids only under the mouse or keyboard focus.
- Cards and rows in long lists have `content-visibility: auto`; cover pictures in lists are `loading="lazy"`.
- While the app rests, the check for changes from other devices runs every 2 minutes instead of every 15 seconds.

### Rules for scripts

1. **A feature owns its file.** Functions, feature state and the feature's `addEventListener` calls go into `js/features/<feature>.js`. Look in the table first; add a new file only for a new feature: add its `<link rel="modulepreload">` line to `index.html` in the right group and, if it has a setup function, add that to the list in `app/main.js` at the same place.
2. **Shared state** (books, account, timer, filters) is declared in `core/state.js`. State used by one feature stays in that feature's file. Other files change a variable through its setter.
3. **Reuse before writing.** Dialog confirmation is `askConfirm`, messages are `showToast`, a finger slider is `createRuler`, dropdowns are `syncDropdown`, a date is a plain `<input type="date">` (the calendar of `core/date-picker.js` attaches itself; no system picker of the phone is ever opened, also not for a time), formatting is in `core/format.js`, book facts (progress, status, ownership) are in `core/book-model.js`.
4. **Timer changes** go through `persistTimer()`; never write the timer to localStorage directly.
5. **Texts** are written in Slovak in the code and translated at render time; every new visible text needs an entry in `js/i18n/en.js`.
6. **Naming:** files `kebab-case.js` named after the feature; functions `verbNoun` in camelCase (`renderShelfSheet`, `openBookDetails`); constants `UPPER_SNAKE`; DOM ids and CSS classes `kebab-case` with the feature prefix (`shelf-sheet-done`). Names, comments and documents are in English (the comments in `public/js` modules and `public/css` were translated on 2026-12-22; the files in `server/` and the classic scripts still have Slovak ones, new comments there are English). Slovak stays only where it is the text the user sees.
7. **No keyboard unless asked for.** A dialog whose value is set with a ruler or a slider does not focus its number field (no `autofocus`, no `focus()`): on a phone the keyboard comes up only when the number is tapped.
8. **A reload keeps the place.** The only reload the app asks for is the change of language (the translation rewrites texts in place); `resumeAfterReload` in `app/navigation.js` puts the reader back on the same tab with the profile open.
9. **The profile is in the menu.** `#profile-button` is the last item of `.nav` and has no `data-view`: code that walks the tabs uses `.nav button[data-view]`.

## Server

`server.js` is the route table: every `app.get(path, handler)` line in the order Express tries them, in sections
(every request, pages without sign-in, sign-in, signed-in accounts only). The handlers and everything they need are in
`server/`, CommonJS modules. It was one 2 800-line file until 2026-12-22; a script split it by top-level statement, so
the code inside the functions is unchanged.

| File | What lives there |
| --- | --- |
| `server/config.js` | Settings read from the environment once at start: paths, Google sign-in, allowed accounts, keys, `CSP_MODE`. |
| `server/security.js` | Security headers of every answer, the content policy (CSP) of the pages, size limits of request bodies. |
| `server/static.js` | The app shell (asset version, import map, offline file list), legal pages, Android links. |
| `server/auth.js` | Sign-in with Google (web and Android), sessions kept in `data/sessions.json`, cookies, the guard of `/api`. |
| `server/drive.js` | Google Drive link of an account: the encrypted refresh token and the short-lived access token. |
| `server/storage.js` | Where a user's files live, reading a library file, the one queue all library writes go through. |
| `server/library.js` | The library that was stored on the server before the move to Google Drive, and its routes. |
| `server/timer.js` | Reading timer state kept with the account. |
| `server/book-model.js` | The book record: allowed values, clean-up of a book, tags, shelves, duplicates. |
| `server/text.js` | Pure text helpers: ISBN, comparing titles and authors, HTML entities. |
| `server/outbound.js` | Requests to other sites: public addresses only, one scrape at a time, daily limit, catalogue JSON. |
| `server/scrapers.js` | Book data read from pages: Martinus, Databáze knih, Goodreads, any page with schema.org or Open Graph. |
| `server/open-catalogs.js` | Google Books and Open Library. |
| `server/lookup.js` | Routes of `/api/lookup` and what a regular account may see of a result. |
| `server/series.js` | `/api/lookup/series`: name of the series, number of the volume and the list of volumes, from Databáze knih, then Open Library, then the title itself. |
| `server/covers.js` | Covers downloaded from the bookshop sites and served from this server. |
| `server/shared-catalog.js` | TyCitaj's own catalogue of books by ISBN (`catalog.json`). |
| `server/shares.js` | Shelves shared by link (`/s/<code>`): stored list, public page, routes of the owner. |
| `server/enrich-job.js` | Background job that fills in missing book data and ratings. |
| `server/import-export.js` | Export to JSON, CSV and Bookmory ZIP, import of backups. |

### Rules for the server

1. **A new route is one line in `server.js`** in the right section, with a named handler exported from the file of its concern. Everything after `app.use("/api", requireSession)` needs a signed-in account.
2. **No circle of requires.** A file requires only files that do not require it back (CommonJS would hand out an empty object). Helpers that two files need go down a level: `text.js`, `book-model.js`, `storage.js`, `outbound.js`.
3. **Request bodies are small (200 kB)** unless the route is in `largeBodyRoutes` in `server/security.js`; those read up to 40 MB and only after sign-in. A new route that carries a whole library is added to that list.
4. **Content policy.** The app page may run only script files from this server and the import map (allowed by its hash, computed in `server/static.js`): no script written in `index.html`, no `onclick=` attributes, no `eval`. A new outside address the app fetches from is added to `connect-src` in `server/security.js`. The UI tests run with the policy enforced; production follows `CSP_MODE` (`report` until the Android app is confirmed with it, then `enforce`).
5. **A file that is written is written through a temporary file and a rename**, and writes of the same file go one after another (`serializedWrite`, the queue in `writeDriveAccount`).
6. **A new environment variable** is read in `server/config.js` and listed in `docker-compose.yml`, `.env.example` and the README.
7. The service worker waits at most 3 seconds for the app page from the network, then opens the saved one; sign-in addresses are never answered from the cache.

## Styles

`index.html` links the stylesheets in cascade order: `tokens.css`, `base.css`, `layout.css`, `components/*`, `features/*`.
A later file wins over an earlier one at equal specificity, so generic rules go early and feature rules late.

| File | What lives there |
| --- | --- |
| `css/tokens.css` | Design tokens: every colour as a custom property of `:root`. |
| `css/base.css` | Reset, fonts, typography and shared primitives: buttons, fields, form controls, status labels. |
| `css/layout.css` | App shell: the floating bottom menu (four tabs and the round profile button at its end), top bar, views, floating add button. |
| `css/components/dialog.css` | Dialogs: base dialog, header, confirmation dialog, small form dialogs, open and close motion. |
| `css/components/toast.css` | Toast messages. |
| `css/components/dropdown.css` | Custom dropdown over native selects. |
| `css/components/date-picker.css` | Calendar dialog and the button that stands for a date field. |
| `css/components/choice-group.css` | Choice buttons (segmented options with icons). |
| `css/components/duration-input.css` | Hours and minutes input. |
| `css/components/ruler.css` | Finger-dragged ruler input. |
| `css/features/auth.css` | Sign-in screen. |
| `css/features/account.css` | Profile dialog: account, appearance, sync, backup, FAQ. |
| `css/features/book-card.css` | Book cover card and cover placeholder. |
| `css/features/shelves.css` | Shelf tab: heading, menu, chips, search, shelf dialog and book picker. |
| `css/features/shelf-3d.css` | 3D shelf: spines, woods, walls, lights, figures, look sheet, library room. |
| `css/features/shelf-lights.css` | Shaped light bulbs of the 3D shelf; written by a script, never by hand. |
| `css/features/book-3d.css` | 3D book dialog. |
| `css/features/book-list.css` | All books list, filters, selection and bulk edit. |
| `css/features/book-details.css` | Book detail dialog and ratings. |
| `css/features/book-form.css` | Add and edit book form, lookup results. |
| `css/features/loans.css` | Loan due banner. |
| `css/features/now-reading.css` | Reading tab: current book hero, today, next reads. On a phone the page is as high as the screen and never scrolls: the book card takes the height left by the banners, and container queries (`now-room`) make it more compact step by step. |
| `css/features/reading-timer.css` | Timer card, timer book picker, end page dialog. |
| `css/features/reading-sessions.css` | Reading entries, history and the did-not-finish dialog. |
| `css/features/reading-screen.css` | Full-screen reading mode and the book opening and shelving animations. |
| `css/features/stats.css` | Statistics: period, challenge, detail dialogs, reader level. |
| `css/features/stats-pictures.css` | Drawings of the statistics (see `stats-pictures.js`) and how they come alive when the tab opens. |
| `css/features/scanner.css` | ISBN scanner and passage photo. |
| `css/features/celebration.css` | Full-screen celebration. |
| `css/features/sharing.css` | Shelf sharing dialog. |
| `css/shape.css` | Shape of controls for the whole app, linked last: one radius and shadow for pills, fields, tiles, cards and dialogs; the flying pill of every switch (`.segmented`, the tabs of the shelf look sheet, the goal mode in reading mode, the statistics period). |

### Rules for styles

0. **One look, taken from the bottom menu** (2026-12-22): buttons are pills, a chosen option is filled green, a switch between a few choices has one pill that flies to the chosen one, cards and dialogs are soft and round. The shape of a control is decided in `css/shape.css`: a new button, field, tile or card is added to the right list there and gets no `border-radius` of its own. The static pages (`legal/*.html`, `public/android.html`) carry the same radii in their own styles. Depth is soft and flat: a shadow under what floats (menu, chosen pill, dialog), never a glossy inner edge, and dark mode has exactly the shadows of light mode (lit top edges were tried on 2026-12-22 and read as an older app). A new switch between a few choices is a row of equal buttons with `aria-checked` or `aria-selected`, added to the switch list in `shape.css`: the pill and its flight come from there, with no script.

1. **Colours are tokens.** Use an existing variable from `tokens.css` (`--b-` background, `--t-` text, `--l-` line, `--s-` shadow, `--g-` gradient, followed by the light-theme hex). Dark mode and the colour themes are computed from the tokens in `js/core/appearance.js`; a raw hex value does not change in dark mode. Raw colours are allowed only for pictures of objects (wood, book spines, lights) and are marked by a comment.
2. **One component, one file.** A class is styled in the file of its prefix (`.shelf-sheet-*` in `features/shelf-3d.css`). Shared pieces (`.button`, `.field`, `.form-control`, dialogs, toast) are in `base.css` and `components/`; reuse them instead of styling a new button.
3. **Media queries stay with the component:** write `@media` in the component's file, next to the rules it changes.
4. **Motion** uses `transform` and `opacity` only, and respects `prefers-reduced-motion`. No `backdrop-filter` on full-screen layers.
5. **Digits stand on the line** everywhere (`base.css`). An element that needs digits of one width sets `--digits: tabular-nums lining-nums`; `font-variant-numeric` written directly has no effect.
6. **Android top inset** is `var(--safe-top)`, never `env(safe-area-inset-top)`.

## Checks before reporting a change as done

- `npm test`: Bookmory, native sign-in, the server started as its own process (a session survives a restart, security headers and content policy, body size limits), the structure checks (every file linked once, no inline style or script, every import matches an export, `main.js` calls every setup function in order) and lint of the modules (missing and unused imports, no code that runs at load) and of the server files (nothing used without a `require`).
- `npm run test:ui`: Playwright clicks through the demo mode in the installed Chrome: views in light and dark, English, reading mode (goal ruler, night switch, reset, save with the end page), the shelf look sheet, dialogs, modules loaded in reverse order and the offline start. `e2e/import-export.spec.js` signs in through the real server (`e2e/fake-google.js` is loaded into the test server and answers its calls to Google) and checks export and import of JSON, CSV and ZIP files end to end. `e2e/signed-in.js` plays a signed-in session (server answers and Google Drive are played by the test), so the real sign-in, Drive sync and offline code runs: library from Drive, saved reading on a second device, first book of a new reader, edit and delete, new shelf, offline change sent after reconnecting, repair of wrong completion dates. It starts its own server on port 3100 with made-up settings and an empty data folder. The tests use only what a person sees; they never read the app's variables.
- Look at the change in a browser. The demo mode (button on the sign-in screen) needs no Google sign-in.
- Java and XML in `android/` compile only in GitHub Actions.

## Where this is going

Done on 2026-12-22: the split into files (behaviour unchanged: statement order checked by a script, computed styles compared
with the old version in 29 app states) and the move to ES modules (done by a script from a scope analysis of every file;
then the code that ran at load was moved into setup functions, so the start-up order is the same as before while the module load order no longer matters).

What is left, each step with its own test round:

1. CSS cascade layers (`@layer tokens, base, layout, components, features`). Not a mechanical step: today a rule in an earlier file can win by specificity over a later file, and layers would reverse that (and the 12 `!important` declarations). Do it component by component when a component is restyled, with a look at hover, focus and disabled states.
2. No script but the dictionary is over 650 lines (checked 2026-12-23). When one grows past that, split it by concern: move the functions, keep the imports explicit, compare screenshots before and after.
3. Shelf sharing has no UI test yet (it can use the real-server sign-in of `e2e/import-export.spec.js`).
4. The page readers in `server/scrapers.js` have no tests with saved pages; the Slovak comments in `server/` are not translated yet.
5. `CSP_MODE=enforce` in production once the Android app has been used with the policy in report mode.

Decided against for now:

- A bundler (Vite). Production sits behind Cloudflare (HTTP/2 or 3, Brotli), versioned files are served as immutable, and the service worker caches the shell, so about 80 small requests cost little and only on the first visit. A build step would add a deploy stage and a second way of serving the app. Measure the first load on a phone before reopening this.
- The classic scripts in `boot/`, `platform/` and `i18n/` stay classic: they must run before the app (theme before the first paint, Android sign-in redirects) and publish one object each on `window`.
