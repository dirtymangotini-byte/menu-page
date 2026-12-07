import { parseJsonLd } from './jsonld.js';
import { parseMicrodata } from './microdata.js';
import { parseTextMenu } from './text.js';
import { parsePdfItems } from './pdftext.js';
import { gateMenu } from './gate.js';
import { detectCurrency } from './currency.js';

const ENTITIES = { '&amp;': '&', '&nbsp;': ' ', '&pound;': '£', '&#163;': '£', '&quot;': '"', '&#39;': "'" };

function decode(text) {
  return String(text).replace(/&(amp|nbsp|pound|quot|#163|#39);/g, (match) => ENTITIES[match] || match);
}

function htmlToText(html) {
  return decode(
    String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<\/(p|div|h[1-6]|li|tr|section|article|header|footer|table)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  );
}

function markdownToText(markdown) {
  const body = String(markdown);
  const start = body.indexOf('Markdown Content:');
  const trimmed = start >= 0 ? body.slice(start + 'Markdown Content:'.length) : body;
  return decode(trimmed);
}

function label(route) {
  return route === 'reader-html' || route === 'reader-markdown' ? 'page text via reader' : 'page text';
}

function confidence(level, stats, currency) {
  const money = currency?.code ? ` · ${currency.code}` : '';
  return {
    kind: level,
    dishCount: stats.priced,
    pricedCount: stats.priced,
    note: `${stats.priced} priced dishes · ${level}${money}`,
  };
}

export function parseDocument({ route, body, sniffed, pdfItems, sourceUrl = null }) {
  const declined = [];
  let refusal = null;
  const text = sniffed === 'markdown' ? markdownToText(body) : htmlToText(body);
  const detected = detectCurrency({ text, url: sourceUrl });

  const consider = (menu, level, stats, extra = {}, currency = detected) => {
    if (!menu) {
      declined.push({ level, reason: 'no menu in structured data' });
      return null;
    }
    const verdict = gateMenu(menu, { stats });
    if (verdict.ok) {
      return { menu: { ...menu, ...extra, confidence: confidence(level, verdict.stats, currency) }, level, declined };
    }
    declined.push({ level, reason: verdict.reason, message: verdict.message });
    refusal = refusal || { level, reason: verdict.reason, message: verdict.message };
    return null;
  };

  if (pdfItems && pdfItems.length) {
    const { menu, stats, currency } = parsePdfItems(pdfItems, { sourceUrl });
    const hit = consider(menu, 'pdf', stats, {}, currency);
    if (hit) return hit;
    return { menu: null, level: null, declined, refusal };
  }

  if (sniffed === 'html') {
    const fromJsonLd = parseJsonLd(body, { currency: detected });
    if (fromJsonLd) {
      const hit = consider(fromJsonLd, 'structured data', null);
      if (hit) return hit;
    } else {
      declined.push({ level: 'structured data', reason: 'no menu in structured data' });
    }

    const fromMicro = parseMicrodata(body, { currency: detected });
    if (fromMicro) {
      const hit = consider(fromMicro, 'microdata', null);
      if (hit) return hit;
    } else {
      declined.push({ level: 'microdata', reason: 'no menu in structured data' });
    }
  }

  const { menu, stats } = parseTextMenu(text, { currency: detected });
  const hit = consider(menu, label(route), stats);
  if (hit) return hit;

  if (stats.priced === 0 && !declined.some((entry) => entry.reason === 'no prices found')) {
    declined.push({ level: label(route), reason: 'no prices found' });
  }
  return { menu: null, level: null, declined, refusal };
}
