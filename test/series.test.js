const test = require("node:test");
const assert = require("node:assert/strict");
const { extractSeriesVolumes, seriesFromTitle } = require("../server/series");
const { extractDatabazeSeries } = require("../server/scrapers");
const { normalizeBook } = require("../server/book-model");

test("a title carrying its series is split into the name and the number", () => {
  assert.deepEqual(seriesFromTitle("Dokonalé stopy (Dokonalý detektív Callanach, #1)"), { name: "Dokonalý detektív Callanach", number: 1 });
  assert.equal(seriesFromTitle("Duna (2021)"), null);
  assert.equal(seriesFromTitle("Duna"), null);
});

test("the series is read from the page of a book", () => {
  const html = `<div class="lora book_detail_serie_info"><a class="odright_pet" href='/serie/empyreum-13232?lang=sk' title='Empyreum'>Empyreum</a><span class="odright_pet">1. díl</span></div>`;
  assert.deepEqual(extractDatabazeSeries(html), { series: "Empyreum", seriesNumber: 1, seriesUrl: "https://www.databazeknih.cz/serie/empyreum-13232?lang=sk" });
  assert.deepEqual(extractDatabazeSeries("<html></html>"), {});
});

test("the volumes of a series are listed in order and each only once", () => {
  const volume = (title, number) => `<div itemprop="hasPart"><meta itemprop="name" content="${title}"><span class="gray odright_pet">${number}. v sérii</span></div>`;
  assert.deepEqual(extractSeriesVolumes(volume("Železný plameň", 2) + volume("Štvrté krídlo", 1) + volume("Štvrté krídlo", 1)), [
    { number: 1, title: "Štvrté krídlo" }, { number: 2, title: "Železný plameň" }
  ]);
});

test("a stored list of volumes is cleaned", () => {
  const book = normalizeBook({ id: "a", title: "Kniha", seriesVolumes: [{ number: "2", title: " Druhý " }, null, { number: 1 }] });
  assert.deepEqual(book.seriesVolumes, [{ number: 2, title: "Druhý" }]);
});
