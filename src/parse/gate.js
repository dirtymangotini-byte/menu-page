import { hasPriceInside, isUiLabel, looksLikeDescription, normaliseLabel } from './wording.js';

const STOP_WORDS = new Set(['the', 'and', 'with', 'for', 'our', 'new']);

function short(text) {
  const value = String(text || '').trim();
  return value.length > 48 ? `${value.slice(0, 45)}…` : value;
}

/**
 * Look at what the parser found, not just how much of it was priced. A menu
 * whose dish names are descriptions, price fragments, the same label 36 times
 * or merged rows is refused instead of saved.
 */
export function inspectMenu(menu) {
  const sections = menu?.sections || [];
  const dishes = sections.flatMap((section) => section.dishes || []);
  if (!dishes.length) {
    return { code: 'empty', message: 'No dishes were found, so nothing was saved.' };
  }

  const total = dishes.length;
  const names = dishes.map((dish) => String(dish.name || '').trim()).filter(Boolean);

  const labelled = names.filter((name) => isUiLabel(name));
  if (labelled.length) {
    return {
      code: 'page labels',
      message: `The names on that page were buttons and labels (“${short(labelled[0])}”), not dishes, so nothing was saved.`,
    };
  }

  const descriptions = names.filter((name) => looksLikeDescription(name) || name.length > 90);
  if (descriptions.length / total >= 0.25) {
    return {
      code: 'descriptions',
      message: `Many dish names were really descriptions (“${short(descriptions[0])}”), so nothing was saved.`,
    };
  }

  const shop = names.filter((name) => /gift\s*card|gift\s*voucher|e-?gift|merchandise/i.test(name));
  if (shop.length >= 2) {
    return {
      code: 'shop page',
      message: `That page was selling gift cards or merchandise (“${short(shop[0])}”), not dishes, so nothing was saved.`,
    };
  }

  const fragments = names.filter(
    (name) => hasPriceInside(name)
      || /^[\d\s.,£$€|/–—-]+$/.test(name)
      || /\s\d{1,4}(?:[.,]\d{2})?$/.test(name),
  );
  if (fragments.length / total >= 0.2 || fragments.length >= 2) {
    return {
      code: 'price fragments',
      message: `Some entries were just prices (“${short(fragments[0])}”), so nothing was saved.`,
    };
  }

  const merged = names.filter(
    (name) => /\s[—–]\s|\s\|\s/.test(name) || /\b(\w{3,})\s+\1\b/i.test(name),
  );
  if (merged.length / total >= 0.2 || merged.length >= 2) {
    return {
      code: 'merged names',
      message: `Dish names ran into each other (“${short(merged[0])}”), so nothing was saved.`,
    };
  }

  const repeated = new Map();
  for (const name of names) {
    const key = normaliseLabel(name);
    repeated.set(key, (repeated.get(key) || 0) + 1);
  }
  const duplicate = [...repeated].filter(([, count]) => count >= 3 && count / total >= 0.25).sort((a, b) => b[1] - a[1])[0];
  if (duplicate) {
    return {
      code: 'repeated names',
      message: `The same name (“${duplicate[0]}”) was used for ${duplicate[1]} dishes, so nothing was saved.`,
    };
  }

  const firstWords = new Map();
  for (const name of names) {
    const word = normaliseLabel(name).split(' ')[0];
    if (!word || word.length <= 2 || STOP_WORDS.has(word)) continue;
    firstWords.set(word, (firstWords.get(word) || 0) + 1);
  }
  const leading = [...firstWords].sort((a, b) => b[1] - a[1])[0];
  if (leading && total >= 5 && leading[1] / total >= 0.6) {
    return {
      code: 'repeated words',
      message: `Most dish names began with “${leading[0]}”, which looks like page text rather than a menu, so nothing was saved.`,
    };
  }

  const tiny = names.filter((name) => name.length < 3);
  if (tiny.length / total >= 0.3) {
    return { code: 'short names', message: 'Most dish names were only a letter or two, so nothing was saved.' };
  }

  // "Menu" is the parser's fallback for an unnamed first section; it is not a
  // page label like an "Info" heading is.
  // A big "Menu" fallback next to named sections means column headings and
  // dishes did not line up.
  const fallback = sections.find(
    (section) => normaliseLabel(section.name || '') === 'menu' && (section.dishes || []).length >= 4,
  );
  if (fallback && sections.length > 1) {
    return {
      code: 'mixed up sections',
      message: 'The section headings and dishes did not line up, so nothing was saved.',
    };
  }

  const badSection = sections.find((section) => {
    const name = String(section.name || '').trim();
    if (!name) return true;
    if (normaliseLabel(name) !== 'menu' && isUiLabel(name)) return true;
    // A section title carrying a price ("SALMON 39") is a misread dish row.
    return hasPriceInside(name) || /\s\d{1,4}$/.test(name);
  });
  if (badSection) {
    return {
      code: 'page labels',
      message: `A menu section was named after page text (“${badSection.name || 'blank'}”), so nothing was saved.`,
    };
  }

  return null;
}

export function gateMenu(menu, { minPriced = 3, minRatio = 0.2, stats = null } = {}) {
  const dishes = (menu?.sections || []).flatMap((section) => section.dishes || []);
  const priced = dishes.filter((dish) => dish.price != null && String(dish.price).trim() !== '').length;
  const measured = stats ?? { candidates: Math.max(priced, dishes.length), priced };

  if (priced < minPriced) {
    return {
      ok: false,
      reason: 'too few priced dishes',
      message: 'It found fewer than three dishes with prices, so nothing was saved.',
      stats: { ...measured, priced },
    };
  }
  const ratio = measured.candidates > 0 ? priced / measured.candidates : 1;
  if (ratio < minRatio) {
    return {
      ok: false,
      reason: 'mostly prose',
      message: 'Most of what it read was prose, not a menu, so nothing was saved.',
      stats: { ...measured, priced },
    };
  }

  const issue = inspectMenu(menu);
  if (issue) {
    return { ok: false, reason: issue.code, message: issue.message, issues: [issue], stats: { ...measured, priced } };
  }
  return { ok: true, reason: null, stats: { ...measured, priced } };
}
