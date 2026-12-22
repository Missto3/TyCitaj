// DOM helpers used everywhere: element lookup and HTML escaping.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

export const $ = (selector) => document.querySelector(selector);

export function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
