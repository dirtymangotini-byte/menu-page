export const DELIVERY_HOSTS = [
  'just-eat.co.uk',
  'deliveroo.co.uk',
  'ubereats.com',
  'google.com/maps',
  'maps.app.goo.gl',
  'opentable.co.uk',
];

export const maxLinks = 4;
export const PAUSE_MS = 600;
export { MIN_LEAD_MS } from './budget.js';

const MENU_WORDS = /\b(menu|food|eat|kids)\b/i;

export function isDeliveryHost(url) {
  const lower = String(url || '').toLowerCase();
  return DELIVERY_HOSTS.some((host) => lower.includes(host));
}

export function driveToDownload(url) {
  const match = String(url || '').match(/drive\.google\.com\/file\/d\/([\w-]+)/);
  if (!match) return null;
  return `https://drive.google.com/uc?export=download&id=${match[1]}`;
}

function textOf(fragment) {
  return fragment
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function score(link) {
  const text = `${link.label} ${link.url}`;
  if (/\bdrinks?\b/i.test(text)) return 0;
  if (link.kind === 'pdf' || MENU_WORDS.test(text)) return 1;
  return 0;
}

export function findMenuLinks(html, baseUrl) {
  const links = [];
  const delivery = [];
  const seen = new Set();
  const anchor = /<a\b[^>]*?href\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchor.exec(String(html || ''))) !== null) {
    const href = match[1].replace(/&amp;/g, '&').trim();
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('javascript:')) continue;

    let resolved;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    if (isDeliveryHost(resolved)) {
      if (!delivery.includes(resolved)) delivery.push(resolved);
      continue;
    }

    const label = textOf(match[2]);
    const drive = driveToDownload(resolved);
    const url = drive || resolved;
    const kind = /\.pdf(?:$|[?#])/i.test(url) ? 'pdf' : 'page';
    const interesting = kind === 'pdf' || MENU_WORDS.test(label) || MENU_WORDS.test(url);
    if (!interesting) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    links.push({ url, kind, label });
  }

  links.sort((a, b) => score(b) - score(a));
  return { links: links.slice(0, maxLinks), delivery };
}
