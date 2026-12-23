// Series of a book looked up and filled into the form.
// ES module: what it uses is imported, what others use is exported. See docs/ARCHITECTURE.md.

import { api } from "../core/api.js";
import { sameName } from "../core/book-model.js";
import { $ } from "../core/dom.js";
import { dialog } from "../core/elements.js";
import { demoMode } from "../core/state.js";

export const cleanSeriesName = (value) => String(value || "").replace(/\s+/g, " ").trim().slice(0, 120);

export const cleanSeriesNumber = (value) => Math.max(0, Math.min(999, Number(String(value || "").replace(",", ".")) || 0));

export async function lookupSeries(book) {
  const found = await api("/api/lookup/series", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: book.title, author: book.author || "", isbn: book.isbn || "" })
  });
  return found && found.name ? { name: cleanSeriesName(found.name), number: cleanSeriesNumber(found.number), volumes: Array.isArray(found.volumes) ? found.volumes : [] } : null;
}

// What of the found series is written to a book. A name the reader wrote stays; the list then helps only if it is the same series.
export function seriesFields(book, found) {
  if (!found) return { seriesChecked: true };
  const own = cleanSeriesName(book.series);
  if (own && !sameName(own, found.name)) return { seriesChecked: true };
  return { seriesChecked: true, series: own || found.name, seriesNumber: Number(book.seriesNumber) || found.number, seriesVolumes: found.volumes };
}

let formLookup = 0;

// A new book in the form: the series is found in the background and fills only fields that are still empty.
export async function fillFormSeries(remember) {
  const title = $("#title").value.trim();
  if (demoMode || !navigator.onLine || !title) return;
  formLookup += 1;
  const lookup = formLookup;
  try {
    const found = await lookupSeries({ title, author: $("#author").value.trim(), isbn: $("#isbn").value.trim() });
    if (lookup !== formLookup || !dialog.open || $("#title").value.trim() !== title) return;
    const fields = seriesFields({ series: $("#series").value, seriesNumber: cleanSeriesNumber($("#seriesNumber").value) }, found);
    if (fields.series) {
      $("#series").value = fields.series;
      if (fields.seriesNumber) $("#seriesNumber").value = String(fields.seriesNumber);
    }
    remember({ seriesChecked: true, ...(fields.seriesVolumes ? { seriesVolumes: fields.seriesVolumes } : {}) });
  } catch (error) {
    console.warn("Sériu sa nepodarilo zistiť.", error);
  }
}

// Fields that go with a series written by hand: a new name is looked up again, an erased one is not filled back in.
export function manualSeriesFields(existing, name) {
  if (existing && sameName(cleanSeriesName(existing.series), name)) return {};
  if (!existing && !name) return {};
  return { seriesChecked: !name, seriesVolumes: [] };
}
