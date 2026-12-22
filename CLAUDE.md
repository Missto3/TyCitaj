# TyCitaj

Read `docs/ARCHITECTURE.md` before changing anything: it is the map of the files and the rules for scripts, styles and naming.

- `server.js` is only the list of routes; what a route does is in `server/*.js` (CommonJS, one file per concern, no circle of requires).
- `public/index.html` is markup only; styles are in `public/css/`, scripts in `public/js/` (ES modules: import what you use, export what others use; code that runs at start-up goes into the file's `setup` function, never to the top level).
- Asset versions and the offline file list are filled in by `server.js`; never write a version number by hand.
- New visible Slovak text needs an entry in `public/js/i18n/en.js`.
- Run `npm test` after every change, and `npm run test:ui` after a change to anything in `public/`.
