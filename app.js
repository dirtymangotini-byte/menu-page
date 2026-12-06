"use strict";

/* ------------------------------------------------------------------
   Mango's menu — restaurant menus.

   The library and every menu are read from menus/*.json. Adding a
   menu means committing a file; this page parses a PDF in the tab and
   gives you that file.
   ------------------------------------------------------------------ */

const THEME_KEY = "mango-menu-theme";
const REPO_URL = "https://github.com/dirtymangotini-byte/menu-page";
const WORKFLOW_URL = `${REPO_URL}/actions/workflows/add-menu.yml`;
const SAMPLE_PDF = "samples/the-olive-branch.pdf";

const state = {
  menus: [],
  slugs: [],
  missing: [],
  loading: true,
  error: "",
  view: "library",
  slug: "",
  query: "",
  addTab: "pdf",
  draft: null,
  slugTouched: false,
  parsing: false,
  status: { text: "", tone: "" },
  warnings: [],
  focus: "",
};

const ui = {};

document.addEventListener("DOMContentLoaded", init);

function init() {
  cacheUi();
  initTheme();
  initSearch();
  initSkipLink();
  ui.results.addEventListener("click", onResultsClick);
  ui.results.addEventListener("input", onEditorInput);
  window.addEventListener("hashchange", route);
  route();
  load();
}

function cacheUi() {
  ui.view = document.getElementById("view");
  ui.viewHead = document.getElementById("view-head");
  ui.results = document.getElementById("results");
  ui.toolbar = document.getElementById("toolbar");
  ui.filter = document.getElementById("filter");
  ui.searchBox = document.getElementById("search-box");
  ui.count = document.getElementById("count");
  ui.themeToggle = document.getElementById("theme-toggle");
  ui.viewHead.className = "view-head";
}

/* ---------- data ---------- */

async function fetchJson(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return response.json();
}

async function load() {
  state.loading = true;
  state.error = "";
  state.missing = [];
  render();

  try {
    const index = await fetchJson("menus/index.json");
    const slugs = Array.isArray(index)
      ? index
      : Array.isArray(index && index.menus)
        ? index.menus
        : [];

    if (!slugs.length) throw new Error("menus/index.json does not list any menus");

    const loaded = await Promise.all(
      slugs.map(async (slug) => {
        try {
          return normalizeMenu(await fetchJson(`menus/${encodeURIComponent(slug)}.json`), slug);
        } catch (error) {
          state.missing.push(slug);
          return null;
        }
      })
    );

    state.slugs = slugs;
    state.menus = loaded.filter(Boolean);
  } catch (error) {
    state.error = error.message;
  } finally {
    state.loading = false;
  }

  render();
}

function normalizeMenu(raw, slug) {
  const data = raw && typeof raw === "object" ? raw : {};
  const sections = Array.isArray(data.sections) ? data.sections : [];

  return {
    name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : titleFromSlug(slug),
    slug: typeof data.slug === "string" && data.slug.trim() ? data.slug.trim() : slug,
    source: typeof data.source === "string" ? data.source.trim() : "",
    currency: typeof data.currency === "string" && data.currency.trim() ? data.currency.trim().toUpperCase() : "GBP",
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt.trim() : "",
    sample: data.sample === true,
    sections: sections
      .map((section) => ({
        name:
          section && typeof section.name === "string" && section.name.trim()
            ? section.name.trim()
            : "Menu",
        items: (section && Array.isArray(section.items) ? section.items : [])
          .filter((item) => item && typeof item.name === "string" && item.name.trim())
          .map((item) => ({
            name: item.name.trim(),
            description: typeof item.description === "string" ? item.description.trim() : "",
            price:
              typeof item.price === "number" && Number.isFinite(item.price) ? item.price : null,
            raw: typeof item.raw === "string" ? item.raw.trim() : "",
          })),
      }))
      .filter((section) => section.items.length > 0),
  };
}

/* ---------- routing ---------- */

