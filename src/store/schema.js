export const LIBRARY_KEY = 'mango-menu-library-v1';
export const VERSION = 1;

export function emptyMenu(name = 'Menu') {
  return {
    id: crypto.randomUUID(),
    name,
    sourceUrl: null,
    fetchedAt: new Date().toISOString(),
    route: 'manual',
    confidence: { kind: 'manual', dishCount: 0, pricedCount: 0, note: '' },
    sample: false,
    sections: [],
  };
}

export function emptyLibrary() {
  return { version: VERSION, seeded: false, menus: [] };
}

export function normalizeDish(dish = {}) {
  return {
    id: dish.id || crypto.randomUUID(),
    name: String(dish.name ?? '').trim(),
    description: dish.description ?? null,
    price: dish.price ?? null,
    currency: dish.currency ?? '',
    priceNote: dish.priceNote ?? null,
    setMenu: Boolean(dish.setMenu),
    perPerson: Boolean(dish.perPerson),
  };
}

export function normalizeSection(section = {}) {
  return {
    id: section.id || crypto.randomUUID(),
    name: String(section.name || 'Menu').trim(),
    sourceFile: section.sourceFile ?? null,
    dishes: (section.dishes || []).map(normalizeDish),
  };
}

export function normalizeMenu(value = {}) {
  return {
    id: value.id || crypto.randomUUID(),
    name: String(value.name || 'Menu').trim(),
    sourceUrl: value.sourceUrl ?? null,
    fetchedAt: value.fetchedAt || new Date().toISOString(),
    route: value.route || 'manual',
    confidence: value.confidence || { kind: 'manual', dishCount: 0, pricedCount: 0, note: '' },
    sample: Boolean(value.sample),
    sections: (value.sections || []).map(normalizeSection),
  };
}

export function makeMenu({ name, sourceUrl = null, route = 'manual', confidence, sections = [], sample = false, fetchedAt } = {}) {
  return normalizeMenu({
    id: crypto.randomUUID(),
    name,
    sourceUrl,
    fetchedAt,
    route,
    confidence,
    sample,
    sections,
  });
}

export function validateLibrary(value) {
  const errors = [];
  if (!value || typeof value !== 'object') return { ok: false, errors: ['not an object'] };
  if (value.version !== VERSION) errors.push(`version ${value.version} is not supported`);
  if (!Array.isArray(value.menus)) {
    errors.push('menus is not a list');
    return { ok: false, errors };
  }
  value.menus.forEach((menu, index) => {
    if (!menu || typeof menu !== 'object') return errors.push(`menu ${index} is not an object`);
    if (!menu.id) errors.push(`menu ${index} has no id`);
    if (!menu.name) errors.push(`menu ${index} has no name`);
    if (!Array.isArray(menu.sections)) return errors.push(`menu ${index} has no sections`);
    menu.sections.forEach((section, sIndex) => {
      if (!section || !Array.isArray(section.dishes)) errors.push(`menu ${index} section ${sIndex} has no dishes`);
    });
  });
  return { ok: errors.length === 0, errors };
}
