# TyCitaj architecture

This is the map of the app: what lives where, and the rules for changing it. Read it before adding code, so that
nothing is built twice. It was written on 2026-12-22, when the single 12 900-line `public/index.html` was split into files; the scripts became ES modules the same day.

## How the app is built and served

- `server.js` (Express) serves `public/` and the `/api` routes. There is no build step: the browser loads the files in `public/` as they are.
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
server.js               API, sign-in, book lookup, static files
bookmory.js             Bookmory import and export
android/                Capacitor Android project (Java plugin, widget, notifications)
test/                   node --test: Bookmory, native sign-in, file structure, lint
e2e/                    Playwright: real clicks in Chrome against the demo mode
docs/                   this file, upravy.md (change log in Slovak)
```

## Scripts

All files in `js/core`, `js/features` and `js/app` are **ES modules**. Nothing is global: a file uses a name from
another file only after importing it, and others can use only what it exports. `index.html` loads one script,
`js/app/main.js`, which pulls in the rest. The four files in `boot/`, `platform/` and `i18n/` stay classic scripts;
they run first and publish what they offer on `window`.

- **Imports are plain relative paths** (`import { $ } from "../core/dom.js";`), with no version. `index.html` lists every module in a `<link rel="modulepreload">`; from that list `server.js` builds the import map that sends each import to the versioned address. So every module is fetched once, in parallel, and the offline cache holds the same addresses.
- **Load order.** The files still run code while they load (listener registration, start-up work), and that code was written for the order of the list in `index.html`. A browser runs a module only after the modules it imports, so a file that imports a later file would otherwise run after it. To keep the order, the first import of every file is the file before it in the list: `import "./dom.js"; // load order`. `npm test` checks these lines against the list and a UI test checks the real order in the browser. The line can go once a file does nothing at load time except declare things.
- **An imported variable is read-only.** A `let` that other files change has a setter next to it (`setBooks(value)` in `core/state.js`); inside its own file it is assigned directly. Changing the contents of an object or array (`books.push`, `timer.elapsed = 0`) needs no setter.
- A name that is used but not imported fails only when that line runs. `npm test` runs ESLint (`no-undef`, unused imports) to catch it before that.
- Start-up calls belong in `app/main.js`, which runs last.

| File | What lives there |
| --- | --- |
| `js/core/dom.js` | DOM helpers used everywhere: element lookup and HTML escaping. |
| `js/core/i18n.js` | Interface language and the render-time Slovak to English translation. |
| `js/core/elements.js` | References to the dialogs and forms that several features share. |
| `js/core/state.js` | Shared application state: books, account, timer, filters, scanner. |
| `js/core/icons.js` | Inline SVG icons shared by several features. |
| `js/core/format.js` | Formatting of durations, dates and counts. |
| `js/core/toast.js` | Toast messages. |
| `js/core/dialogs.js` | Confirmation dialog (askConfirm). |
| `js/core/dropdown.js` | Custom dropdown over native selects and the hours/minutes duration input. |
| `js/core/ruler.js` | Finger-dragged ruler input (reading goal, end page). |
| `js/core/appearance.js` | Light and dark mode and colour themes computed from the design tokens. |
| `js/core/book-model.js` | Pure helpers over a book record: status, progress, ownership, tags, activity times. |
| `js/core/offline-queue.js` | Offline cache, queued changes, sync status and service worker registration. |
| `js/core/drive-sync.js` | Library stored on the device and synced to the user's Google Drive. |
| `js/core/api.js` | api(): one entry point for server and local library requests. |
| `js/core/android-bridge.js` | Calls into the Android app: system bar colour, home screen widget. |
| `js/features/account.js` | Sign-in, account profile and nickname. |
| `js/features/library-repair.js` | Recovery of lost books and merging of duplicate books. |
| `js/features/sync-conflicts.js` | Dialog for conflicts between the device and the server. |
| `js/features/catalog-sync.js` | Background refresh of book data and ratings from shop catalogues. |
| `js/features/cover-color.js` | Colour picked from a book cover. |
| `js/features/loans.js` | Borrowed and lent books: labels, due banner, reminders, return. |
| `js/features/ratings.js` | Star rating: display, drag input, external rating sources. |
| `js/features/shelves.js` | Shelves and tags: selection, shelf dialog, book picker. |
| `js/features/shelf-3d.js` | 3D shelf with spines, its look (wood, wall, lights, figures, order) and the look sheet. |
| `js/features/book-3d.js` | 3D book dialog. |
| `js/features/shelf-sharing.js` | Sharing a shelf by link, followed shelves, import of a shared list. |
| `js/features/book-list.js` | All books list: filters, selection and bulk edit. |
| `js/features/stats.js` | Statistics: period, calendar, charts, records, detail dialogs. |
| `js/features/reader-level.js` | Reader level and the reader's path dialog. |
| `js/features/reading-goal.js` | Reading goal for one session: ruler, alert, sound. |
| `js/features/reading-screen.js` | Full-screen reading mode and its opening, closing and shelving animations. |
| `js/features/reading-timer.js` | Reading timer: start, save with the end page, sync across devices, notification. |
| `js/features/timer-book-picker.js` | Choosing the book for the timer. |
| `js/features/now-reading.js` | Reading tab: current book hero, today, next reads. |
| `js/features/reading-sessions.js` | Manual reading entries: add, edit, delete. |
| `js/features/dnf.js` | Did-not-finish dialog. |
| `js/features/celebration.js` | Full-screen celebration of a streak or a finished book. |
| `js/features/book-details.js` | Book detail dialog. |
| `js/features/book-form.js` | Add and edit book form, lookup by title, ISBN or link. |
| `js/features/isbn-scanner.js` | ISBN scanner: camera, barcode and OCR. |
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

