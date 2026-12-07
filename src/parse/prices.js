const TAGS = new Set([
  'v', 've', 'vg', 'vga', 'vo', 'av', 'avg', 'vegan', 'vegetarian',
  'gf', 'gfa', 'gfo', 'df', 'dfa', 'adf', 'ngci',
  'n', 'nu', 'd', 'e', 'm', 'mu', 's', 'su', 'sf', 'g', 'pb', 'h', 'c', 'cr', 'so',
]);

const CURRENCY = /[£$€]/;
const NUM = String.raw`\d{1,4}(?:\.\d{1,2})?`;

function money(amount, currency) {
  const value = String(amount);
  const fixed = value.includes('.') ? (value.split('.')[1].length === 1 ? `${value}0` : value) : `${value}.00`;
  const [whole, cents] = fixed.split('.');
  return `${whole.padStart(1, '0')}.${cents}`;
}

/**
 * A cell or line that is *only* a price: "£8.75", "$18", "18.00", "- 56",
 * "3.5 ea.". Bare whole numbers are only accepted when the caller has
 * positional evidence that this is a price column.
 */
export function parsePriceCell(text, { allowBare = false } = {}) {
  const raw = String(text ?? '').replace(/\u00a0/g, ' ').trim();
  if (!raw) return null;
  const cleaned = raw
    .replace(/^[\s|•·▪▫*–—-]+/, '')
    .replace(/[\s|•·▪▫*]+$/, '')
    .replace(/\.$/, '')
    .trim();
  const match = /^(?:([£$€])\s*)?(\d{1,4})(?:[.,](\d{1,2}))?\s*(?:ea\.?|each|pp|per\s+person)?$/i.exec(cleaned);
  if (!match) return null;
  const currency = match[1] || null;
  const whole = match[2];
  const cents = match[3];
  if (!currency && !cents && !allowBare) return null;
  const amount = cents ? `${whole}.${cents.padEnd(2, '0')}` : `${whole}.00`;
  const numeric = Number(amount);
  // Zero-placeholders and four-digit years are not prices.
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  if (!currency && numeric >= 1900 && numeric <= 2100 && !cents) return null;
  return { amount, currency, raw: raw.trim(), bare: !currency };
}

export function stripTags(line) {
  const parts = String(line || '').trim().split(/\s+/);
  while (parts.length > 1) {
    const last = parts[parts.length - 1].toLowerCase().replace(/[()[\],.]/g, '');
    if (TAGS.has(last)) parts.pop();
    else break;
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Finds a price at the end of a line. Returns null when there is none.
 * `raw` and `index` let callers cut the dish name off the line.
 */
export function parsePrice(line) {
  const text = String(line || '').trim();
  if (!text) return null;

  const dual = new RegExp(
    `((?:[£$€])?\\s*${NUM}\\s*\\/\\s*(?:[£$€])?\\s*${NUM})\\s*$`,
  ).exec(text);
  if (dual && /[£$€]/.test(dual[1])) {
    const nums = dual[1].match(new RegExp(NUM, 'g')) || [];
    const currency = (dual[1].match(CURRENCY) || [null])[0];
    return {
      amount: money(nums[0]),
      currency,
      secondary: { amount: money(nums[1]), currency: (dual[1].slice(dual[1].indexOf('/')).match(CURRENCY) || [null])[0] },
      note: null,
      perPerson: /per\s+person|\bpp\b/i.test(text),
      raw: dual[1].trim(),
      index: dual.index,
    };
  }

  const single = new RegExp(
    `((?:[£$€])\\s*${NUM}|${NUM})\\s*(?:per\\s+person|\\bpp\\b)?\\s*$`,
  ).exec(text);
  if (!single) return null;

  const raw = single[1].trim();
  const currency = (raw.match(CURRENCY) || [null])[0];
  const digits = raw.replace(/[^\d.]/g, '');
  if (!digits) return null;

  const before = text.slice(0, single.index).trim();
  const words = before.split(/\s+/).filter(Boolean);
  const beforeNumber = text[single.index - 1] || '';
  if (/[A-Za-z0-9]/.test(beforeNumber) && !CURRENCY.test(beforeNumber)) return null;
  // A bare whole number is far more often a year, a postcode or a sentence
  // number ("seats 12", "since 1998") than a price. Without a currency symbol
  // only a decimal amount is trusted, so prose can never mint a price.
  if (!currency && !/^\d+[.,]\d{1,2}$/.test(digits)) return null;
  if (words.join(' ').length < 2) return null;

  const note = /(?:two|2)\s+(?:\w+\s+)?for\b/i.test(text) ? 'two for' : null;

  return {
    amount: money(digits),
    currency,
    secondary: null,
    note,
    perPerson: /per\s+person|\bpp\b/i.test(text),
    raw,
    index: single.index,
  };
}
