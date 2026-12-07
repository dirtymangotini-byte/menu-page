import { parsePrice, parsePriceCell, stripTags } from './prices.js';
import { emptyMenu } from '../store/schema.js';
import { buildDish } from './dish.js';
import { cleanName, isUiLabel, looksLikeDescription, looksLikeHeading, looksLikeName, stripLeadingSection } from './wording.js';

export { emptyMenu };

const NOISE = [
  /allerg/i, /\bvat\b/i, /service charge/i, /opening hours/i, /please inform/i,
  /please speak/i, /please let (a|our)/i, /terms/i, /delivery/i, /disclaimer/i,
  /\be&oe\b/i, /subject to/i, /minimum (spend|order)/i, /available (from|until)/i,
];

export function isNoise(line) {
  const text = String(line || '').trim();
  return text.length > 0 && NOISE.some((re) => re.test(text));
}

export function isHeading(line) {
  return looksLikeHeading(line, { allowTitle: true });
}

function looksLikeProse(line) {
  const text = String(line || '').trim();
  if (!text || text.length > 140) return false;
  if (isHeading(text) || isNoise(text) || parsePrice(text)) return false;
  const words = text.split(/\s+/);
  if (words.length < 3 || words.length > 18) return false;
  return /[a-z]/.test(text);
}

function normalise(line) {
  return String(line || '')
    .replace(/\r/g, '')
    .replace(/^\s*#+\s*/, '')
    .replace(/\s*\|\s*/g, ' | ')
    .replace(/[*_]{1,2}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Text menus are read line by line. A price may sit at the end of the name
 * (one line) or on the next line (many themes print the name, then a hidden
 * "Info" button, then the price); both are paired with the name they belong to.
 */
export function parseTextMenu(text, { currency = null } = {}) {
  const lines = String(text || '').split('\n').map(normalise).filter(Boolean);
  const menu = emptyMenu('Menu');
  let section = null;
  let heading = 'Menu';
  let pendingName = null;
  let pendingDesc = null;
  let lastDish = null;
  let candidates = 0;
  let priced = 0;

  const ensure = (name) => {
    const clean = cleanName(name) || 'Menu';
    if (!section || section.name !== clean) {
      section = { id: crypto.randomUUID(), name: clean, sourceFile: null, dishes: [] };
      menu.sections.push(section);
    }
    return section;
  };

  const add = (name, price, description = null) => {
    let clean = cleanName(name);
    if (price?.note === 'two for') clean = clean.replace(/\s+for$/i, '');
    if (price?.perPerson) clean = clean.replace(/\s+(?:per person|pp)$/i, '');
    clean = stripLeadingSection(clean);
    if (!clean || clean.length < 2 || isUiLabel(clean)) return null;
    if (!price && !description) return null;
    const dish = buildDish({ name: clean, price, description, currency: currency?.symbol ?? null });
    ensure(heading).dishes.push(dish);
    lastDish = dish;
    candidates += 1;
    if (dish.price) priced += 1;
    return dish;
  };

  const clearPending = () => { pendingName = null; pendingDesc = null; };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (isNoise(line) || isUiLabel(line)) continue;

    const price = parsePrice(line);
    if (price) {
      const before = cleanName(line.slice(0, price.index));
      const name = before.length >= 2 && !isUiLabel(before) ? before : pendingName;
      if (name) add(name, price, pendingDesc);
      clearPending();
      continue;
    }

    const alone = parsePriceCell(line, { allowBare: false });
    if (alone) {
      if (pendingName) add(pendingName, alone, pendingDesc);
      clearPending();
      continue;
    }

    const next = lines[index + 1];
    const nextPrice = next ? parsePrice(next) || parsePriceCell(next, { allowBare: false }) : null;
    // A name line followed by a bare price is a dish, not a section heading.
    const nextIsPrice = Boolean(nextPrice && cleanName(next.slice(0, nextPrice.index ?? 0)).length < 2);

    if (isHeading(line) && !nextIsPrice) {
      heading = cleanName(line);
      clearPending();
      lastDish = null;
      continue;
    }

    const prose = looksLikeDescription(line)
      || (line.split(/\s+/).length >= 4 && /\b(with|and|or|served|topped|on|in|of|the)\b/i.test(line));
    if (prose) {
      if (pendingName) {
        pendingDesc = pendingDesc ? `${pendingDesc} ${cleanName(line)}` : cleanName(line);
      } else if (lastDish && !lastDish.description) {
        lastDish.description = cleanName(line);
      } else {
        candidates += 1;
      }
      continue;
    }

    if (looksLikeName(line)) {
      pendingName = cleanName(line);
      pendingDesc = null;
      candidates += 1;
      continue;
    }

    if (looksLikeProse(line)) candidates += 1;
  }

  if (menu.sections.length === 0) {
    menu.sections.push({ id: crypto.randomUUID(), name: 'Menu', sourceFile: null, dishes: [] });
  }
  return { menu, stats: { candidates: Math.max(candidates, priced), priced } };
}
