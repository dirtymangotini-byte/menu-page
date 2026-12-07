import { stripTags } from './prices.js';

// Words that appear inside a menu page but are never a dish: allergen popovers,
// ordering buttons, navigation. The Ivy's "Info" button is the case that made
// this list necessary.
const UI_LABELS = new Set([
  'info',
  'more info',
  'allergen',
  'allergens',
  'allergen info',
  'dietary',
  'dietary info',
  'order',
  'order online',
  'add',
  'add to order',
  'add to basket',
  'book',
  'book a table',
  'book now',
  'back',
  'close',
  'menu',
  'vegan',
  've',
  'vg',
  'gf',
  'gluten free',
  'view',
  'view menu',
  'see menu',
  'our menu',
  'nutrition',
  'nutritional info',
  'calories',
  'share',
  'remove',
  'details',
  'sign up',
  'log in',
  'login',
  'basket',
  'checkout',
  'call us',
  'directions',
  'get directions',
]);

// A section title is *made of* section words ("STARTERS", "SIDES & SAUCES"). A
// dish that happens to contain one ("Shrimp Cocktail", "Chimichurri Sauce") is
// not a section, which is why this is a whole-line vocabulary rather than a
// substring match.
const SECTION_VOCAB = new Set(`
  starters starter appetizers appetizer appetisers appetiser mains main courses course
  entrees entree desserts dessert puddings pudding drinks drink beverages sides side
  orders salads salad soups soup breakfast brunch lunch dinner specials cocktails
  cocktail wines wine beers beer soft kids childrens sandwiches burgers pizzas pizza
  pasta rice noodles grill grills sharing small plates plate bites snacks coffee tea
  juices smoothies extras sauces sauce bread breads pastries sweets baking chilled
  seafood raw bar cold hot classics classic signature signatures steaks steak chops
  meat fish vegetarian vegan gluten free
`.trim().split(/\s+/));

export function normaliseLabel(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isUiLabel(text) {
  return UI_LABELS.has(normaliseLabel(text));
}

/**
 * PDF menus often letter-space headings ("S T A R T E R S"). Joining the
 * single letters recovers a readable word; anything else is left alone.
 */
export function normaliseSpaced(text) {
  const tokens = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 4) return String(text ?? '').trim();
  const singles = tokens.filter((token) => token.length === 1).length;
  if (singles / tokens.length < 0.5 || !tokens.every((token) => token.length <= 2)) return tokens.join(' ');
  return tokens.join('');
}

/** "Entrées Chicken Jerusalem" is a heading cell and a dish sharing a baseline. */
const KEEP_AS_IS = new Set(['soup du jour', 'soup of the day']);

export function stripLeadingSection(text) {
  const words = String(text ?? '').trim().split(/\s+/);
  if (KEEP_AS_IS.has(words.join(' ').toLowerCase())) return words.join(' ');
  if (words.length < 3) return String(text ?? '').trim();
  const first = normaliseLabel(words[0]);
  if (first && first !== 'menu' && SECTION_VOCAB.has(first) && /^[A-Z]/.test(words[1])) {
    return words.slice(1).join(' ');
  }
  return String(text ?? '').trim();
}

const ENTITIES = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ', pound: '£', euro: '€', hellip: '…', ndash: '–', mdash: '—' };

export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, name) => {
    if (name[0] === '#') {
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[name.toLowerCase()] ?? match;
  });
}

export function cleanName(text) {
  let value = normaliseSpaced(decodeEntities(text).replace(/\u00a0/g, ' '));
  value = value
    .replace(/^[\s|•·▪▫*–—-]+/, '')
    .replace(/[\s|•·▪▫*–—]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  value = stripTags(value);
  // "Filet Mignon | 8 oz" is a name with a size after a layout separator.
  value = value.replace(/\s*[|/]\s*(\d{1,3}\s*(?:oz|g|kg|ml|cl)\.?)$/i, '');
  value = value.replace(/\s+(?:upgrade\s+)?additions:?$/i, '');
  const words = value.split(' ');
  while (words.length > 1 && isUiLabel(words[words.length - 1])) words.pop();
  return words.join(' ').trim();
}

const SENTENCE_END = /[.!?]$/;

export function looksLikeDescription(text) {
  const value = String(text ?? '').trim();
  if (!value) return false;
  const words = value.split(/\s+/).length;
  if (words < 3) return false;
  if (/^[a-z]/.test(value)) return true;
  if (SENTENCE_END.test(value) && words >= 3) return true;
  if (words >= 8) return true;
  if (/,/.test(value) && words >= 4) return true;
  if (/[;:]/.test(value) && words >= 6) return true;
  return false;
}

export function hasPriceInside(text) {
  const value = String(text ?? '');
  return /[£$€]\s?\d/.test(value) || /\s\d{1,4}[.,]\d{2}\b/.test(value);
}

export function looksLikeName(text) {
  const value = String(text ?? '').trim();
  if (!value || value.length > 90) return false;
  if (!/[A-Za-z]/.test(value)) return false;
  if (isUiLabel(value)) return false;
  if (hasPriceInside(value)) return false;
  if (looksLikeDescription(value)) return false;
  return true;
}

export function looksLikeHeading(text, { allowTitle = true, height = null, medianHeight = null } = {}) {
  const raw = String(text ?? '').trim();
  if (!raw || raw.length > 45) return false;
  if (/[£$€]\s?\d/.test(raw)) return false;
  if (isUiLabel(raw)) return false;
  if (looksLikeDescription(raw)) return false;

  if (height && medianHeight && height > medianHeight * 1.25) return true;

  const value = normaliseSpaced(raw).replace(/\s+/g, ' ').trim();
  if (value.length < 2) return false;
  if (/\d{3,}/.test(value)) return false;

  const letters = value.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 3 && value === value.toUpperCase()) return true;

  const sectionWords = normaliseLabel(value).split(' ').filter((word) => word && !['and', 'the', 'of'].includes(word));
  if (sectionWords.length > 0 && sectionWords.length <= 4 && sectionWords.every((word) => SECTION_VOCAB.has(word))) return true;
  if (!allowTitle) return false;
  const words = value.split(/\s+/);
  return words.length <= 3 && words.every((word) => /^[A-Z]/.test(word));
}
