"use strict";

/* ------------------------------------------------------------------
   Mango's menu
   Reads links.json, groups entries by category, filters them, and
   helps build new entries. Nothing is ever sent anywhere.
   ------------------------------------------------------------------ */

const THEME_KEY = "mango-menu-theme";
const OTHER_CATEGORY = "Other";
const FALLBACK_TITLE = "A menu of things worth keeping";
const FALLBACK_SUBTITLE = "Websites and documents, grouped so you can find them again.";

const state = {
  site: { title: "", subtitle: "", updated: "" },
  links: [],
  query: "",
};

// Working copy used by the add panel. `base` is what links.json holds
// (or what was imported); `added` is what the form produced this session.
const panel = {
  base: { title: "", subtitle: "", links: [] },
  added: [],
  imported: false,
};

const ui = {};
let started = false;

document.addEventListener("DOMContentLoaded", init);

function init() {
  if (started) return;
  started = true;
  cacheUi();
  initTheme();
  initSearch();
  initPanel();
  load();
}

function cacheUi() {
  const ids = [
    "page-title", "page-lede", "filter", "search-box", "count", "menu-list",
    "theme-toggle", "open-panel", "colophon",
    "add-panel", "close-panel", "done-panel", "add-form", "copy-entry",
    "download-json", "reset-draft", "draft-list", "draft-count", "base-count",
    "entry-json", "form-status", "import-file", "import-status",
    "category-options", "entry-title", "entry-url", "entry-category", "entry-note",
    "title-error", "url-error",
  ];
  for (const id of ids) {
    const key = id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    ui[key] = document.getElementById(id);
  }
  ui.titleInput = ui.entryTitle;
  ui.urlInput = ui.entryUrl;
  ui.categoryInput = ui.entryCategory;
  ui.noteInput = ui.entryNote;
}

/* ---------- data ---------- */

