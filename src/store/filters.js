import { fold } from './search.js';

// Text matching only: these are words printed on the menu, not a guarantee
// that a dish is safe for anyone. The labels say "mentions" for that reason.
export const DIETARY = [
  { id: 'vegan', label: 'mentions vegan', pattern: /(?<!non[-\s])\bvegan\b/i },
  { id: 'vegetarian', label: 'mentions vegetarian', pattern: /\bvegetarian\b/i },
  { id: 'gluten-free', label: 'mentions gluten-free', pattern: /\bgluten[-\s]?free\b/i },
  { id: 'dairy-free', label: 'mentions dairy-free', pattern: /\bdairy[-\s]?free\b/i },
];

export const EMPTY_FILTERS = Object.freeze({ query: '', maxPrice: null, section: '', diet: '' });

export function emptyFilters() {
  return { ...EMPTY_FILTERS };
}

export function isFiltering(filters = {}) {
  return Boolean(
    String(filters.query || '').trim()
      || (filters.maxPrice != null && filters.maxPrice !== '')
      || filters.section
      || filters.diet,
  );
}

// A price like "12.50", "£12.50" or "12–15" gives its first number. A range
// counts as its lowest price, so a ceiling never hides a cheaper option.
export function priceValue(price) {
  if (price == null || price === '') return null;
  const match = String(price).replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = Number(match[0]);
  return Number.isFinite(value) ? value : null;
}

export function dishText(dish) {
  return fold(`${dish?.name || ''} ${dish?.description || ''}`);
}

export function mentionsDiet(dish, id) {
  const entry = DIETARY.find((item) => item.id === id);
  if (!entry) return true;
  return entry.pattern.test(dishText(dish));
}

export function dietaryMentions(dish) {
  return DIETARY.filter((entry) => entry.pattern.test(dishText(dish))).map((entry) => entry.id);
}

export function dishMatches(dish, filters = {}) {
  const query = fold(filters.query).trim();
  if (query && !dishText(dish).includes(query)) return false;
  if (filters.maxPrice != null && filters.maxPrice !== '') {
    const value = priceValue(dish.price);
    if (value == null || value > Number(filters.maxPrice)) return false;
  }
  if (filters.diet && !mentionsDiet(dish, filters.diet)) return false;
  return true;
}

export function sectionMatches(section, filters = {}) {
  return !filters.section || String(section?.name || '') === filters.section;
}

export function filterMenu(menu, filters = {}) {
  const sections = [];
  let count = 0;
  let total = 0;
  for (const section of menu?.sections || []) {
    const dishes = section.dishes || [];
    total += dishes.length;
    if (!sectionMatches(section, filters)) continue;
    const kept = dishes.filter((dish) => dishMatches(dish, filters));
    count += kept.length;
    if (kept.length) sections.push({ ...section, dishes: kept });
  }
  return { sections, count, total };
}

export function sectionNames(menus) {
  const names = new Set();
  for (const menu of menus || []) {
    for (const section of menu.sections || []) {
      if (section.name) names.add(section.name);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

export function filterLibrary(library, filters = {}) {
  const menus = [];
  const hits = [];
  let count = 0;
  let total = 0;
  for (const menu of library?.menus || []) {
    const result = filterMenu(menu, filters);
    total += result.total;
    if (!result.count) continue;
    count += result.count;
    menus.push({ menu, count: result.count, total: result.total });
    for (const section of result.sections) {
      for (const dish of section.dishes) {
        hits.push({ menuId: menu.id, menuName: menu.name, sectionName: section.name, dish });
      }
    }
  }
  return { menus, hits, count, total };
}

export function priceRange(menu) {
  const priced = (menu?.sections || [])
    .flatMap((section) => section.dishes || [])
    .filter((dish) => priceValue(dish.price) != null);
  if (!priced.length) return null;
  const values = priced.map((dish) => priceValue(dish.price));
  const symbols = new Map();
  for (const dish of priced) {
    const symbol = String(dish.currency || '');
    symbols.set(symbol, (symbols.get(symbol) || 0) + 1);
  }
  const currency = [...symbols].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  return { min: Math.min(...values), max: Math.max(...values), currency };
}

export function dishCount(menu) {
  return (menu?.sections || []).reduce((sum, section) => sum + (section.dishes || []).length, 0);
}
