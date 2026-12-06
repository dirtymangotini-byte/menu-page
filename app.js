"use strict";

/* ------------------------------------------------------------------
   Mango's menu — restaurant menus, read live and kept on this device.

   Paste a restaurant's website: lib/live.mjs fetches and parses it,
   lib/menu-flow.mjs shows the result, lib/storage.mjs keeps it. There
   is no server and no build step.
   ------------------------------------------------------------------ */

import { createMenuFlow } from "./lib/menu-flow.mjs";
import {
  exportJson,
  importJson,
  loadMenus,
  markSeeded,
  removeMenu,
  saveMenu,
  seeded,
  storageWorks,
} from "./lib/storage.mjs";
import { menuStats } from "./lib/extract.mjs";

const THEME_KEY = "mango-menu-theme";

const state = {
  menus: [],
  view: "library",
  slug: "",
  query: "",
  loading: true,
  notice: "",
};

const ui = {};
let flow = null;

document.addEventListener("DOMContentLoaded", init);

function init() {
  cacheUi();
  initTheme();
  initSkipLink();
  initSearch();

  flow = createMenuFlow({
    onChange: () => render(),
    onSaved: (menu) => {
      state.menus = loadMenus();
      state.query = "";
      location.hash = `#/m/${encodeURIComponent(menu.slug)}`;
      render();
    },
  });

  document.addEventListener("click", onClick);
  document.addEventListener("input", onInput);
  document.addEventListener("submit", onSubmit);
  document.addEventListener("change", onChange);
  window.addEventListener("hashchange", route);

  route();
  boot();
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

async function boot() {
  state.menus = loadMenus();
  state.loading = false;
  render();
  await seedSamples();
}

/* Samples ship with the site so the page is not empty on a new phone.
   They are marked, and deleting them is one tap. */
async function seedSamples() {
  if (seeded() || state.menus.length) {
    if (!seeded()) markSeeded();
    return;
  }
  try {
    const response = await fetch("menus/index.json", { cache: "no-store" });
    if (!response.ok) throw new Error("no index");
    const index = await response.json();
    const slugs = Array.isArray(index) ? index : Array.isArray(index.menus) ? index.menus : [];
    const loaded = await Promise.all(
      slugs.map(async (slug) => {
        try {
          const res = await fetch(`menus/${encodeURIComponent(slug)}.json`, { cache: "no-store" });
          if (!res.ok) return null;
          const menu = await res.json();
          return { ...menu, sample: true };
        } catch (error) {
          return null;
        }
      })
    );
    for (const menu of loaded.filter(Boolean)) saveMenu(menu);
    markSeeded();
  } catch (error) {
    /* no samples available: the page still works, it just starts empty */
  }
  state.menus = loadMenus();
  render();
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
  ui.filter.value = state.query;
  ui.filter.placeholder = state.view === "menu" ? "Search this menu" : "Search every dish";
  ui.searchBox.classList.toggle("has-value", state.query.length > 0);
  render();
}

function render() {
  if (state.view === "menu") renderMenuView();
  else if (state.view === "add") renderAddView();
  else renderLibraryView();
  if (flow) flow.focusField();
}

/* ---------- library ---------- */

function renderLibraryView() {
  document.title = "Mango's menu — restaurant menus";

  ui.viewHead.replaceChildren(
    el("h1", null, "Restaurant menus"),
    el(
      "p",
      "lede",
      "Paste a restaurant's website and its menu opens here — sections, dishes, prices, searchable. Menus you add stay on this device."
    ),
    flow.panel("link")
  );

  const terms = queryTerms();

  if (!state.menus.length) {
    ui.count.textContent = "";
    ui.results.replaceChildren(emptyLibrary());
    return;
  }

  const totalDishes = state.menus.reduce((sum, menu) => sum + menuStats(menu).items, 0);
  if (!terms.length) {
    ui.count.textContent = `${state.menus.length} ${plural(state.menus.length, "menu", "menus")} · ${totalDishes} dishes`;
  }

  ui.results.replaceChildren(libraryBar());

  if (!terms.length) {
    const list = el("ul", "menu-list");
    for (const menu of state.menus) list.append(menuCard(menu));
    ui.results.append(list);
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
    menuHits.length ? ` · ${menuHits.length} ${plural(menuHits.length, "menu", "menus")}` : ""
  }`;

  if (!menuHits.length && !dishHits.length) {
    ui.results.append(
      noMatch("Nothing on these menus matches", "Try a shorter word such as “chicken” or “pizza”.")
    );
    return;
  }

  if (menuHits.length) {
    const group = el("section", "hit-group");
    group.append(heading("Menu names", `${menuHits.length}`));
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
    for (const hit of hits) list.append(dishRow(hit.item, menu, { link: true, meta: hit.section.name }));
    group.append(list);
    ui.results.append(group);
  }
}

function libraryBar() {
  const bar = el("div", "library-bar");

  bar.append(el("span", "library-label", "Your menus"));

  if (state.notice) bar.append(el("span", "library-notice", state.notice));

  const actions = el("div", "library-actions");

  const exportButton = el("button", "btn btn-small", "Export all");
  exportButton.type = "button";
  exportButton.dataset.action = "export-library";
  actions.append(exportButton);

  const importButton = el("button", "btn btn-small", "Import");
  importButton.type = "button";
  importButton.dataset.action = "import-library";
  actions.append(importButton);

  const input = el("input", "file-input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.id = "import-file";
  input.dataset.field = "import-file";
  input.setAttribute("aria-label", "Import a menus JSON file");
  actions.append(input);

  bar.append(actions);

  if (!storageWorks()) {
    bar.append(
      el(
        "span",
        "library-notice",
        "This browser is blocking storage, so menus will not persist. Use Export to keep them."
      )
    );
  }

  return bar;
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
    priceRange(menu),
  ]
    .filter(Boolean)
    .join(" · ");

  const sections = el("p", "menu-card-sections");
  sections.textContent = menu.sections.map((section) => section.name).join(" · ");

  main.append(title, meta, sections);
  link.append(main, el("span", "menu-card-arrow", "→"));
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
  const back = el("a", "back-link", "← All menus");
  back.href = "#/";
  const menu = state.menus.find((entry) => entry.slug === state.slug);

  if (!menu) {
    document.title = "Menu not found — Mango's menu";
    ui.viewHead.replaceChildren(
      back,
      el("h1", null, "No menu here"),
      el("p", "lede", "That menu is not on this device. It may have been deleted, or added in another browser.")
    );
    ui.count.textContent = "";
    ui.results.replaceChildren();
    return;
  }

  document.title = `${menu.name} — Mango's menu`;

  const stats = menuStats(menu);
  const meta = el("p", "menu-meta");
  if (menu.sample) meta.append(chip("Sample", "chip-sample"));
  meta.append(el("span", null, `${stats.items} ${plural(stats.items, "dish", "dishes")}`));
  meta.append(el("span", "dot", "·"));
  meta.append(el("span", null, `${stats.sections} ${plural(stats.sections, "section", "sections")}`));
  meta.append(el("span", "dot", "·"));
  meta.append(el("span", null, menu.currency));

  const source = sourceLink(menu);
  if (source) {
    meta.append(el("span", "dot", "·"));
    meta.append(source);
  }
  if (menu.fetchedAt) {
    meta.append(el("span", "dot", "·"));
    meta.append(el("span", null, `read ${formatDate(menu.fetchedAt)}`));
  }

  ui.viewHead.replaceChildren(back, el("h1", null, menu.name), meta);
  renderMenuResults(menu, stats);
}

function renderMenuResults(menu, stats) {
  const terms = queryTerms();
  const fragment = document.createDocumentFragment();

  const actions = el("div", "menu-actions");
  const refresh = el("button", "btn btn-small", "Refresh from source");
  refresh.type = "button";
  refresh.dataset.action = "refresh-menu";
  refresh.dataset.slug = menu.slug;
  refresh.disabled = !/^https?:/i.test(menu.source || "");
  if (refresh.disabled) {
    refresh.title = "This menu was typed in or came from a file, so there is nothing to fetch.";
  }
  actions.append(refresh);

  const remove = el("button", "btn btn-small btn-quiet", "Delete");
  remove.type = "button";
  remove.dataset.action = "delete-menu";
  remove.dataset.slug = menu.slug;
  actions.append(remove);

  if (menu.confidence) {
    const note = el("p", "confidence-note");
    note.append(el("strong", null, `${menu.confidence.level}. `));
    note.append(document.createTextNode(menu.confidence.note || ""));
    actions.append(note);
  }
  fragment.append(actions);

  let shown = 0;
  const body = document.createDocumentFragment();

  for (const section of menu.sections) {
    const items = terms.length
      ? section.items.filter((item) => matches([item.name, item.description, section.name].join(" "), terms))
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
    body.append(block);
  }

  if (terms.length) {
    ui.count.textContent = `${shown} of ${stats.items} ${plural(stats.items, "dish", "dishes")}`;
  } else {
    ui.count.textContent = `${stats.items} ${plural(stats.items, "dish", "dishes")} · ${stats.sections} ${plural(stats.sections, "section", "sections")}`;
  }

  ui.results.replaceChildren(fragment);

  if (!shown) {
    const empty = noMatch(`No dishes match “${state.query.trim()}”`, "There are other menus in the library.");
    const button = el("button", "btn", "Search every menu");
    button.type = "button";
    button.dataset.action = "search-all";
    empty.append(button);
    ui.results.append(empty);
    return;
  }

  ui.results.append(body);
}

/* ---------- add a menu ---------- */

function renderAddView() {
  document.title = "Add a menu — Mango's menu";
  const back = el("a", "back-link", "← All menus");
  back.href = "#/";

  ui.viewHead.replaceChildren(
    back,
    el("h1", null, "A PDF, or by hand"),
    el(
      "p",
      "lede",
      "The quickest way to add a restaurant is the website box on the library page. A menu PDF can be read here instead, and a menu can always be typed in."
    )
  );
  ui.results.replaceChildren(flow.panel("pdf"));
}

/* ---------- pieces ---------- */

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

function emptyLibrary() {
  const box = el("div", "empty");
  box.append(el("h2", null, "No menus yet"));
  box.append(
    el(
      "p",
      null,
      "Paste a restaurant's website above to add the first one. If the site defeats the reader, its menu PDF can be read from “A PDF, or by hand”."
    )
  );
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
  if (!/^https?:/i.test(menu.source)) {
    return el("span", null, menu.source);
  }
  const link = el("a");
  link.href = menu.source;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  try {
    link.textContent = new URL(menu.source).hostname.replace(/^www\./, "");
  } catch (error) {
    link.textContent = "source";
  }
  return link;
}

function priceRange(menu) {
  const stats = menuStats(menu);
  if (stats.min === null || stats.max === null) return "";
  if (stats.min === stats.max) return formatMoney(stats.min, menu.currency);
  return `${formatMoney(stats.min, menu.currency)}–${formatMoney(stats.max, menu.currency)}`;
}

function priceLabel(item, menu) {
  const raw = (item.raw || "").trim();
  if (typeof item.price === "number" && Number.isFinite(item.price)) {
    if (raw && (raw.includes("/") || /\bfor\b/i.test(raw))) return raw;
    return formatMoney(item.price, menu.currency);
  }
  return raw || "—";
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

/* ---------- events ---------- */

function onSubmit(event) {
  const form = event.target.closest('[data-form="scrape"]');
  if (!form) return;
  event.preventDefault();
  const input = form.querySelector('[data-field="paste-url"]');
  flow.submit(input ? input.value : "");
}

function onInput(event) {
  const target = event.target;
  if (!target || !target.dataset || !target.dataset.field) return;

  if (target.dataset.field === "paste-url") {
    flow.state.url = target.value;
    return;
  }

  const changed = flow.updateField(target);
  if (!changed) return;

  const summary = document.querySelector(".editor-summary");
  if (summary && flow.state.draft) {
    const stats = menuStats(flow.state.draft);
    summary.textContent = `${stats.sections} ${plural(stats.sections, "section", "sections")} · ${stats.items} ${plural(stats.items, "dish", "dishes")}`;
  }
}

function onChange(event) {
  const target = event.target;
  if (!target) return;

  if (target.dataset && target.dataset.field === "import-file") {
    const file = target.files && target.files[0];
    target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const result = importJson(String(reader.result || ""));
        state.menus = loadMenus();
        state.notice = `Imported ${result.added} new and ${result.replaced} replaced.`;
        render();
      } catch (error) {
        state.notice = error.message;
        render();
      }
    };
    reader.readAsText(file);
    return;
  }

  if (target.dataset && target.dataset.field === "pdf-file") {
    const file = target.files && target.files[0];
    target.value = "";
    if (file) flow.startPdf(file);
  }
}

function onClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) return;

  const action = target.dataset.action;

  if (action === "search-all") {
    if (state.view !== "library") location.hash = "#/";
    else render();
    return;
  }

  if (action === "clear-query") {
    state.query = "";
    ui.filter.value = "";
    ui.searchBox.classList.remove("has-value");
    render();
    ui.filter.focus();
    return;
  }

  if (action === "export-library") {
    const blob = new Blob([exportJson()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "mango-menus.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  if (action === "import-library") {
    const input = document.getElementById("import-file");
    if (input) input.click();
    return;
  }

  if (action === "refresh-menu") {
    const menu = state.menus.find((entry) => entry.slug === target.dataset.slug);
    if (!menu || !/^https?:/i.test(menu.source || "")) return;
    location.hash = "#/";
    setTimeout(() => flow.submit(menu.source), 30);
    return;
  }

  if (action === "delete-menu") {
    const slug = target.dataset.slug;
    const menu = state.menus.find((entry) => entry.slug === slug);
    const label = menu ? `“${menu.name}”` : "this menu";
    if (!window.confirm(`Delete ${label} from this device? Export first if you want a copy.`)) {
      return;
    }
    removeMenu(slug);
    state.menus = loadMenus();
    if (state.slug === slug) location.hash = "#/";
    else render();
    return;
  }

  if (action === "start-blank") {
    flow.startBlank();
    return;
  }

  if (flow.handle(action, target)) {
    event.preventDefault();
    if (action !== "save-menu") render();
    state.notice = "";
  }
}

/* ---------- search ---------- */

function initSearch() {
  ui.filter.addEventListener("input", () => {
    state.query = ui.filter.value;
    ui.searchBox.classList.toggle("has-value", state.query.length > 0);
    render();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !isTyping(event.target) && !ui.toolbar.hidden) {
      event.preventDefault();
      ui.filter.focus();
      ui.filter.select();
      return;
    }
    if (event.key === "Escape" && document.activeElement === ui.filter && ui.filter.value) {
      event.preventDefault();
      state.query = "";
      ui.filter.value = "";
      ui.searchBox.classList.remove("has-value");
      render();
      ui.filter.focus();
    }
  });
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
      /* storage may be blocked; the theme still applies for this visit */
    }
    updateThemeButton();
  });

  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onChangeTheme = () => updateThemeButton();
  if (typeof media.addEventListener === "function") media.addEventListener("change", onChangeTheme);
  else if (typeof media.addListener === "function") media.addListener(onChangeTheme);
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

/* ---------- helpers ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function chip(text, className) {
  return el("span", className ? `chip ${className}` : "chip", text);
}

function heading(text, count) {
  const head = el("div", "hit-head");
  head.append(el("h2", null, text));
  head.append(el("span", "section-rule"));
  head.append(el("span", "section-count", count));
  return head;
}

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function plural(count, one, many) {
  return count === 1 ? one : many;
}
