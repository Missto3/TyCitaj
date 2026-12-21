// DOM helpers used everywhere: element lookup and HTML escaping.
// Classic script: top-level names are shared by all files in js/. See docs/ARCHITECTURE.md.

const $ = (selector) => document.querySelector(selector);

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
