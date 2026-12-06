/* ------------------------------------------------------------------
   The live flow: paste a link, watch it work, check the result, save.

   Nothing here talks to GitHub. The page fetches, parses, shows an
   editable preview and stores the menu on the device.
   ------------------------------------------------------------------ */

import { scrapeRestaurant, normaliseUrl, setMenuSections } from "./live.mjs";
import { parsePdfFile } from "./browser-parse.mjs";
import { menuStats, slugify } from "./extract.mjs";
import { saveMenu, hasMenu } from "./storage.mjs";

const MAX_DRAFT_PRICE = 100000;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

const moneyFormatters = new Map();

function formatMoney(value, currency) {
  const code = String(currency || "GBP").toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return `${Number(value).toFixed(2)} ${code}`;
  if (!moneyFormatters.has(code)) {
    try {
      moneyFormatters.set(
        code,
        new Intl.NumberFormat("en-GB", {
          style: "currency",
          currency: code,
          currencyDisplay: "narrowSymbol",
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
      );
    } catch (error) {
      moneyFormatters.set(code, null);
    }
  }
  const formatter = moneyFormatters.get(code);
  return formatter ? formatter.format(value) : `${Number(value).toFixed(2)} ${code}`;
}

function priceRange(sections, currency) {
  const prices = sections
    .flatMap((section) => section.items.map((item) => item.price))
    .filter((price) => typeof price === "number" && Number.isFinite(price));
  if (!prices.length) return "";
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? formatMoney(min, currency) : `${formatMoney(min, currency)}–${formatMoney(max, currency)}`;
}

function priceValue(text) {
  const match = String(text || "").match(/\d{1,6}(?:[.,]\d{1,2})?/);
  if (!match) return null;
  const value = Number(match[0].replace(",", "."));
  return Number.isFinite(value) && value >= 0 && value <= MAX_DRAFT_PRICE ? value : null;
}

function plural(count, one, many) {
  return count === 1 ? one : many;
}

export function createMenuFlow({ onChange, onSaved }) {
  const state = {
    url: "",
    busy: false,
    step: "",
    message: "",
    result: null,
    error: "",
    refused: "",
    draft: null,
    warnings: [],
    focus: "",
  };

  const notify = () => {
    if (typeof onChange === "function") onChange();
  };

  /* ---------- the paste box ---------- */

  function panel(mode = "link") {
    if (mode === "pdf") return pdfPanel();

    const wrap = el("section", "paste");
    wrap.id = "paste";

    const form = el("form", "paste-form");
    form.setAttribute("novalidate", "true");
    form.dataset.form = "scrape";

    const row = el("div", "paste-row");

    const label = el("label", "visually-hidden", "Restaurant website");
    label.htmlFor = "paste-url";

    const input = el("input", "paste-input");
    input.id = "paste-url";
    input.type = "text";
    input.inputMode = "url";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = "restaurant website, e.g. thespoon.co.uk/menu";
    input.value = state.url;
    input.dataset.field = "paste-url";
    input.setAttribute("aria-describedby", "paste-hint");

    const button = el("button", "btn btn-primary paste-go", state.busy ? "Reading…" : "Get the menu");
    button.type = "submit";
    button.disabled = state.busy;

    row.append(input, button);

    const hint = el(
      "p",
      "fine paste-hint",
      "The page reads the restaurant's site, and its menu page or PDF, right here in your browser. The menu is saved on this device."
    );
    hint.id = "paste-hint";

    form.append(label, row, hint);
    wrap.append(form);

    if (state.busy) wrap.append(progress());
    if (state.refused) wrap.append(refusal());
    if (state.error) wrap.append(errorLine());
    if (state.draft) wrap.append(editor());

    return wrap;
  }

  function pdfPanel() {
    const wrap = el("section", "paste paste-pdf");
    wrap.id = "paste-pdf";

    const drop = el("label", "drop");
    const input = el("input", "file-input");
    input.type = "file";
    input.accept = ".pdf,application/pdf";
    input.dataset.field = "pdf-file";
    input.setAttribute("aria-label", "Choose a menu PDF");
    drop.append(
      input,
      el("span", "drop-title", "Drop a menu PDF here"),
      el("span", "drop-note", "or tap to choose one · it is read in this tab and never uploaded")
    );
    wrap.append(drop);

    const row = el("div", "sample-row");
    row.append(el("span", null, "No PDF?"));
    const byHand = el("button", "btn btn-small", "Type a menu in by hand");
    byHand.type = "button";
    byHand.dataset.action = "start-blank";
    row.append(byHand);
    wrap.append(row);

    if (state.busy) wrap.append(progress());
    if (state.error) wrap.append(errorLine());
    if (state.refused) wrap.append(refusal());
    if (state.draft) wrap.append(editor());

    return wrap;
  }

  function progress() {
    const box = el("div", "progress");
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    const dot = el("span", "progress-dot");
    dot.setAttribute("aria-hidden", "true");
    const text = el("span", "progress-text", state.message || "Working…");
    box.append(dot, text);
    return box;
  }

  function refusal() {
    const box = el("div", "refusal");
    box.append(el("h2", null, "That did not give a menu"));
    box.append(el("p", null, state.refused));

    const actions = el("div", "refusal-actions");

    if (state.result && state.result.found && state.result.found.priced > 0) {
      const useIt = el("button", "btn", `Fix what I found (${state.result.found.priced} priced)`);
      useIt.type = "button";
      useIt.dataset.action = "use-found";
      actions.append(useIt);
    }

    const pdf = el("a", "btn", "Use a menu PDF instead");
    pdf.href = "#/add";
    actions.append(pdf);

    const again = el("button", "btn btn-quiet", "Try another link");
    again.type = "button";
    again.dataset.action = "reset-flow";
    actions.append(again);

    box.append(actions);

    if (state.result && state.result.report && state.result.report.tried.length) {
      const detail = el("details", "report");
      detail.append(el("summary", null, "What was tried"));
      const list = el("ul");
      for (const attempt of state.result.report.tried) {
        list.append(
          el(
            "li",
            null,
            `${attempt.url} — ${attempt.kind}${attempt.via ? ` via ${attempt.via}` : ""}${attempt.error ? ` (${attempt.error})` : ""}`
          )
        );
      }
      detail.append(list);
      box.append(detail);
    }

    return box;
  }

  function errorLine() {
    const box = el("div", "refusal");
    box.append(el("h2", null, "Could not read that page"));
    box.append(el("p", null, state.error));
    const again = el("button", "btn btn-quiet", "Try again");
    again.type = "button";
    again.dataset.action = "reset-flow";
    box.append(again);
    return box;
  }

  /* ---------- the editor ---------- */

  function editor() {
    const draft = state.draft;
    const wrap = el("section", "editor");
    wrap.id = "editor";

    const head = el("div", "editor-head");
    head.append(el("h2", null, "Check the menu before saving"));
    const stats = menuStats(draft);
    head.append(
      el(
        "p",
        "editor-summary",
        `${stats.sections} ${plural(stats.sections, "section", "sections")} · ${stats.items} ${plural(stats.items, "dish", "dishes")} · ${priceRange(draft.sections, draft.currency) || "no prices"}`
      )
    );
    wrap.append(head);

    if (draft.confidence) {
      const note = el("p", "confidence-note");
      note.append(el("strong", null, `Confidence: ${draft.confidence.level}. `));
      note.append(document.createTextNode(draft.confidence.note || ""));
      wrap.append(note);
    }

    wrap.append(
      el(
        "p",
        "fine",
        "Everything here is editable. Nothing is saved until you press Save to library."
      )
    );

    const fields = el("div", "editor-fields");
    fields.append(
      textField("Restaurant name", "menu-name", draft.name, "Shown in the library."),
      textField("File name", "slug", draft.slug, "Used as the menu's address."),
      textField("Currency", "currency", draft.currency, "Three-letter code, e.g. GBP."),
      textField("Source", "source", draft.source, "Where this menu came from.")
    );
    wrap.append(fields);

    draft.sections.forEach((section, sectionIndex) => {
      wrap.append(sectionEditor(section, sectionIndex));
    });

    const addSection = el("button", "btn btn-small", "Add a section");
    addSection.type = "button";
    addSection.dataset.action = "add-section";
    const actions = el("div", "edit-actions");
    actions.append(addSection);
    wrap.append(actions);

    if (state.warnings.length) {
      const list = el("ul", "warning-list");
      for (const warning of state.warnings) list.append(el("li", null, warning));
      wrap.append(list);
    }

    const save = el("div", "editor-actions");
    const saveButton = el("button", "btn btn-primary", "Save to library");
    saveButton.type = "button";
    saveButton.dataset.action = "save-menu";

    const download = el("button", "btn", "Download JSON");
    download.type = "button";
    download.dataset.action = "download-menu";

    const startOver = el("button", "btn btn-quiet", "Start over");
    startOver.type = "button";
    startOver.dataset.action = "reset-flow";

    save.append(saveButton, download, startOver);

    if (hasMenu(draft.slug)) {
      save.append(el("strong", "replace-note", `Replaces the saved “${draft.name}”.`));
    }

    wrap.append(save);
    return wrap;
  }

  function sectionEditor(section, sectionIndex) {
    const block = el("div", "edit-section");

    const head = el("div", "edit-section-head");
    const name = el("input");
    name.type = "text";
    name.value = section.name;
    name.dataset.field = "section";
    name.dataset.si = String(sectionIndex);
    name.setAttribute("aria-label", `Section ${sectionIndex + 1} name`);

    const remove = el("button", "icon-btn", "Remove section");
    remove.type = "button";
    remove.dataset.action = "remove-section";
    remove.dataset.si = String(sectionIndex);
    head.append(name, remove);
    block.append(head);

    const items = el("div", "edit-items");
    section.items.forEach((item, itemIndex) => {
      items.append(itemEditor(sectionIndex, itemIndex, item));
    });
    block.append(items);

    const add = el("button", "btn btn-small", "Add a dish");
    add.type = "button";
    add.dataset.action = "add-item";
    add.dataset.si = String(sectionIndex);
    const actions = el("div", "edit-actions");
    actions.append(add);
    block.append(actions);

    return block;
  }

  function itemEditor(sectionIndex, itemIndex, item) {
    const row = el("div", "edit-item");

    const name = el("input", "name");
    name.type = "text";
    name.value = item.name;
    name.placeholder = "Dish name";
    name.dataset.field = "item-name";
    name.dataset.si = String(sectionIndex);
    name.dataset.ii = String(itemIndex);
    name.setAttribute("aria-label", `Dish ${itemIndex + 1} name`);

    const description = el("input", "desc");
    description.type = "text";
    description.value = item.description || "";
    description.placeholder = "Description (optional)";
    description.dataset.field = "item-desc";
    description.dataset.si = String(sectionIndex);
    description.dataset.ii = String(itemIndex);
    description.setAttribute("aria-label", `Dish ${itemIndex + 1} description`);

    const price = el("input", "price");
    price.type = "text";
    price.inputMode = "decimal";
    price.value = item.raw || (typeof item.price === "number" ? String(item.price) : "");
    price.placeholder = "12.50";
    price.dataset.field = "item-price";
    price.dataset.si = String(sectionIndex);
    price.dataset.ii = String(itemIndex);
    price.setAttribute("aria-label", `Dish ${itemIndex + 1} price`);

    const remove = el("button", "icon-btn remove", "Remove");
    remove.type = "button";
    remove.dataset.action = "remove-item";
    remove.dataset.si = String(sectionIndex);
    remove.dataset.ii = String(itemIndex);
    remove.setAttribute("aria-label", `Remove ${item.name || "this dish"}`);

    row.append(name, description, price, remove);
    return row;
  }

  function textField(label, field, value, hint) {
    const wrap = el("div", "field");
    const id = `field-${field}`;
    const labelEl = el("label", null, label);
    labelEl.htmlFor = id;
    const input = el("input");
    input.id = id;
    input.type = "text";
    input.value = value;
    input.dataset.field = field;
    wrap.append(labelEl, input);
    if (hint) wrap.append(el("p", "fine", hint));
    return wrap;
  }

  /* ---------- actions ---------- */

  async function submit(rawUrl) {
    const url = normaliseUrl(rawUrl);
    state.url = rawUrl;

    if (!url) {
      state.error = "That does not look like a web address. Try something like thespoon.example/menu.";
      state.refused = "";
      state.draft = null;
      state.result = null;
      notify();
      return;
    }

    state.busy = true;
    state.error = "";
    state.refused = "";
    state.draft = null;
    state.result = null;
    state.warnings = [];
    state.message = "Opening the restaurant's site…";
    state.step = "fetch";
    notify();

    try {
      const result = await scrapeRestaurant(url, (event) => {
        state.step = event.step;
        state.message = event.message;
        notify();
      });
      state.result = result;

      if (result.ok) {
        state.draft = {
          ...result.menu,
          existing: hasMenu(result.menu.slug),
        };
        state.warnings = [];
      } else {
        state.refused = result.reason;
      }
    } catch (error) {
      state.error = error && error.message ? error.message : "Something went wrong while reading that page.";
      state.result = error && error.report ? error.report : null;
    } finally {
      state.busy = false;
      state.message = "";
      notify();
    }
  }

  async function startPdf(file) {
    state.busy = true;
    state.error = "";
    state.refused = "";
    state.result = null;
    state.draft = null;
    state.message = `Reading ${file.name}…`;
    notify();

    try {
      const parsed = await parsePdfFile(file);
      let sections = parsed.sections;
      let warnings = parsed.warnings || [];

      // A set menu states one price for the whole meal, so every dish
      // carries that price instead of having none.
      if (!sections.length && parsed.text) {
        const setMenu = setMenuSections(parsed.text);
        if (setMenu) {
          sections = setMenu;
          warnings = [
            "Read as a set menu: one price for the whole meal, so every dish carries that price. Check it before saving.",
          ];
        }
      }

      if (!sections.length) {
        throw new Error(
          "No dishes with prices were found in that PDF. It may be a scan without a text layer."
        );
      }

      const base = file.name.replace(/\.pdf$/i, "").replace(/[-_]+/g, " ").trim();
      const name = base.replace(/\b\w/g, (letter) => letter.toUpperCase()) || "Untitled menu";
      state.draft = {
        name,
        slug: slugify(name),
        currency: parsed.currency || "GBP",
        source: `pdf:${file.name}`,
        sections,
        confidence: {
          level: sections === parsed.sections ? "pdf" : "set menu",
          note: `read from ${file.name} (${sections.flatMap((s) => s.items).length} dishes)`,
        },
      };
      state.warnings = warnings;
    } catch (error) {
      state.error = error && error.message ? error.message : "That PDF could not be read.";
    } finally {
      state.busy = false;
      state.message = "";
      notify();
    }
  }

  function startBlank() {
    state.result = null;
    state.refused = "";
    state.error = "";
    state.warnings = [];
    state.draft = {
      name: "",
      slug: "menu",
      currency: "GBP",
      source: "",
      sections: [{ name: "Menu", items: [{ name: "", description: "", price: null, raw: "" }] }],
    };
    state.busy = false;
    notify();
  }

  function reset() {
    state.busy = false;
    state.message = "";
    state.result = null;
    state.refused = "";
    state.error = "";
    state.draft = null;
    state.warnings = [];
    notify();
  }

  function useFound() {
    const found = state.result && state.result.found;
    if (!found) return;
    const name = "Untitled menu";
    state.draft = {
      name,
      slug: slugify(name),
      currency: "GBP",
      source: state.url,
      sections: found.sections,
      confidence: { level: found.level, note: `${found.priced} priced dishes, from ${state.url}` },
    };
    state.refused = "";
    state.warnings = ["This was a thin result, so check every dish and price before saving."];
    notify();
  }

  function updateField(target) {
    const draft = state.draft;
    if (!draft) return false;

    const field = target.dataset.field;
    const sectionIndex = Number(target.dataset.si);
    const itemIndex = Number(target.dataset.ii);
    const section = draft.sections[sectionIndex];

    if (field === "paste-url") {
      state.url = target.value;
      return false;
    }
    if (field === "menu-name") {
      draft.name = target.value;
      draft.slug = slugify(target.value);
      const slugInput = document.getElementById("field-slug");
      if (slugInput) slugInput.value = draft.slug;
      return true;
    }
    if (field === "slug") {
      draft.slug = slugify(target.value);
      target.value = draft.slug;
      return true;
    }
    if (field === "currency") {
      draft.currency = target.value.toUpperCase().slice(0, 3);
      return true;
    }
    if (field === "source") {
      draft.source = target.value;
      return true;
    }
    if (field === "section" && section) {
      section.name = target.value;
      return true;
    }
    if (field === "item-name" && section && section.items[itemIndex]) {
      section.items[itemIndex].name = target.value;
      return true;
    }
    if (field === "item-desc" && section && section.items[itemIndex]) {
      section.items[itemIndex].description = target.value;
      return true;
    }
    if (field === "item-price" && section && section.items[itemIndex]) {
      section.items[itemIndex].raw = target.value;
      section.items[itemIndex].price = priceValue(target.value);
      return true;
    }
    return false;
  }

  function draftToMenu() {
    const draft = state.draft;
    const now = new Date();
    return {
      name: (draft.name || "Untitled menu").trim(),
      slug: draft.slug || slugify(draft.name || "menu"),
      source: (draft.source || "").trim(),
      sourcePage: draft.sourcePage || "",
      currency: (draft.currency || "GBP").toUpperCase(),
      fetchedAt: draft.fetchedAt || now.toISOString(),
      updatedAt: now.toISOString().slice(0, 10),
      confidence: draft.confidence || { level: "by hand", note: "typed in by hand", itemCount: 0, sectionCount: 0 },
      sections: draft.sections
        .map((section) => ({
          name: (section.name || "Menu").trim(),
          items: section.items
            .filter((item) => item.name && item.name.trim())
            .map((item) => ({
              name: item.name.trim(),
              description: item.description ? item.description.trim() : "",
              price: typeof item.price === "number" && Number.isFinite(item.price) ? item.price : null,
              raw: item.raw ? String(item.raw).trim() : "",
            })),
        }))
        .filter((section) => section.items.length > 0),
    };
  }

  function handle(action, target) {
    const draft = state.draft;

    if (action === "reset-flow") {
      reset();
      return true;
    }
    if (action === "use-found") {
      useFound();
      return true;
    }

    if (!draft && action !== "start-blank") return false;

    const sectionIndex = target ? Number(target.dataset.si) : -1;
    const itemIndex = target ? Number(target.dataset.ii) : -1;

    if (action === "add-section") {
      draft.sections.push({ name: "New section", items: [{ name: "", description: "", price: null, raw: "" }] });
      notify();
      state.focus = `[data-field="section"][data-si="${draft.sections.length - 1}"]`;
      return true;
    }
    if (action === "add-item") {
      const section = draft.sections[sectionIndex];
      if (section) section.items.push({ name: "", description: "", price: null, raw: "" });
      notify();
      return true;
    }
    if (action === "remove-section") {
      draft.sections.splice(sectionIndex, 1);
      notify();
      return true;
    }
    if (action === "remove-item") {
      const section = draft.sections[sectionIndex];
      if (section) section.items.splice(itemIndex, 1);
      notify();
      return true;
    }
    if (action === "save-menu") {
      const menu = draftToMenu();
      if (!menu.sections.length) {
        state.error = "Add at least one dish with a name before saving.";
        notify();
        return true;
      }
      const saved = saveMenu(menu);
      if (!saved.ok) {
        state.error = "This browser refused to store the menu (private mode blocks storage). Use Download JSON instead.";
        notify();
        return true;
      }
      if (typeof onSaved === "function") onSaved(saved.menu);
      return true;
    }
    if (action === "download-menu") {
      const menu = draftToMenu();
      const blob = new Blob([`${JSON.stringify(menu, null, 2)}\n`], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${menu.slug}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    }
    return false;
  }

  function focusField() {
    if (!state.focus) return;
    const node = document.querySelector(state.focus);
    state.focus = "";
    if (node) node.focus();
  }

  return {
    state,
    panel,
    submit,
    startPdf,
    startBlank,
    reset,
    handle,
    updateField,
    focusField,
    draftToMenu,
  };
}