async function load() {
  try {
    const response = await fetch("links.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`links.json returned ${response.status}`);
    applyData(await response.json());
  } catch (error) {
    showLoadError(error);
  } finally {
    ui.menuList.setAttribute("aria-busy", "false");
  }
}

function applyData(raw) {
  const site = normalize(raw);
  state.site = site;
  state.links = site.links;
  panel.base = { title: site.title, subtitle: site.subtitle, links: site.links.slice() };
  panel.added = [];
  panel.imported = false;

  ui.pageTitle.textContent = site.title || FALLBACK_TITLE;
  ui.pageLede.textContent = site.subtitle || FALLBACK_SUBTITLE;
  document.title = site.title || FALLBACK_TITLE;

  if (site.updated) {
    ui.colophon.textContent = `Last updated ${site.updated}. No accounts, no database. Just a file and a page.`;
  }

  renderMenu();
  renderDraft();
  renderCategories();
}

function normalize(raw) {
  const isArray = Array.isArray(raw);
  const source = isArray ? raw : raw && typeof raw === "object" ? raw : {};
  const list = isArray ? source : Array.isArray(source.links) ? source.links : [];
  const links = list.map(normalizeEntry).filter(Boolean);

  return {
    title: !isArray && typeof source.title === "string" ? source.title.trim() : "",
    subtitle: !isArray && typeof source.subtitle === "string" ? source.subtitle.trim() : "",
    updated: !isArray && typeof source.updated === "string" ? source.updated.trim() : "",
    links,
  };
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if (!title || !url) return null;
  return {
    title,
    url,
    category: typeof raw.category === "string" ? raw.category.trim() : "",
    note: typeof raw.note === "string" ? raw.note.trim() : "",
  };
}

/* ---------- rendering ---------- */

function renderMenu() {
  const list = ui.menuList;
  list.replaceChildren();

  const terms = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visible = terms.length
    ? state.links.filter((link) => terms.every((term) => haystack(link).includes(term)))
    : state.links;

  ui.count.textContent = describeCount(state.links.length, visible.length, terms.length > 0);

  if (!state.links.length) {
    list.append(emptyState());
    return;
  }

  if (!visible.length) {
    list.append(noMatchState());
    return;
  }

  const groups = new Map();
  for (const link of visible) {
    const key = link.category || OTHER_CATEGORY;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(link);
  }
  // "Other" always comes last when there are named categories.
  if (groups.size > 1 && groups.has(OTHER_CATEGORY)) {
    const other = groups.get(OTHER_CATEGORY);
    groups.delete(OTHER_CATEGORY);
    groups.set(OTHER_CATEGORY, other);
  }

  let index = 0;
  for (const [category, entries] of groups) {
    const section = document.createElement("section");
    section.className = "group";
    section.setAttribute("aria-labelledby", `group-${index}`);

    const head = document.createElement("div");
    head.className = "group-head";
    const heading = document.createElement("h2");
    heading.id = `group-${index}`;
    heading.textContent = category;
    const rule = document.createElement("span");
    rule.className = "group-rule";
    rule.setAttribute("aria-hidden", "true");
    const tally = document.createElement("span");
    tally.className = "group-count";
    tally.textContent = String(entries.length);
    head.append(heading, rule, tally);

    const items = document.createElement("ul");
    items.className = "entries";
    for (const link of entries) items.append(entryNode(link));

    section.append(head, items);
    list.append(section);
    index += 1;
  }
}

function entryNode(link) {
  const item = document.createElement("li");
  item.className = "entry-item";

  const href = safeHref(link.url);
  const isPdf = /\.pdf(?:$|[?#])/i.test(link.url);
  const row = document.createElement(href ? "a" : "div");
  row.className = "entry";

  if (href) {
    row.href = href;
    row.target = "_blank";
    row.rel = "noopener noreferrer";
  } else {
    row.classList.add("is-invalid");
  }

  const body = document.createElement("span");
  body.className = "entry-body";

  const title = document.createElement("span");
  title.className = "entry-title";
  title.append(document.createTextNode(link.title));
  if (isPdf) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = "PDF";
    title.append(badge);
  }
  body.append(title);

  if (link.note) {
    const note = document.createElement("span");
    note.className = "entry-note";
    note.textContent = link.note;
    body.append(note);
  }

  if (!href) {
    const warning = document.createElement("span");
    warning.className = "entry-warning";
    warning.textContent = "This URL is not a web address or a path inside the repo.";
    body.append(warning);
  }

  const tail = document.createElement("span");
  tail.className = "entry-tail";

  const host = document.createElement("span");
  host.className = "entry-host";
  host.textContent = hostLabel(link.url, href);
  tail.append(host);

  if (href) {
    const arrow = document.createElement("span");
    arrow.className = "entry-arrow";
    arrow.textContent = "\u2192";
    arrow.setAttribute("aria-hidden", "true");
    tail.append(arrow);
  }

  row.append(body, tail);
  item.append(row);
  return item;
}

function emptyState() {
  const box = document.createElement("div");
  box.className = "empty";
  const heading = document.createElement("h2");
  heading.textContent = "Nothing on the menu yet";
  const copy = document.createElement("p");
  copy.textContent =
    "links.json in this repo is empty. Add an entry to it, commit the file, and it will appear here.";
  const button = document.createElement("button");
  button.className = "btn btn-primary";
  button.type = "button";
  button.textContent = "Build the first entry";
  button.addEventListener("click", openPanel);
  box.append(heading, copy, button);
  return box;
}

function noMatchState() {
  const box = document.createElement("div");
  box.className = "empty";
  const heading = document.createElement("h2");
  heading.textContent = "No entries match";
  const copy = document.createElement("p");
  copy.textContent = `Nothing here matches \u201c${state.query.trim()}\u201d. Try a shorter word, or clear the filter.`;
  const button = document.createElement("button");
  button.className = "btn";
  button.type = "button";
  button.textContent = "Clear the filter";
  button.addEventListener("click", clearFilter);
  box.append(heading, copy, button);
  return box;
}

function showLoadError(error) {
  const box = document.createElement("div");
  box.className = "empty";
  const heading = document.createElement("h2");
  heading.textContent = "The menu could not be loaded";
  const copy = document.createElement("p");
  copy.textContent = `${error.message}. Check that links.json sits next to index.html, and that it is valid JSON.`;
  const hint = document.createElement("p");
  hint.className = "fine";
  hint.textContent =
    "Opening index.html straight from disk blocks the file read. Serve the folder instead: python3 -m http.server 8000";
  box.append(heading, copy, hint);
  ui.menuList.replaceChildren(box);
  ui.count.textContent = "";
}

function describeCount(total, shown, filtered) {
  if (!total) return "No entries yet";
  if (!filtered) return total === 1 ? "1 entry" : `${total} entries`;
  return `${shown} of ${total} shown`;
}

function haystack(link) {
  return `${link.title} ${link.note} ${link.category} ${link.url}`.toLowerCase();
}

function hostLabel(url, href) {
  if (!href) return "";
  if (/^https?:\/\//i.test(href)) {
    try {
      return new URL(href).hostname.replace(/^www\./, "");
    } catch (error) {
      return "";
    }
  }
  if (/^mailto:/i.test(href)) return "email";
  return "In this repo";
}

/* ---------- urls ---------- */

function safeHref(raw) {
  const url = String(raw || "").trim();
  if (!url) return null;
  if (/^(https?:|mailto:)/i.test(url)) return url;
  // Anything else with a scheme (javascript:, data:, ...) is not allowed.
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  return url;
}

/* ---------- search ---------- */

function initSearch() {
  ui.filter.addEventListener("input", () => {
    state.query = ui.filter.value;
    ui.searchBox.classList.toggle("has-value", state.query.length > 0);
    renderMenu();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !isTyping(event.target) && !ui.addPanel.open) {
      event.preventDefault();
      ui.filter.focus();
      ui.filter.select();
      return;
    }
    if (event.key === "Escape" && document.activeElement === ui.filter && ui.filter.value) {
      event.preventDefault();
      clearFilter();
    }
  });
}

function clearFilter() {
  ui.filter.value = "";
  state.query = "";
  ui.searchBox.classList.remove("has-value");
  renderMenu();
  ui.filter.focus();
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

/* ---------- add panel ---------- */

function initPanel() {
  ui.openPanel.addEventListener("click", openPanel);
  ui.closePanel.addEventListener("click", closePanel);
  ui.donePanel.addEventListener("click", closePanel);

  ui.addPanel.addEventListener("click", (event) => {
    if (event.target === ui.addPanel) closePanel();
  });

  ui.addForm.addEventListener("input", updateEntryPreview);
  ui.addForm.addEventListener("submit", onAddEntry);
  ui.addForm.addEventListener("reset", () => {
    requestAnimationFrame(() => {
      clearFieldErrors();
      updateEntryPreview();
    });
  });

  ui.copyEntry.addEventListener("click", onCopyEntry);
  ui.downloadJson.addEventListener("click", onDownload);
  ui.resetDraft.addEventListener("click", onReset);
  ui.importFile.addEventListener("change", onImport);
}

function openPanel() {
  renderCategories();
  renderDraft();
  updateEntryPreview();
  ui.addPanel.showModal();
  ui.titleInput.focus();
}

function closePanel() {
  if (ui.addPanel.open) ui.addPanel.close();
}

function renderCategories() {
  const names = new Set();
  for (const link of panel.base.links) if (link.category) names.add(link.category);
  for (const link of panel.added) if (link.category) names.add(link.category);
  ui.categoryOptions.replaceChildren();
  for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
    const option = document.createElement("option");
    option.value = name;
    ui.categoryOptions.append(option);
  }
}

function draftEntry() {
  const entry = {
    title: ui.titleInput.value.trim(),
    url: ui.urlInput.value.trim(),
  };
  const category = ui.categoryInput.value.trim();
  const note = ui.noteInput.value.trim();
  if (category) entry.category = category;
  if (note) entry.note = note;
  return entry;
}

function updateEntryPreview() {
  ui.entryJson.textContent = JSON.stringify(draftEntry(), null, 2);
}

function onAddEntry(event) {
  event.preventDefault();
  clearFieldErrors();
  setStatus("", null);

  const entry = draftEntry();

  if (!entry.title) {
    fieldError(ui.titleInput, ui.titleError, "Give the entry a title.");
    return;
  }
  if (!entry.url) {
    fieldError(ui.urlInput, ui.urlError, "Add a website URL or a path such as pdfs/name.pdf.");
    return;
  }
  const problem = urlProblem(entry.url);
  if (problem) {
    fieldError(ui.urlInput, ui.urlError, problem);
    return;
  }

  panel.added.push(entry);
  ui.addForm.reset();
  updateEntryPreview();
  renderDraft();
  renderCategories();
  setStatus(`Added \u201c${entry.title}\u201d to the download. It goes live when you commit links.json.`, "ok");
  ui.titleInput.focus();
}

function fieldError(input, message, text) {
  input.setAttribute("aria-invalid", "true");
  message.textContent = text;
  message.hidden = false;
  input.focus();
}

function clearFieldErrors() {
  for (const [input, message] of [
    [ui.titleInput, ui.titleError],
    [ui.urlInput, ui.urlError],
  ]) {
    input.removeAttribute("aria-invalid");
    message.textContent = "";
    message.hidden = true;
  }
}

// Reasons a typed URL cannot be committed, or null when it is fine.
function urlProblem(raw) {
  const url = raw.trim();
  if (!safeHref(url)) return "That link uses a scheme the page will not follow. Use https:// instead.";
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  if (/^(\.{1,2}\/|\/|pdfs\/)/i.test(url)) return null;
  return "Start with https://, or use a path inside the repo such as pdfs/name.pdf.";
}

function setStatus(text, tone) {
  ui.formStatus.textContent = text;
  if (tone) ui.formStatus.dataset.tone = tone;
  else delete ui.formStatus.dataset.tone;
}

async function onCopyEntry() {
  const entry = draftEntry();
  if (!entry.title && !entry.url) {
    setStatus("Fill in the form first, then copy the JSON.", "error");
    ui.titleInput.focus();
    return;
  }
  const text = JSON.stringify(entry, null, 2);
  const copied = await copyText(text);
  if (copied) setStatus("Entry JSON copied. Paste it into the links array in links.json.", "ok");
  else setStatus("The browser blocked copying. Select the JSON above and copy it by hand.", "error");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    /* fall through to the older approach */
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

function buildFile() {
  const output = {};
  const title = (panel.base.title || state.site.title || "").trim();
  const subtitle = (panel.base.subtitle || state.site.subtitle || "").trim();
  if (title) output.title = title;
  if (subtitle) output.subtitle = subtitle;
  output.updated = new Date().toISOString().slice(0, 10);
  output.links = [...panel.base.links, ...panel.added];
  return output;
}

function onDownload() {
  const data = buildFile();
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "links.json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  const count = data.links.length;
  setStatus(
    `Downloaded links.json with ${count} ${count === 1 ? "entry" : "entries"}. Replace the file at the repo root and commit it.`,
    "ok"
  );
}

function onReset() {
  panel.added = [];
  panel.base = { ...state.site, links: state.links.slice() };
  panel.imported = false;
  ui.addForm.reset();
  updateEntryPreview();
  renderDraft();
  renderCategories();
  setStatus("Back to the version loaded from the repo.", "ok");
}

function renderDraft() {
  const count = panel.base.links.length;
  const total = count + panel.added.length;

  ui.baseCount.textContent = panel.imported
    ? `${count} ${plural(count, "entry", "entries")} loaded from the imported file, plus anything you add below.`
    : `${count} ${plural(count, "entry", "entries")} currently in links.json, plus anything you add below.`;

  ui.draftCount.textContent = panel.added.length ? `\u00b7 ${panel.added.length} new` : "";
  ui.draftList.replaceChildren();

  if (!panel.added.length) {
    const empty = document.createElement("li");
    empty.className = "draft-empty";
    empty.textContent = panel.imported
      ? "Imported. Download links.json to save this version, or add entries on top of it."
      : "Nothing added yet. New entries collect here before you download.";
    ui.draftList.append(empty);
  } else {
    panel.added.forEach((entry, index) => {
      const item = document.createElement("li");
      item.className = "draft-item";

      const text = document.createElement("span");
      text.className = "draft-text";
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = entry.title;
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent = [entry.url, entry.category].filter(Boolean).join("  \u00b7  ");
      text.append(name, meta);

      const remove = document.createElement("button");
      remove.className = "icon-btn";
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove ${entry.title} from the download`);
      remove.addEventListener("click", () => {
        panel.added.splice(index, 1);
        renderDraft();
        setStatus(`Removed \u201c${entry.title}\u201d.`, null);
      });

      item.append(text, remove);
      ui.draftList.append(item);
    });
  }

  ui.downloadJson.textContent = total
    ? `Download links.json (${total})`
    : "Download links.json";
}

async function onImport(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  ui.importStatus.removeAttribute("data-tone");
  ui.importStatus.textContent = "Reading file\u2026";

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const normalized = normalize(parsed);

    if (!normalized.links.length) {
      throw new Error("no entries with a title and url were found");
    }

    panel.base = {
      title: normalized.title || state.site.title,
      subtitle: normalized.subtitle || state.site.subtitle,
      links: normalized.links,
    };
    panel.imported = true;
    panel.added = [];
    renderDraft();
    renderCategories();

    const count = normalized.links.length;
    ui.importStatus.textContent = `Loaded ${count} ${plural(count, "entry", "entries")} from ${file.name}. Nothing has been changed in the repo.`;
  } catch (error) {
    ui.importStatus.dataset.tone = "error";
    ui.importStatus.textContent = `Could not read that file: ${error.message}.`;
  } finally {
    event.target.value = "";
  }
}

/* ---------- helpers ---------- */

function plural(count, one, many) {
  return count === 1 ? one : many;
}
