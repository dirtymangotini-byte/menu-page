import { emptyMenu } from './text.js';

const CURRENCY = { GBP: '£', EUR: '€', USD: '$', AUD: 'A$', CAD: 'C$', NZD: 'NZ$', SGD: 'S$', HKD: 'HK$' };

export function extractJsonLdBlocks(html) {
  const blocks = [];
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(String(html || ''))) !== null) {
    const raw = match[1].trim().replace(/^<!--/, '').replace(/-->$/, '');
    try {
      blocks.push(JSON.parse(raw));
    } catch {
      // A broken block never takes the others with it.
    }
  }
  return blocks;
}

function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function typeOf(node) {
  return asArray(node && node['@type']).map(String);
}

function priceOf(node) {
  const offers = asArray(node.offers)[0] || {};
  const price = offers.price ?? offers.lowPrice ?? node.price;
  const code = offers.priceCurrency || node.priceCurrency;
  const currency = CURRENCY[String(code || '').toUpperCase()] || code || null;
  if (price == null || String(price).trim() === '') return { price: null, currency };
  const digits = String(price).replace(/[^0-9.]/g, '');
  if (!digits) return { price: null, currency };
  const numeric = Number(digits);
  // "market price", "from £9" and friends are notes, not numbers; storing NaN
  // would show a price the menu never printed.
  if (!Number.isFinite(numeric) || String(numeric) === 'NaN') return { price: null, currency };
  return { price: numeric.toFixed(2), currency };
}

function dishFrom(node, fallbackCurrency = null) {
  const name = node.name || node.headline;
  if (!name) return null;
  const { price, currency } = priceOf(node);
  return {
    id: crypto.randomUUID(),
    name: String(name).trim(),
    description: node.description ? String(node.description).trim() : null,
    price,
    currency: currency || fallbackCurrency || null,
    priceNote: null,
    setMenu: false,
    perPerson: false,
  };
}

function menuNodes(node, found, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return found;
  if (Array.isArray(node)) {
    node.forEach((child) => menuNodes(child, found, depth + 1));
    return found;
  }
  const types = typeOf(node);
  if (types.includes('Menu') || node.hasMenu || node.hasMenuSection) found.push(node);
  for (const key of ['@graph', 'hasMenu', 'mainEntity', 'itemListElement']) {
    if (node[key]) menuNodes(node[key], found, depth + 1);
  }
  return found;
}

export function parseJsonLd(html, { currency = null } = {}) {
  const menus = [];
  for (const block of extractJsonLdBlocks(html)) menuNodes(block, menus);

  const menu = emptyMenu('Menu');
  for (const node of menus) {
    const menuNode = typeOf(node).includes('Menu') ? node : node.hasMenu || node;
    const sections = asArray(menuNode.hasMenuSection ?? menuNode.hasMenuSections);
    for (const sectionNode of sections) {
      const rawItems = asArray(sectionNode.hasMenuItem ?? sectionNode.hasMenuItemList ?? sectionNode.itemListElement);
      const dishes = rawItems.map((item) => dishFrom(item, currency?.symbol ?? null)).filter(Boolean);
      if (!dishes.length) continue;
      menu.sections.push({
        id: crypto.randomUUID(),
        name: String(sectionNode.name || menuNode.name || 'Menu').trim(),
        sourceFile: null,
        dishes,
      });
    }
    if (menuNode.name && (!menu.name || menu.name === 'Menu')) menu.name = String(menuNode.name).trim();
  }

  const seen = new Set();
  menu.sections = menu.sections.filter((section) => {
    const key = `${section.name}|${section.dishes.map((dish) => dish.name).join(',')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return menu.sections.length ? menu : null;
}
