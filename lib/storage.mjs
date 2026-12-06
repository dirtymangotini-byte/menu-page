/* ------------------------------------------------------------------
   The library on this device.

   GitHub Pages has no database, so menus live in localStorage: one
   entry per restaurant, keyed by slug. Export gives a JSON file that
   can be imported on another phone or kept as a backup.

   About 5 MB is usually available, which is many hundreds of menus at
   the size these are (a few kilobytes each).
   ------------------------------------------------------------------ */

const KEY = "mango-menu-library-v1";
const SEED_KEY = "mango-menu-seeded-v1";

const memory = { raw: "" };

function readRaw() {
  try {
    if (typeof localStorage !== "undefined") return localStorage.getItem(KEY) || "";
  } catch (error) {
    /* private mode */
  }
  return memory.raw;
}

function writeRaw(value) {
  memory.raw = value;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(KEY, value);
      return true;
    }
  } catch (error) {
    return false;
  }
  return false;
}

function parse(raw) {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    if (Array.isArray(data)) return data.filter((entry) => entry && entry.slug);
    if (data && Array.isArray(data.menus)) return data.menus.filter((entry) => entry && entry.slug);
  } catch (error) {
    /* a corrupted store should not brick the page */
  }
  return [];
}

function serialise(menus) {
  return JSON.stringify({ version: 1, menus });
}

export function loadMenus() {
  return parse(readRaw()).sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")));
}

export function saveMenu(menu) {
  const menus = parse(readRaw());
  const entry = { ...menu, savedAt: new Date().toISOString() };
  const index = menus.findIndex((existing) => existing.slug === entry.slug);
  if (index >= 0) menus[index] = { ...menus[index], ...entry };
  else menus.push(entry);
  const ok = writeRaw(serialise(menus));
  return { ok, menu: entry, count: menus.length };
}

export function removeMenu(slug) {
  const menus = parse(readRaw()).filter((entry) => entry.slug !== slug);
  writeRaw(serialise(menus));
  return menus.length;
}

export function hasMenu(slug) {
  return parse(readRaw()).some((entry) => entry.slug === slug);
}

export function exportJson() {
  return `${JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), menus: parse(readRaw()) }, null, 2)}\n`;
}

export function importJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error("That file is not valid JSON.");
  }
  const incoming = Array.isArray(data) ? data : data && Array.isArray(data.menus) ? data.menus : null;
  if (!incoming) throw new Error("That JSON does not contain a menus list.");

  const menus = parse(readRaw());
  let added = 0;
  let replaced = 0;

  for (const entry of incoming) {
    if (!entry || !entry.slug || !Array.isArray(entry.sections)) continue;
    const index = menus.findIndex((existing) => existing.slug === entry.slug);
    if (index >= 0) {
      menus[index] = entry;
      replaced += 1;
    } else {
      menus.push(entry);
      added += 1;
    }
  }

  writeRaw(serialise(menus));
  return { added, replaced, total: menus.length };
}

export function seeded() {
  try {
    if (typeof localStorage !== "undefined") return localStorage.getItem(SEED_KEY) === "1";
  } catch (error) {
    return true;
  }
  return false;
}

export function markSeeded() {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(SEED_KEY, "1");
  } catch (error) {
    /* nothing to do */
  }
}

export function storageWorks() {
  try {
    if (typeof localStorage === "undefined") return false;
    const probe = "__mango_probe__";
    localStorage.setItem(probe, "1");
    localStorage.removeItem(probe);
    return true;
  } catch (error) {
    return false;
  }
}
