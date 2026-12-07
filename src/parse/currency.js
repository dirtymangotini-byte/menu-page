export const CURRENCY_BY_CODE = {
  GBP: '£',
  USD: '$',
  EUR: '€',
  AUD: 'A$',
  CAD: 'C$',
  NZD: 'NZ$',
  SGD: 'S$',
  HKD: 'HK$',
  ZAR: 'R',
};

const TLD_CURRENCY = [
  [/\.co\.uk$|\.uk$/, { symbol: '£', code: 'GBP' }],
  [/\.com\.au$|\.au$/, { symbol: 'A$', code: 'AUD' }],
  [/\.co\.nz$|\.nz$/, { symbol: 'NZ$', code: 'NZD' }],
  [/\.ca$/, { symbol: 'C$', code: 'CAD' }],
  [/\.ie$/, { symbol: '€', code: 'EUR' }],
  [/\.(de|fr|es|it|nl|pt|at|be)$/, { symbol: '€', code: 'EUR' }],
];

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function countSymbols(text) {
  const counts = { '£': 0, '€': 0, $: 0 };
  for (const char of String(text ?? '')) {
    if (char in counts) counts[char] += 1;
  }
  return counts;
}

/**
 * A price is not a currency. Take it from an explicit code, a symbol that is
 * actually used, or the site's country; otherwise leave it unknown rather than
 * printing a pound sign over someone else's dollars.
 */
export function detectCurrency({ text = '', url = '' } = {}) {
  const body = String(text ?? '');
  const host = hostOf(url);

  for (const code of Object.keys(CURRENCY_BY_CODE)) {
    if (new RegExp(`\\b${code}\\b`, 'i').test(body)) {
      return { symbol: CURRENCY_BY_CODE[code], code, evidence: `${code} on the page` };
    }
  }
  for (const [pattern, code] of [[/\bA\$/i, 'AUD'], [/\bC\$/i, 'CAD'], [/\bNZ\$/i, 'NZD'], [/\bUS\$/i, 'USD']]) {
    if (pattern.test(body)) return { symbol: CURRENCY_BY_CODE[code], code, evidence: `${CURRENCY_BY_CODE[code]} prices` };
  }

  const counts = countSymbols(body);
  if (counts['£'] > 0 && counts['£'] >= counts.$ && counts['£'] >= counts['€']) {
    return { symbol: '£', code: 'GBP', evidence: '£ prices' };
  }
  if (counts['€'] > 0 && counts['€'] >= counts.$) {
    return { symbol: '€', code: 'EUR', evidence: '€ prices' };
  }
  if (counts.$ > 0) {
    const byHost = TLD_CURRENCY.find(([pattern]) => pattern.test(host));
    if (byHost && byHost[1].symbol !== '£' && byHost[1].code !== 'EUR') return { ...byHost[1], evidence: '$ prices' };
    return { symbol: '$', code: 'USD', evidence: '$ prices' };
  }

  if (host) {
    const byHost = TLD_CURRENCY.find(([pattern]) => pattern.test(host));
    if (byHost) return { ...byHost[1], evidence: `the ${host} address` };
  }
  return null;
}