function route() {
  const raw = location.hash.replace(/^#\/?/, "");

  if (raw === "add") {
    state.view = "add";
    state.slug = "";
  } else if (raw.startsWith("m/")) {
    state.view = "menu";
    state.slug = decodeURIComponent(raw.slice(2).replace(/\/+$/, ""));
  } else {
    state.view = "library";
    state.slug = "";
  }

  ui.toolbar.hidden = state.view === "add";
  syncSearch();
  render();
}

function render() {
  if (state.view === "menu") renderMenuView();
  else if (state.view === "add") renderAddView();
  else renderLibraryView();
}

/* ---------- library ---------- */

function renderLibraryView() {
  document.title = "Mango's menu — restaurant menus";
  ui.viewHead.replaceChildren(
    el("h1", null, "Restaurant menus"),
    el(
      "p",
      "lede",
      "A small library of menus Mango has collected. Search across every dish, or open one menu to read it properly."
    )
  );

  if (state.loading) {
    ui.count.textContent = "";
    ui.results.replaceChildren(el("p", "loading", "Loading the menus\u2026"));
    return;
  }

  if (state.error) {
    ui.count.textContent = "";
    ui.results.replaceChildren(loadError());
    return;
  }

  renderLibraryResults();
}

function renderLibraryResults() {
  const terms = queryTerms();
  const totalDishes = state.menus.reduce((sum, menu) => sum + menuStats(menu).items, 0);

  if (!terms.length) {
    ui.count.textContent = `${state.menus.length} ${plural(state.menus.length, "menu", "menus")} \u00b7 ${totalDishes} dishes`;
  }

  ui.results.replaceChildren();

  if (!state.menus.length) {
    ui.results.append(emptyLibrary());
    return;
  }

  if (!terms.length) {
    const list = el("ul", "menu-list");
    for (const menu of state.menus) list.append(menuCard(menu));
    ui.results.append(list);
    if (state.missing.length) {
      ui.results.append(
        el(
          "p",
          "fine",
          `${state.missing.length} menu ${plural(state.missing.length, "file", "files")} could not be read: ${state.missing.join(", ")}.`
        )
      );
    }
    return;
  }

  const menuHits = state.menus.filter((menu) => matches(menu.name, terms));
  const dishHits = [];

  for (const menu of state.menus) {
    for (const section of menu.sections) {
      for (const item of section.items) {
        if (matches([item.name, item.description, section.name, menu.name].join(" "), terms)) {
          dishHits.push({ menu, section, item });
        }
      }
    }
  }

  ui.count.textContent = `${dishHits.length} ${plural(dishHits.length, "dish", "dishes")}${
    menuHits.length ? ` \u00b7 ${menuHits.length} ${plural(menuHits.length, "menu", "menus")}` : ""
  }`;

  if (!menuHits.length && !dishHits.length) {
    ui.results.append(noMatch("Nothing on these menus matches", "Try a shorter word such as \u201cchicken\u201d or \u201cpizza\u201d."));
    return;
  }

  if (menuHits.length) {
    const group = el("section", "hit-group");
    group.append(heading(`${menuHits.length} ${plural(menuHits.length, "menu", "menus")}`, "Matches in the menu names"));
    const list = el("ul", "menu-list");
    for (const menu of menuHits) list.append(menuCard(menu));
    group.append(list);
    ui.results.append(group);
  }

  const byMenu = new Map();
  for (const hit of dishHits) {
    if (!byMenu.has(hit.menu)) byMenu.set(hit.menu, []);
    byMenu.get(hit.menu).push(hit);
  }

  for (const [menu, hits] of byMenu) {
    const group = el("section", "hit-group");
    group.append(hitHead(menu, hits.length));
    const list = el("ul", "dishes");
    for (const hit of hits) {
      list.append(dishRow(hit.item, menu, { link: true, meta: hit.section.name }));
    }
    group.append(list);
    ui.results.append(group);
  }
}

function menuCard(menu) {
  const stats = menuStats(menu);
  const item = el("li");
  const link = el("a", "menu-card");
  link.href = `#/m/${encodeURIComponent(menu.slug)}`;

  const main = el("div", "menu-card-main");
  const title = el("h2");
  title.append(document.createTextNode(menu.name));
  if (menu.sample) title.append(chip("Sample", "chip-sample"));

  const meta = el("p", "menu-card-meta");
  meta.textContent = [
    `${stats.items} ${plural(stats.items, "dish", "dishes")}`,
    `${stats.sections} ${plural(stats.sections, "section", "sections")}`,
    priceRange(stats, menu),
  ]
    .filter(Boolean)
    .join(" \u00b7 ");

  const sections = el("p", "menu-card-sections");
  sections.textContent = menu.sections.map((section) => section.name).join(" \u00b7 ");

  main.append(title, meta, sections);
  link.append(main, el("span", "menu-card-arrow", "\u2192"));
  item.append(link);
  return item;
}

function hitHead(menu, count) {
  const head = el("div", "hit-head");
  const title = el("h2");
  const link = el("a");
  link.href = `#/m/${encodeURIComponent(menu.slug)}`;
  link.textContent = menu.name;
  title.append(link);
  head.append(title);
  if (menu.sample) head.append(chip("Sample", "chip-sample"));
  head.append(el("span", "section-rule"));
  head.append(el("span", "section-count", String(count)));
  return head;
}

/* ---------- one menu ---------- */

function renderMenuView() {
  const back = el("a", "back-link", "\u2190 All menus");
  back.href = "#/";

  if (state.loading) {
    ui.viewHead.replaceChildren(back, el("h1", null, "Loading\u2026"));
    ui.count.textContent = "";
    ui.results.replaceChildren();
    return;
  }

  const menu = state.menus.find((entry) => entry.slug === state.slug);

  if (!menu) {
    document.title = "Menu not found \u2014 Mango's menu";
    ui.viewHead.replaceChildren(
      back,
      el("h1", null, "Menu not found"),
      el("p", "lede", "There is no menu at this address. It may have been renamed or removed from menus/index.json.")
    );
    ui.count.textContent = "";
    ui.results.replaceChildren();
    return;
  }

  document.title = `${menu.name} \u2014 Mango's menu`;

  const stats = menuStats(menu);
  const meta = el("p", "menu-meta");
  if (menu.sample) meta.append(chip("Sample", "chip-sample"));
  meta.append(el("span", null, `${stats.items} ${plural(stats.items, "dish", "dishes")}`));
  meta.append(el("span", "dot", "\u00b7"));
  meta.append(el("span", null, `${stats.sections} ${plural(stats.sections, "section", "sections")}`));
  meta.append(el("span", "dot", "\u00b7"));
  meta.append(el("span", null, menu.currency));
  if (menu.updatedAt) {
    meta.append(el("span", "dot", "\u00b7"));
    meta.append(el("span", null, `Updated ${formatDate(menu.updatedAt)}`));
  }
  const source = sourceLink(menu);
  if (source) {
    meta.append(el("span", "dot", "\u00b7"));
    meta.append(source);
  }

  ui.viewHead.replaceChildren(back, el("h1", null, menu.name), meta);
  renderMenuResults(menu, stats);
}

function renderMenuResults(menu, stats) {
  const terms = queryTerms();
  const list = document.createDocumentFragment();
  let shown = 0;

  for (const section of menu.sections) {
    const items = terms.length
      ? section.items.filter((item) =>
          matches([item.name, item.description, section.name].join(" "), terms)
        )
      : section.items;
    if (!items.length) continue;
    shown += items.length;

    const block = el("section", "menu-section");
    const head = el("div", "section-head");
    head.append(el("h2", null, section.name));
    head.append(el("span", "section-rule"));
    head.append(el("span", "section-count", String(items.length)));
    const dishList = el("ul", "dishes");
    for (const item of items) dishList.append(dishRow(item, menu));
    block.append(head, dishList);
    list.append(block);
  }

  ui.count.textContent = terms.length
    ? `${shown} of ${stats.items} ${plural(stats.items, "dish", "dishes")}`
    : `${stats.items} ${plural(stats.items, "dish", "dishes")} \u00b7 ${stats.sections} ${plural(stats.sections, "section", "sections")}`;

  ui.results.replaceChildren();

  if (!shown) {
    const empty = noMatch(`No dishes here match \u201c${state.query.trim()}\u201d`, "The dish may be on another menu in the library.");
    const button = el("button", "btn", "Search every menu");
    button.type = "button";
    button.dataset.action = "search-all";
    empty.append(button);
    ui.results.append(empty);
    return;
  }

  ui.results.append(list);
}

function dishRow(item, menu, options = {}) {
  const row = el("li", "dish");
  if (options.link) row.classList.add("dish-hit");

  const body = el(options.link ? "a" : "div", options.link ? "dish-link" : "dish-body");
  if (options.link) body.href = `#/m/${encodeURIComponent(menu.slug)}`;

  const line = el("div", "dish-line");
  line.append(el("span", "dish-name", item.name));
  const leader = el("span", "leader");
  leader.setAttribute("aria-hidden", "true");
  line.append(leader);
  line.append(el("span", "dish-price", priceLabel(item, menu)));
  body.append(line);

  if (item.description) body.append(el("p", "dish-desc", item.description));
  if (options.meta) body.append(el("p", "dish-meta", options.meta));

  row.append(body);
  return row;
}

/* ---------- add a menu ---------- */

function renderAddView() {
  document.title = "Add a menu \u2014 Mango's menu";
  ui.viewHead.replaceChildren(
    el("a", "back-link", "\u2190 All menus"),
    el("h1", null, "Add a menu"),
    el(
      "p",
      "lede",
      "Parse a menu PDF right here in the tab, or hand a restaurant link to the GitHub Action. Either way the result is one JSON file in menus/."
    )
  );
  ui.viewHead.querySelector(".back-link").href = "#/";

  const fragment = document.createDocumentFragment();
  fragment.append(tabs());
  fragment.append(state.addTab === "link" ? websitePanel() : pdfPanel());
  ui.results.replaceChildren(fragment);
  applyFocus();
}

function tabs() {
  const bar = el("div", "tabs");
  bar.setAttribute("role", "tablist");
  bar.setAttribute("aria-label", "How to add a menu");

  const options = [
    ["pdf", "From a PDF", "Add a menu from a PDF"],
    ["link", "From a website link", "Add a menu from a website link"],
  ];

  for (const [key, label, panelLabel] of options) {
    const tab = el("button", "tab", label);
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.id = `tab-${key}`;
    tab.setAttribute("aria-controls", `panel-${key}`);
    tab.setAttribute("aria-label", panelLabel);
    tab.setAttribute("aria-selected", String(state.addTab === key));
    tab.tabIndex = state.addTab === key ? 0 : -1;
    tab.addEventListener("click", () => {
      state.addTab = key;
      state.status = { text: "", tone: "" };
      renderAddView();
    });
    bar.append(tab);
  }
  return bar;
}

function pdfPanel() {
  const panel = el("div", "add-panel");
  panel.id = "panel-pdf";
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", "tab-pdf");

  if (state.draft) {
    panel.append(editor(state.draft));
    return panel;
  }

  const drop = el("label", "drop");
  const input = el("input", "file-input");
  input.type = "file";
  input.accept = ".pdf,application/pdf";
  input.setAttribute("aria-label", "Choose a menu PDF");

  drop.append(
    input,
    el("span", "drop-title", "Drop a menu PDF here"),
    el("span", "drop-note", "or click to choose a file \u00b7 it is read in this tab and never uploaded")
  );

  drop.addEventListener("dragenter", (event) => {
    event.preventDefault();
    drop.classList.add("is-over");
  });
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("is-over");
  });
  drop.addEventListener("dragleave", (event) => {
    event.preventDefault();
    drop.classList.remove("is-over");
  });
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("is-over");
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) handlePdf(file);
  });
  input.addEventListener("change", () => {
    const file = input.files && input.files[0];
    input.value = "";
    if (file) handlePdf(file);
  });

  panel.append(drop);

  if (state.parsing) {
    panel.append(el("p", "status", "Reading the PDF\u2026"));
  } else if (state.status.text) {
    panel.append(statusLine());
  }

  const sampleRow = el("div", "sample-row");
  sampleRow.append(el("span", null, "No PDF to hand?"));
  const sample = el("button", "btn btn-small", "Parse the sample menu");
  sample.type = "button";
  sample.dataset.action = "parse-sample";
  sampleRow.append(sample);
  const sampleLink = el("a", null, "or open the sample PDF");
  sampleLink.href = SAMPLE_PDF;
  sampleLink.target = "_blank";
  sampleLink.rel = "noopener";
  sampleRow.append(sampleLink);
  panel.append(sampleRow);

  return panel;
}

