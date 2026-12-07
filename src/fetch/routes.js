export const ROUTES = {
  direct: { maxMs: 8000 },
  'reader-html': { maxMs: 16000 },
  'reader-markdown': { maxMs: 16000 },
};

const READER_PREFIX = 'https://r.jina.ai/';
const CANONICAL = ['direct', 'reader-html', 'reader-markdown'];

export function buildUrl(route, targetUrl) {
  if (route === 'direct') return targetUrl;
  return READER_PREFIX + targetUrl;
}

export function planAttempts({ remembered = null, corsBlocked = false, kind = 'html' } = {}) {
  const allowed = (route) => {
    if (!ROUTES[route]) return false;
    if (route === 'direct' && corsBlocked) return false;
    if (route === 'reader-html' && kind === 'pdf') return false;
    return true;
  };
  const order = [];
  if (remembered && allowed(remembered)) order.push(remembered);
  for (const route of CANONICAL) {
    if (allowed(route) && !order.includes(route)) order.push(route);
  }
  return order;
}