### Rules for scripts

1. **A feature owns its file.** Functions, feature state and the feature's `addEventListener` calls go into `js/features/<feature>.js`. Look in the table first; add a new file only for a new feature: add its `<link rel="modulepreload">` line to `index.html` in the right group, start the file with the load order import of the file above it, and point the load order import of the file below it to the new file.
2. **Shared state** (books, account, timer, filters) is declared in `core/state.js`. State used by one feature stays in that feature's file. Other files change a variable through its setter.
3. **Reuse before writing.** Dialog confirmation is `askConfirm`, messages are `showToast`, a finger slider is `createRuler`, dropdowns are `syncDropdown`, formatting is in `core/format.js`, book facts (progress, status, ownership) are in `core/book-model.js`.
4. **Timer changes** go through `persistTimer()`; never write the timer to localStorage directly.
5. **Texts** are written in Slovak in the code and translated at render time; every new visible text needs an entry in `js/i18n/en.js`.
6. **Naming:** files `kebab-case.js` named after the feature; functions `verbNoun` in camelCase (`renderShelfSheet`, `openBookDetails`); constants `UPPER_SNAKE`; DOM ids and CSS classes `kebab-case` with the feature prefix (`shelf-sheet-done`). New names, comments and documents are in English; existing Slovak comments stay until the code around them is touched.

## Styles

`index.html` links the stylesheets in cascade order: `tokens.css`, `base.css`, `layout.css`, `components/*`, `features/*`.
A later file wins over an earlier one at equal specificity, so generic rules go early and feature rules late.