function websitePanel() {
  const panel = el("div", "add-panel");
  panel.id = "panel-link";
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", "tab-link");

  panel.append(
    el(
      "p",
      "lede",
      "A browser cannot read another website, so a restaurant link needs a server. This repository uses a GitHub Action for that: it fetches the page, reads structured menu data or the page text, writes the menu file and commits it."
    )
  );

  const steps = el("ol", "website-steps");
  const step1 = el("li");
  step1.append(el("strong", null, "Open the workflow"));
  step1.append(document.createTextNode(" and press Run workflow."));
  const step2 = el("li");
  step2.append(document.createTextNode("Give it the "));
  step2.append(el("strong", null, "restaurant page URL"));
  step2.append(document.createTextNode(" (or a PDF path already in the repo) and the "));
  step2.append(el("strong", null, "restaurant name"));
  step2.append(document.createTextNode("."));
  const step3 = el("li");
  step3.append(document.createTextNode("It writes "));
  step3.append(el("code", null, "menus/<slug>.json"));
  step3.append(document.createTextNode(", adds the slug to "));
  step3.append(el("code", null, "menus/index.json"));
  step3.append(document.createTextNode(" and commits both. Pages rebuilds in about a minute."));
  steps.append(step1, step2, step3);
  panel.append(steps);

  const open = el("a", "btn btn-primary", "Open the workflow");
  open.href = WORKFLOW_URL;
  open.target = "_blank";
  open.rel = "noopener";
  const spacer = el("div", "editor-actions");
  spacer.append(open);
  panel.append(spacer);

  panel.append(el("p", "fine", "If the run cannot push, allow write access under Settings \u2192 Actions \u2192 General \u2192 Workflow permissions."));

  const command = el("div", "command");
  command.append(el("h2", "editor-head", "Or run the same script"));
  const pre = el("pre");
  const code = el("code");
  code.textContent = [
    'node scripts/add-menu.mjs --url "https://example.com/menu" --name "Restaurant name"',
    'node scripts/add-menu.mjs --pdf samples/the-olive-branch.pdf --name "The Olive Branch"',
  ].join("\n");
  pre.append(code);
  command.append(pre);

  const copy = el("button", "btn btn-small", "Copy the commands");
  copy.type = "button";
  copy.dataset.action = "copy-commands";
  command.append(copy);
  command.append(
    el("p", "fine", "Needs Node 18 or newer. The script reads PDFs with the same pdf.js copy the page uses, so both routes agree.")
  );
  panel.append(command);

  return panel;
}

