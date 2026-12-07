import { runJob } from './fetch/job.js';
import { createBudget, canOpenLink } from './fetch/budget.js';
import { readMemory, remember, MEMORY_KEY } from './fetch/memory.js';
import { findMenuLinks, PAUSE_MS, maxLinks } from './fetch/links.js';
import { parseDocument } from './parse/index.js';
import { mergeMenus } from './parse/merge.js';
import { gateMenu } from './parse/gate.js';
import { makeMenu } from './store/schema.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function normaliseUrl(input) {
  const text = String(input || '').trim();
  if (!text) return null;
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text.replace(/^\/+/, '')}`;
  try {
    const url = new URL(withScheme);
    return url.hostname.includes('.') ? url.toString() : null;
  } catch {
    return null;
  }
}

function kindOf(url) {
  try {
    const path = new URL(url).pathname;
    return /\.pdf$/i.test(path) ? 'pdf' : 'html';
  } catch {
    return 'html';
  }
}

function baseName(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() || 'menu.pdf');
  } catch {
    return 'menu.pdf';
  }
}

function rememberRoute(storage, host, memoryPatch, now) {
  if (!host || !memoryPatch) return;
  try {
    const memory = readMemory(storage);
    const next = remember(memory, host, { route: memoryPatch.route ?? null, corsBlocked: Boolean(memoryPatch.corsBlocked) }, now);
    storage.setItem(MEMORY_KEY, JSON.stringify(next));
  } catch {
    // Routing memory is a nicety; never let it break a fetch.
  }
}

export async function runFlow({
  inputUrl,
  storage,
  onEvent = () => {},
  signal,
  now = () => Date.now(),
  fetchImpl = (...args) => fetch(...args),
}) {
  const url = normaliseUrl(inputUrl);
  if (!url) return { status: 'invalid', attempts: [], declined: [] };

  const budget = createBudget(now());
  const host = (() => { try { return new URL(url).host.toLowerCase(); } catch { return null; } })();
  const memory = readMemory(storage);
  const attempts = [];

  const first = await runJob({
    targetUrl: url,
    kind: kindOf(url),
    fetchImpl,
    now,
    budget,
    memory,
    onEvent,
    signal,
  });
  attempts.push(...first.attempts);
  if (first.outcome !== 'ok') {
    if (first.outcome === 'stopped') return { status: 'stopped', attempts, declined: [] };
    return { status: 'failed', attempts, declined: [], reason: 'fetch' };
  }
  rememberRoute(storage, host, first.memory, now());

  const parsed = parseDocument({ route: first.route, body: first.body, sniffed: first.sniffed, sourceUrl: url });
  if (parsed.menu) {
    return {
      status: 'ok',
      attempts,
      menu: makeMenu({
        name: parsed.menu.name || host || 'Menu',
        sourceUrl: url,
        route: first.route,
        confidence: parsed.menu.confidence,
        sections: parsed.menu.sections,
      }),
      level: parsed.level,
      declined: parsed.declined,
    };
  }

  // Nothing savable from the page itself: follow its own menu links.
  const { links, delivery } = first.sniffed === 'html'
    ? findMenuLinks(first.body, url)
    : { links: [], delivery: [] };

  const parts = [];
  let followed = 0;
  for (const link of links) {
    if (followed >= maxLinks) break;
    if (!canOpenLink(budget, now())) {
      onEvent({ type: 'not-tried', route: 'links', note: 'out of time' });
      break;
    }
    followed += 1;
    await sleep(PAUSE_MS);
    const sub = await runJob({
      targetUrl: link.url,
      kind: link.kind,
      fetchImpl,
      now,
      budget,
      memory: {},
      onEvent,
      signal,
    });
    attempts.push(...sub.attempts);
    if (sub.outcome !== 'ok') continue;
    const subParsed = parseDocument({ route: sub.route, body: sub.body, sniffed: sub.sniffed, sourceUrl: link.url });
    if (subParsed.menu) parts.push({ menu: subParsed.menu, sourceFile: baseName(link.url), sourceUrl: link.url });
  }

  if (parts.length === 1) {
    return {
      status: 'ok',
      attempts,
      menu: makeMenu({
        name: parts[0].menu.name || host || 'Menu',
        sourceUrl: parts[0].sourceUrl,
        route: first.route,
        confidence: parts[0].menu.confidence,
        sections: parts[0].menu.sections,
      }),
      level: parts[0].menu.confidence?.kind || null,
      declined: parsed.declined,
    };
  }

  if (parts.length > 1) {
    const merged = mergeMenus(parts, host || 'Menu');
    const verdict = gateMenu(merged);
    if (!verdict.ok) {
      return { status: 'failed', attempts, declined: parsed.declined, reason: 'gate', message: verdict.message };
    }
    if (verdict.ok) {
      return {
        status: 'ok',
        attempts,
        menu: makeMenu({
          name: host || 'Menu',
          sourceUrl: url,
          route: first.route,
          confidence: {
            kind: 'page text',
            dishCount: verdict.stats.priced,
            pricedCount: verdict.stats.priced,
            note: `${verdict.stats.priced} priced dishes · ${parts.length} linked menus`,
          },
          sections: merged.sections,
        }),
        level: 'merged',
        declined: parsed.declined,
      };
    }
  }

  return {
    status: 'failed',
    attempts,
    declined: parsed.declined,
    delivery,
    reason: delivery.length && !links.length ? 'delivery' : parsed.declined.some((d) => d.reason === 'no prices found') ? 'no prices' : 'gate',
    message: parsed.refusal?.message,
  };
}
