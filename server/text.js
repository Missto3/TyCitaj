// Pure text helpers: ISBN, comparing titles and authors, HTML entities, patterns of shared-list ids.
// One of the server modules; server.js lists the routes. See docs/ARCHITECTURE.md.

const shareCodePattern = /^[a-hjkmnp-z2-9]{6}$/;
const shareIdPattern = /^(?:[a-hjkmnp-z2-9]{6}|[A-Za-z0-9_-]{16,32})$/;

const HTML_ENTITIES = {
  amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  laquo: "«", raquo: "»", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", sbquo: "‚", szlig: "ß"
};
// Písmená s diakritikou ako &ccaron; alebo &aacute; sa skladajú z písmena a diakritického znamienka.
const HTML_ACCENTS = { acute: "́", caron: "̌", uml: "̈", circ: "̂", grave: "̀", ring: "̊", tilde: "̃", cedil: "̧" };

function decodeHtmlText(value) {
  return String(value || "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (entity, code) => {
      if (code[0] === "#") {
        const number = code[1].toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
        return Number.isInteger(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : entity;
      }
      if (Object.prototype.hasOwnProperty.call(HTML_ENTITIES, code.toLowerCase())) return HTML_ENTITIES[code.toLowerCase()];
      const accented = code.match(/^([a-z])(acute|caron|uml|circ|grave|ring|tilde|cedil)$/i);
      return accented ? `${accented[1]}${HTML_ACCENTS[accented[2]]}`.normalize("NFC") : entity;
    })
    .replace(/\s+/g, " ").trim();
}

// Stránka môže byť v inom kódovaní než UTF-8 (napr. windows-1250); inak by sa mäkčene a dĺžne pokazili.
function decodeHtmlBytes(bytes, charset) {
  const head = bytes.subarray(0, 4096).toString("latin1");
  const declared = String(charset || (head.match(/<meta[^>]+charset=["']?\s*([\w-]+)/i) || [])[1] || "").trim().toLowerCase();
  if (declared && !/^utf-?8$/.test(declared)) {
    try {
      return new TextDecoder(declared).decode(bytes);
    } catch { /* neznáme kódovanie, skúsi sa UTF-8 */ }
  }
  const text = bytes.toString("utf8");
  if (!declared && (text.match(/�/g) || []).length > 3) {
    try {
      return new TextDecoder("windows-1250").decode(bytes);
    } catch { /* ostane UTF-8 */ }
  }
  return text;
}

function normalizeDuplicateText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function normalizeIsbn(value) {
  return String(value || "").toUpperCase().replace(/[^0-9X]/g, "");
}

function isbn13(value) {
  const isbn = normalizeIsbn(value);
  if (/^97[89]\d{10}$/.test(isbn)) return isbn;
  if (!/^\d{9}[\dX]$/.test(isbn)) return "";
  const body = `978${isbn.slice(0, 9)}`;
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

function titlesMatch(left, right) {
  const a = normalizeDuplicateText(left);
  const b = normalizeDuplicateText(right);
  if (!a || !b) return false;
  return a === b || (Math.min(a.length, b.length) >= 6 && (a.startsWith(`${b} `) || b.startsWith(`${a} `)));
}

function authorsMatch(left, right) {
  const a = normalizeDuplicateText(left).split(" ").filter((word) => word.length > 2);
  const b = new Set(normalizeDuplicateText(right).split(" "));
  return !a.length || !b.size || a.some((word) => b.has(word));
}

module.exports = {
  authorsMatch, decodeHtmlBytes, decodeHtmlText, isbn13, normalizeDuplicateText, normalizeIsbn,
  shareCodePattern, shareIdPattern, titlesMatch
};
