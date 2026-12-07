import { emptyMenu } from './text.js';

const CURRENCY = { GBP: '£', EUR: '€', USD: '$', AUD: 'A$', CAD: 'C$', NZD: 'NZ$', SGD: 'S$', HKD: 'HK$' };

function attr(tag, name) {
  const match = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  return match ? match[1] : null;
}

function textAfter(scope, prop) {
  const re = new RegExp(`<([a-z0-9]+)[^>]*itemprop\\s*=\\s*"${prop}"[^>]*>([\\s\\S]*?)<\\/\\1>`, 'i');
  const match = re.exec(scope);
  if (match) return match[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

  const meta = new RegExp(`<meta[^>]*itemprop\\s*=\\s*"${prop}"[^>]*>`, 'i').exec(scope);
  if (meta) return attr(meta[0], 'content');
  return null;
}

function startsOf(html, pattern) {
  return [...String(html).matchAll(pattern)].map((match) => match.index);
}

function blocksFor(html, type) {
  // A section owns everything up to the next section; an item owns everything
  // up to the next item or section. Cutting a section at the first nested item
  // would leave it with no dishes.
  const starts = startsOf(html, new RegExp(`itemtype\\s*=\\s*"https?://schema\\.org/${type}"`, 'gi'));
  const stops = type === 'MenuSection'
    ? startsOf(html, /itemtype\s*=\s*"https?:\/\/schema\.org\/MenuSection"/gi)
    : startsOf(html, /itemtype\s*=\s*"https?:\/\/schema\.org\/(?:MenuItem|MenuSection)"/gi);
  return starts.map((start) => {
    const next = stops.find((index) => index > start);
    return String(html).slice(start, next ?? String(html).length);
  });
}

function priceOf(scope) {
  const meta = /<meta[^>]*itemprop\s*=\s*"price"[^>]*>/i.exec(scope);
  const content = meta ? attr(meta[0], 'content') : null;
  const text = content ?? textAfter(scope, 'price');
  if (text == null || String(text).trim() === '') return { price: null, currency: null };
  const value = Number(String(text).replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(value)) return { price: null, currency: null };
  const code = textAfter(scope, 'priceCurrency');
  return {
    price: value.toFixed(2),
    currency: CURRENCY[String(code || '').toUpperCase()] || code || null,
  };
}

export function parseMicrodata(html, { currency = null } = {}) {
  const menu = emptyMenu('Menu');
  for (const sectionScope of blocksFor(html, 'MenuSection')) {
    const sectionName = textAfter(sectionScope, 'name') || 'Menu';
    const dishes = [];
    for (const itemScope of blocksFor(sectionScope, 'MenuItem')) {
      const name = textAfter(itemScope, 'name');
      if (!name) continue;
      const { price, currency: itemCurrency } = priceOf(itemScope);
      dishes.push({
        id: crypto.randomUUID(),
        name,
        description: textAfter(itemScope, 'description'),
        price,
        currency: itemCurrency || currency?.symbol || null,
        priceNote: null,
        setMenu: false,
        perPerson: false,
      });
    }
    if (dishes.length) {
      menu.sections.push({ id: crypto.randomUUID(), name: sectionName, sourceFile: null, dishes });
    }
  }
  return menu.sections.length ? menu : null;
}
