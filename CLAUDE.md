# TyCitaj

Read `docs/ARCHITECTURE.md` before changing anything: it is the map of the files and the rules for scripts, styles and naming.

- `public/index.html` is markup only; styles are in `public/css/`, scripts in `public/js/` (classic scripts, one shared global scope, unique names).
- Asset versions and the offline file list are filled in by `server.js`; never write a version number by hand.
- New visible Slovak text needs an entry in `public/js/i18n/en.js`.
- Run `npm test` after every change.
