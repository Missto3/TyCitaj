// Interface language and the render-time Slovak to English translation.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import "./dom.js"; // load order, see docs/ARCHITECTURE.md

export const uiLanguage = localStorage.getItem("tycitaj-lang") === "en" ? "en" : "sk";

export const uiLocale = () => uiLanguage === "en" ? "en-GB" : "sk-SK";

// ---- Angličtina ----
// Aplikácia je písaná po slovensky; pri angličtine sa vykreslený text prekladá podľa slovníka
// v /i18n-en.js. Kľúče so zástupkou {} alebo {n} pokrývajú vety s vloženou hodnotou.
export const translateUi = (() => {
  const dictionary = uiLanguage === "en" && window.TYCITAJ_EN;
  if (!dictionary) return (text) => text;
  const exact = new Map();
  const patterns = [];
  for (const [key, value] of Object.entries(dictionary)) {
    if (!key.includes("{")) {
      exact.set(key, value);
      continue;
    }
    const source = key.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{n\}/g, "(\\d[\\d\\s.,]*?)").replace(/\{\}/g, "(.+?)");
    patterns.push({ regex: new RegExp(`^${source}$`), value, weight: key.replace(/\{n?\}/g, "").length });
  }
  // Konkrétnejšia veta má prednosť pred všeobecnejšou.
  patterns.sort((left, right) => right.weight - left.weight);
  const cache = new Map();
  const core = (text) => {
    if (exact.has(text)) return exact.get(text);
    if (cache.has(text)) return cache.get(text);
    let result = text;
    const hit = patterns.find(({ regex }) => regex.test(text));
    if (hit) {
      const match = hit.regex.exec(text);
      let index = 0;
      result = hit.value.replace(/\{n?\}/g, () => {
        index += 1;
        return core(match[index]);
      });
    } else if (text.includes(" · ")) {
      result = text.split(" · ").map(core).join(" · ");
    }
    if (cache.size > 6000) cache.clear();
    cache.set(text, result);
    return result;
  };
  const translate = (text) => {
    const normalized = String(text).replace(/\s+/g, " ").trim();
    if (!normalized) return text;
    const result = core(normalized);
    return result === normalized ? text : `${text.match(/^\s*/)[0]}${result}${text.match(/\s*$/)[0]}`;
  };
  const attributes = ["placeholder", "title", "aria-label", "alt"];
  const translateTextNode = (node) => {
    const parent = node.parentElement;
    if (!parent || parent.closest("script, style, textarea")) return;
    // Hodnota možnosti ostáva slovenská, prekladá sa len jej popis.
    if (parent.tagName === "OPTION" && !parent.hasAttribute("value")) parent.setAttribute("value", node.data);
    const next = translate(node.data);
    if (next !== node.data) node.data = next;
  };
  const translateAttributes = (element) => {
    for (const name of attributes) {
      const value = element.getAttribute(name);
      if (!value) continue;
      const next = translate(value);
      if (next !== value) element.setAttribute(name, next);
    }
  };
  const translateTree = (root) => {
    if (root.nodeType === Node.TEXT_NODE) return translateTextNode(root);
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    translateAttributes(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === Node.TEXT_NODE) translateTextNode(node);
      else translateAttributes(node);
    }
  };
  translateTree(document.body);
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "characterData") translateTextNode(record.target);
      else if (record.type === "attributes") translateAttributes(record.target);
      else record.addedNodes.forEach(translateTree);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: attributes });
  return translate;
})();