/* ---------- the PDF flow ---------- */

async function handlePdf(file) {
  if (!/\.pdf$/i.test(file.name) && file.type && !file.type.includes("pdf")) {
    state.status = { text: "That file is not a PDF.", tone: "error" };
    renderAddView();
    return;
  }

  state.parsing = true;
  state.status = { text: "", tone: "" };
  state.warnings = [];
  renderAddView();

  try {
    const { parsePdfFile } = await import("./lib/browser-parse.mjs");
    const parsed = await parsePdfFile(file);

    if (!parsed.sections.length) {
      throw new Error(
        "no dishes with prices were found. The PDF may be a scan without a text layer, or laid out in columns this reader cannot untangle."
      );
    }

    state.draft = draftFromParse(parsed, file);
    state.warnings = parsed.warnings || [];
    const stats = menuStats(state.draft);
    state.status = {
      text: `Read ${stats.items} ${plural(stats.items, "dish", "dishes")} in ${stats.sections} ${plural(stats.sections, "section", "sections")} from ${file.name}. Check the names, prices and sections below.`,
      tone: "ok",
    };
  } catch (error) {
    const message = error && error.message ? error.message : "unknown error";
    state.status = {
      text: /not in this repository|workflow/i.test(message)
        ? message
        : `Could not read that PDF: ${message}`,
      tone: "error",
    };
  } finally {
    state.parsing = false;
    renderAddView();
  }
}