| File | What lives there |
| --- | --- |
| `css/tokens.css` | Design tokens: every colour as a custom property of `:root`. |
| `css/base.css` | Reset, fonts, typography and shared primitives: buttons, fields, form controls, status labels. |
| `css/layout.css` | App shell: sidebar and bottom navigation, top bar, views, floating add button. |
| `css/components/dialog.css` | Dialogs: base dialog, header, confirmation dialog, small form dialogs, open and close motion. |
| `css/components/toast.css` | Toast messages. |
| `css/components/dropdown.css` | Custom dropdown over native selects. |
| `css/components/choice-group.css` | Choice buttons (segmented options with icons). |
| `css/components/duration-input.css` | Hours and minutes input. |
| `css/components/ruler.css` | Finger-dragged ruler input. |
| `css/features/auth.css` | Sign-in screen. |
| `css/features/account.css` | Profile dialog: account, appearance, sync, backup, FAQ. |
| `css/features/book-card.css` | Book cover card and cover placeholder. |
| `css/features/shelves.css` | Shelf tab: heading, chips, search, shelf dialog and book picker. |
| `css/features/shelf-3d.css` | 3D shelf: spines, woods, walls, lights, figures, look sheet, library room. |
| `css/features/book-3d.css` | 3D book dialog. |
| `css/features/book-list.css` | All books list, filters, selection and bulk edit. |
| `css/features/book-details.css` | Book detail dialog and ratings. |
| `css/features/book-form.css` | Add and edit book form, lookup results. |
| `css/features/loans.css` | Loan due banner. |
| `css/features/now-reading.css` | Reading tab: current book hero, today, next reads. |
| `css/features/reading-timer.css` | Timer card, timer book picker, end page dialog. |
| `css/features/reading-sessions.css` | Reading entries, history and the did-not-finish dialog. |
| `css/features/reading-screen.css` | Full-screen reading mode and the book opening and shelving animations. |
| `css/features/stats.css` | Statistics: tiles, calendar, charts, records, reader level. |
| `css/features/scanner.css` | ISBN scanner and passage photo. |
| `css/features/celebration.css` | Full-screen celebration. |
| `css/features/sharing.css` | Shelf sharing dialog. |

### Rules for styles

1. **Colours are tokens.** Use an existing variable from `tokens.css` (`--b-` background, `--t-` text, `--l-` line, `--s-` shadow, `--g-` gradient, followed by the light-theme hex). Dark mode and the colour themes are computed from the tokens in `js/core/appearance.js`; a raw hex value does not change in dark mode. Raw colours are allowed only for pictures of objects (wood, book spines, lights) and are marked by a comment.
2. **One component, one file.** A class is styled in the file of its prefix (`.shelf-sheet-*` in `features/shelf-3d.css`). Shared pieces (`.button`, `.field`, `.form-control`, dialogs, toast) are in `base.css` and `components/`; reuse them instead of styling a new button.
3. **Media queries stay with the component:** write `@media` in the component's file, next to the rules it changes.
4. **Motion** uses `transform` and `opacity` only, and respects `prefers-reduced-motion`. No `backdrop-filter` on full-screen layers.
5. **Android top inset** is `var(--safe-top)`, never `env(safe-area-inset-top)`.

## Checks before reporting a change as done

- `npm test`: Bookmory, native sign-in, the structure checks (every file linked once, no inline style or script, every import matches an export, load order imports match `index.html`) and lint of the modules.
- `npm run test:ui`: Playwright clicks through the demo mode in the installed Chrome: views in light and dark, English, reading mode (goal ruler, night switch, reset, save with the end page), the shelf look sheet, dialogs, module load order and the offline start. It starts its own server on port 3100 with made-up settings and an empty data folder. The tests use only what a person sees; they never read the app's variables.
- Look at the change in a browser. The demo mode (button on the sign-in screen) needs no Google sign-in.
- Java and XML in `android/` compile only in GitHub Actions.

## Where this is going

Done on 2026-12-22: the split into files (behaviour unchanged: statement order checked by a script, computed styles compared
with the old version in 29 app states) and the move to ES modules (done by a script from a scope analysis of every file;
the load order is the same as before, checked in the browser).

What is left, each step with its own test round:

1. Load order imports: move the code that runs at load time into start functions called from `app/main.js`, file by file, and drop the load order line of that file. 27 files import a later file (mostly `render`, `loadBooks`, `openBookDetails`); those links are the places to untangle.
2. A bundler (Vite) for production: one hashed script and stylesheet instead of about 80 requests on the first load. The modules are ready for it.
3. CSS cascade layers (`@layer tokens, base, layout, components, features`) once the remaining order-dependent overrides are merged into their components.
4. The classic scripts in `platform/` and `i18n/` as modules; large files (`stats.js`, `book-form.js`, `reading-timer.js`) split by concern; Slovak comments translated when the code around them is touched.