function draftFromParse(parsed, file) {
  const base = file.name.replace(/\.pdf$/i, "").replace(/[-_]+/g, " ").trim();
  const name = titleFromSlug(base);
  return {
    name,
    slug: slugify(name),
    currency: parsed.currency || "GBP",
    source: `pdfs/${file.name}`,
    sections: parsed.sections.map((section) => ({
      name: section.name,
      items: section.items.map((item) => ({
        name: item.name,
        description: item.description || "",
        price: item.price,
        raw: item.raw || "",
      })),
    })),
    fileName: file.name,
  };
}

/* ---------- the editor ---------- */

function editor(draft) {
  const wrap = el("section", "editor");
  wrap.id = "editor";

  const head = el("div", "editor-head");
  head.append(el("h2", null, "Check the parsed menu"));
  head.append(el("p", "editor-summary", summaryLine(draft)));
  wrap.append(head);

  wrap.append(el("p", "fine", "Fix anything the reader got wrong. Nothing is saved until you commit the JSON below."));

  const fields = el("div", "editor-fields");
  fields.append(
    textField("Restaurant name", "menu-name", draft.name, "Shown in the library."),
    textField("File name", "slug", draft.slug, "Saved as menus/<slug>.json."),
    textField("Currency", "currency", draft.currency, "Three-letter code, e.g. GBP, EUR, USD."),
    textField("Source", "source", draft.source, "A website URL or a PDF path in this repo.")
  );
  wrap.append(fields);

  const codes = el("datalist");
  codes.id = "currency-codes";
  for (const code of ["GBP", "EUR", "USD", "JPY", "CHF", "AUD", "CAD", "NZD", "SEK"]) {
    const option = el("option");
    option.value = code;
    codes.append(option);
  }
  wrap.append(codes);

  draft.sections.forEach((section, sectionIndex) => {
    wrap.append(sectionEditor(draft, section, sectionIndex));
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

  wrap.append(editorActions(draft));

  if (state.status.text) wrap.append(statusLine());
  return wrap;
}

function sectionEditor(draft, section, sectionIndex) {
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

function editorActions(draft) {
  const wrap = el("div", "editor-actions");

  const download = el("button", "btn btn-primary", `Download menus/${draft.slug}.json`);
  download.type = "button";
  download.dataset.action = "download";

  const copyJson = el("button", "btn", "Copy JSON");
  copyJson.type = "button";
  copyJson.dataset.action = "copy-json";

  const copyIndex = el("button", "btn", "Copy menus/index.json");
  copyIndex.type = "button";
  copyIndex.dataset.action = "copy-index";

  const startOver = el("button", "btn btn-quiet", "Start over");
  startOver.type = "button";
  startOver.dataset.action = "start-over";

  wrap.append(download, copyJson, copyIndex, startOver);

  const note = el("p", "editor-note");
  note.append(document.createTextNode("Commit the file as "));
  note.append(el("code", null, `menus/${draft.slug}.json`));
  note.append(document.createTextNode(", add "));
  note.append(el("code", null, `"${draft.slug}"`));
  note.append(document.createTextNode(" to "));
  note.append(el("code", null, "menus/index.json"));
  note.append(document.createTextNode(" and push. If you want the source link to work, put the PDF at "));
  note.append(el("code", null, draft.source.startsWith("pdfs/") ? draft.source : "pdfs/"));
  note.append(document.createTextNode(" too."));

  if (state.slugs.includes(draft.slug)) {
    note.append(document.createTextNode(" "));
    const warn = el("strong", null, `A menu with the slug "${draft.slug}" is already in the library; committing will replace it.`);
    note.append(warn);
  }

  const holder = el("div");
  holder.append(wrap, note);
  return holder;
}

function textField(label, field, value, hint, options = {}) {
  const wrap = el("div", "field");
  const id = `field-${field}`;
  const labelEl = el("label", null, label);
  labelEl.htmlFor = id;
  const input = el("input");
  input.id = id;
  input.type = "text";
  input.value = value;
  input.dataset.field = field;
  if (options.list) input.setAttribute("list", options.list);
  wrap.append(labelEl, input);
  if (field === "currency") input.setAttribute("list", "currency-codes");
  if (hint) wrap.append(el("p", "fine", hint));
  return wrap;
}

function onEditorInput(event) {
  const target = event.target;
  const draft = state.draft;
  if (!draft || !target || !target.dataset || !target.dataset.field) return;

  const field = target.dataset.field;
  const sectionIndex = Number(target.dataset.si);
  const itemIndex = Number(target.dataset.ii);

  if (field === "menu-name") {
    draft.name = target.value;
    if (!state.slugTouched) {
      draft.slug = slugify(target.value);
      const slugInput = ui.results.querySelector('[data-field="slug"]');
      if (slugInput) slugInput.value = draft.slug;
    }
  } else if (field === "slug") {
    draft.slug = slugify(target.value);
    target.value = draft.slug;
    state.slugTouched = true;
  } else if (field === "currency") {
    draft.currency = target.value.toUpperCase();
  } else if (field === "source") {
    draft.source = target.value;
  } else if (field === "section") {
    const section = draft.sections[sectionIndex];
    if (section) section.name = target.value;
  } else if (field === "item-name") {
    const item = draft.sections[sectionIndex] && draft.sections[sectionIndex].items[itemIndex];
    if (item) item.name = target.value;
  } else if (field === "item-desc") {
    const item = draft.sections[sectionIndex] && draft.sections[sectionIndex].items[itemIndex];
    if (item) item.description = target.value;
  } else if (field === "item-price") {
    const item = draft.sections[sectionIndex] && draft.sections[sectionIndex].items[itemIndex];
    if (item) {
      item.raw = target.value;
      item.price = priceValue(target.value);
    }
  }

  const summary = ui.results.querySelector(".editor-summary");
  if (summary) summary.textContent = summaryLine(draft);
  const download = ui.results.querySelector('[data-action="download"]');
  if (download) download.textContent = `Download menus/${draft.slug}.json`;
}

/* ---------- editing actions ---------- */

async function onResultsClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;

  if (action === "retry") {
    load();
    return;
  }

  if (action === "clear-query") {
    clearQuery();
    return;
  }

  if (action === "search-all") {
    location.hash = "#/";
    return;
  }

  if (action === "parse-sample") {
    await parseSample();
    return;
  }

  if (action === "copy-commands") {
    const commands = [
      'node scripts/add-menu.mjs --url "https://example.com/menu" --name "Restaurant name"',
      'node scripts/add-menu.mjs --pdf samples/the-olive-branch.pdf --name "The Olive Branch"',
    ].join("\n");
    const copied = await copyText(commands);
    state.status = {
      text: copied ? "Commands copied." : "The browser blocked copying. Select the commands and copy them by hand.",
      tone: copied ? "ok" : "error",
    };
    renderAddView();
    return;
  }

  if (!state.draft) {
    if (action === "add-menu") location.hash = "#/add";
    return;
  }

  const draft = state.draft;
  const sectionIndex = Number(target.dataset.si);
  const itemIndex = Number(target.dataset.ii);

  if (action === "add-section") {
    draft.sections.push({ name: "New section", items: [{ name: "", description: "", price: null, raw: "" }] });
    state.focus = `[data-field="section"][data-si="${draft.sections.length - 1}"]`;
    renderAddView();
    return;
  }

  if (action === "add-item") {
    const section = draft.sections[sectionIndex];
    if (!section) return;
    section.items.push({ name: "", description: "", price: null, raw: "" });
    state.focus = `[data-field="item-name"][data-si="${sectionIndex}"][data-ii="${section.items.length - 1}"]`;
    renderAddView();
    return;
  }

  if (action === "remove-section") {
    draft.sections.splice(sectionIndex, 1);
    renderAddView();
    return;
  }

  if (action === "remove-item") {
    const section = draft.sections[sectionIndex];
    if (section) section.items.splice(itemIndex, 1);
    renderAddView();
    return;
  }

  if (action === "start-over") {
    state.draft = null;
    state.warnings = [];
    state.status = { text: "", tone: "" };
    state.slugTouched = false;
    renderAddView();
    return;
  }

  if (action === "download") {
    const menu = draftToMenu(draft);
    downloadText(`${JSON.stringify(menu, null, 2)}\n`, `${menu.slug}.json`);
    state.status = {
      text: `Downloaded ${menu.slug}.json. Put it in menus/, add "${menu.slug}" to menus/index.json, and commit.`,
      tone: "ok",
    };
    renderAddView();
    return;
  }

  if (action === "copy-json") {
    const menu = draftToMenu(draft);
    const copied = await copyText(`${JSON.stringify(menu, null, 2)}\n`);
    state.status = {
      text: copied ? "Menu JSON copied." : "The browser blocked copying. Download the file instead.",
      tone: copied ? "ok" : "error",
    };
    renderAddView();
    return;
  }

  if (action === "copy-index") {
    const slug = draft.slug;
    const slugs = state.slugs.includes(slug) ? state.slugs : [...state.slugs, slug];
    const text = `${JSON.stringify({ menus: slugs }, null, 2)}\n`;
    const copied = await copyText(text);
    state.status = {
      text: copied ? "menus/index.json copied, with this menu included." : "The browser blocked copying.",
      tone: copied ? "ok" : "error",
    };
    renderAddView();
  }
}

async function parseSample() {
  state.parsing = true;
  state.status = { text: "", tone: "" };
  state.draft = null;
  renderAddView();

  try {
    const response = await fetch(SAMPLE_PDF);
    if (!response.ok) throw new Error(`the sample PDF returned ${response.status}`);
    const blob = await response.blob();
    const file = new File([blob], "the-olive-branch.pdf", { type: "application/pdf" });
    state.parsing = false;
    await handlePdf(file);
    return;
  } catch (error) {
    state.status = { text: `Could not load the sample: ${error.message}`, tone: "error" };
  } finally {
    state.parsing = false;
    renderAddView();
  }
}

function draftToMenu(draft) {
  return {
    name: draft.name.trim() || "Untitled menu",
    slug: draft.slug,
    source: draft.source.trim(),
    currency: (draft.currency || "GBP").toUpperCase(),
    updatedAt: new Date().toISOString().slice(0, 10),
    sections: draft.sections
      .map((section) => ({
        name: section.name.trim() || "Menu",
        items: section.items
          .filter((item) => item.name && item.name.trim())
          .map((item) => ({
            name: item.name.trim(),
            description: item.description ? item.description.trim() : "",
            price: typeof item.price === "number" && Number.isFinite(item.price) ? item.price : null,
            raw: item.raw ? item.raw.trim() : "",
          })),
      }))
      .filter((section) => section.items.length > 0),
  };
}

function summaryLine(draft) {
  const stats = menuStats(draft);
  const range = priceRange(stats, draft);
  return [
    `${stats.sections} ${plural(stats.sections, "section", "sections")}`,
    `${stats.items} ${plural(stats.items, "dish", "dishes")}`,
    range,
  ]
    .filter(Boolean)
    .join(" \u00b7 ");
}

/* ---------- search ---------- */

function initSearch() {
  ui.filter.addEventListener("input", () => {
    state.query = ui.filter.value;
    ui.searchBox.classList.toggle("has-value", state.query.length > 0);
    if (state.view === "library") renderLibraryResults();
    else if (state.view === "menu" && !state.loading) {
      const menu = state.menus.find((entry) => entry.slug === state.slug);
      if (menu) renderMenuResults(menu, menuStats(menu));
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !isTyping(event.target) && ui.toolbar.hidden === false) {
      event.preventDefault();
      ui.filter.focus();
      ui.filter.select();
      return;
    }
    if (event.key === "Escape" && document.activeElement === ui.filter && ui.filter.value) {
      event.preventDefault();
      clearQuery();
    }
  });
}

function syncSearch() {
  const placeholder =
    state.view === "menu" ? "Search this menu" : "Search every dish";
  ui.filter.placeholder = placeholder;
  ui.filter.value = state.query;
  ui.searchBox.classList.toggle("has-value", state.query.length > 0);
}

function clearQuery() {
  state.query = "";
  ui.filter.value = "";
  ui.searchBox.classList.remove("has-value");
  if (state.view === "library") renderLibraryResults();
  else if (state.view === "menu") {
    const menu = state.menus.find((entry) => entry.slug === state.slug);
    if (menu) renderMenuResults(menu, menuStats(menu));
  }
  ui.filter.focus();
}

function queryTerms() {
  return state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function matches(haystack, terms) {
  const value = String(haystack || "").toLowerCase();
  return terms.every((term) => value.includes(term));
}

function isTyping(node) {
  if (!node) return false;
  const tag = node.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || node.isContentEditable;
}

/* ---------- theme ---------- */

function initTheme() {
  updateThemeButton();
  ui.themeToggle.addEventListener("click", () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (error) {
      /* storage can be blocked; the theme still applies for this visit */
    }
    updateThemeButton();
  });

  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => updateThemeButton();
  if (typeof media.addEventListener === "function") media.addEventListener("change", onChange);
  else if (typeof media.addListener === "function") media.addListener(onChange);
}

function currentTheme() {
  const set = document.documentElement.dataset.theme;
  if (set === "light" || set === "dark") return set;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function updateThemeButton() {
  const dark = currentTheme() === "dark";
  ui.themeToggle.textContent = dark ? "Light" : "Dark";
  ui.themeToggle.setAttribute(
    "aria-label",
    dark ? "Switch to the light theme" : "Switch to the dark theme"
  );
}

function initSkipLink() {
  const skip = document.querySelector("[data-skip]");
  if (!skip) return;
  skip.addEventListener("click", (event) => {
    event.preventDefault();
    ui.view.focus();
    ui.view.scrollIntoView({ block: "start" });
  });
}

/* ---------- small helpers ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function chip(text, className) {
  return el("span", className ? `chip ${className}` : "chip", text);
}

function heading(text, label) {
  const head = el("div", "hit-head");
  head.append(el("h2", null, text));
  if (label) head.append(el("span", "chip", label));
  return head;
}

function statusLine() {
  const line = el("p", "status", state.status.text);
  if (state.status.tone) line.dataset.tone = state.status.tone;
  line.setAttribute("role", "status");
  return line;
}

function loadError() {
  const box = el("div", "empty");
  box.append(el("h2", null, "The library could not be loaded"));
  box.append(el("p", null, `${state.error}. Check that menus/index.json exists and lists the menu files.`));
  box.append(el("p", "fine", "Opening index.html straight from disk blocks the file read. Serve the folder instead: python3 -m http.server 8000"));
  const retry = el("button", "btn", "Try again");
  retry.type = "button";
  retry.dataset.action = "retry";
  box.append(retry);
  return box;
}

function emptyLibrary() {
  const box = el("div", "empty");
  box.append(el("h2", null, "No menus yet"));
  box.append(el("p", null, "menus/index.json does not list any menus. Add a menu file to menus/ and list its slug there."));
  const link = el("a", "btn btn-primary", "Add a menu");
  link.href = "#/add";
  box.append(link);
  return box;
}

function noMatch(title, note) {
  const box = el("div", "empty");
  box.append(el("h2", null, title));
  box.append(el("p", null, note));
  const clear = el("button", "btn", "Clear the search");
  clear.type = "button";
  clear.dataset.action = "clear-query";
  box.append(clear);
  return box;
}

function sourceLink(menu) {
  if (!menu.source) return null;
  const link = el("a");
  link.href = menu.source;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  if (/^https?:\/\//i.test(menu.source)) {
    try {
      link.textContent = new URL(menu.source).hostname.replace(/^www\./, "");
    } catch (error) {
      link.textContent = "Restaurant site";
    }
  } else {
    link.textContent = menu.source.split("/").pop() || "PDF";
  }
  return link;
}

function menuStats(menu) {
  const sections = Array.isArray(menu && menu.sections) ? menu.sections : [];
  let items = 0;
  let min = null;
  let max = null;
  for (const section of sections) {
    for (const item of section.items || []) {
      items += 1;
      if (typeof item.price === "number" && Number.isFinite(item.price)) {
        if (min === null || item.price < min) min = item.price;
        if (max === null || item.price > max) max = item.price;
      }
    }
  }
  return { sections: sections.length, items, min, max };
}

function priceRange(stats, menu) {
  if (stats.min === null || stats.max === null) return "";
  if (stats.min === stats.max) return formatMoney(stats.min, menu.currency);
  return `${formatMoney(stats.min, menu.currency)}\u2013${formatMoney(stats.max, menu.currency)}`;
}

function priceLabel(item, menu) {
  const raw = (item.raw || "").trim();
  if (typeof item.price === "number" && Number.isFinite(item.price)) {
    if (raw && (raw.includes("/") || /\bfor\b/i.test(raw))) return raw;
    return formatMoney(item.price, menu.currency);
  }
  return raw || "\u2014";
}

const moneyFormatters = new Map();

function formatMoney(value, currency) {
  const code = String(currency || "GBP").toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return `${value.toFixed(2)} ${code}`;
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
  return formatter ? formatter.format(value) : `${value.toFixed(2)} ${code}`;
}

function priceValue(text) {
  const match = String(text || "").match(/\d{1,4}(?:[.,]\d{1,2})?/);
  if (!match) return null;
  const value = Number(match[0].replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

function titleFromSlug(value) {
  return String(value || "")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function slugify(value) {
  const slug = String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "menu";
}

function formatDate(iso) {
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function plural(count, one, many) {
  return count === 1 ? one : many;
}

function downloadText(text, filename) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    /* fall through */
  }
  try {
    const scratch = document.createElement("textarea");
    scratch.value = text;
    scratch.setAttribute("readonly", "");
    scratch.style.position = "fixed";
    scratch.style.top = "-1000px";
    scratch.style.opacity = "0";
    document.body.append(scratch);
    scratch.select();
    const ok = document.execCommand("copy");
    scratch.remove();
    return ok;
  } catch (error) {
    return false;
  }
}

function applyFocus() {
  if (!state.focus) return;
  const node = ui.results.querySelector(state.focus);
  state.focus = "";
  if (node) node.focus();
}
