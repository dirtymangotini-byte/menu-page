import { ROUTES, buildUrl, planAttempts } from './routes.js';
import { attemptTimeout } from './budget.js';
import { pickRoute } from './memory.js';

export const MAX_HTML_CHARS = 4 * 1024 * 1024;

const PHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 ' +
  '(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

// 429 is rate limiting, 503 is temporary; 422 is the reader declining a URL and
// is worth one more ask before falling through to the next route.
const RETRY_STATUS = new Set([422, 429, 503]);
const RETRY_DELAYS = [800, 1800];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function sniff(body) {
  const head = String(body || '').slice(0, 64).trimStart();
  if (head.startsWith('%PDF')) return 'pdf';
  if (/^<[!?a-z]/i.test(head)) return 'html';
  return 'markdown';
}

function hostOf(url) {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

async function attemptFetch({ route, targetUrl, headers, deadline, fetchImpl, signal, now }) {
  let lastError = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt += 1) {
    if (signal?.aborted) return { stopped: true };
    const left = deadline - now();
    if (left <= 0) return { error: lastError || { name: 'AbortError', message: 'timed out' } };

    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal) signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), left);

    try {
      const response = await fetchImpl(buildUrl(route, targetUrl), {
        headers,
        signal: controller.signal,
        redirect: 'follow',
      });
      const body = await response.text();
      if (signal?.aborted) return { stopped: true };

      if (RETRY_STATUS.has(response.status ?? 0) && attempt < RETRY_DELAYS.length) {
        const retryAfter = Number(response.headers?.get?.('retry-after')) || 0;
        const wait = Math.min(Math.max(RETRY_DELAYS[attempt], retryAfter * 1000), 4000);
        if (deadline - now() > wait + 1200) {
          await sleep(wait);
          continue;
        }
      }
      return { response, body };
    } catch (err) {
      if (signal?.aborted) return { stopped: true };
      lastError = err;
      if (attempt < RETRY_DELAYS.length && deadline - now() > RETRY_DELAYS[attempt] + 1200) {
        await sleep(RETRY_DELAYS[attempt]);
        continue;
      }
      return { error: err };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', abort);
    }
  }
  return { error: lastError };
}

export async function runJob({
  targetUrl,
  kind = 'html',
  fetchImpl,
  now = () => Date.now(),
  budget,
  memory = {},
  onEvent = () => {},
  signal,
}) {
  const host = hostOf(targetUrl);
  // pickRoute enforces the 30-day expiry; reading the raw map would remember a
  // route forever.
  const previous = host ? pickRoute(memory, host, now()) : { route: null, corsBlocked: false };
  const order = planAttempts({
    remembered: previous.route,
    corsBlocked: previous.corsBlocked,
    kind,
  });

  const attempts = [];
  let corsBlocked = previous.corsBlocked;
  const emit = (type, extra = {}) => onEvent({ type, ...extra });

  for (const route of order) {
    const cap = attemptTimeout(budget, ROUTES[route].maxMs, now());
    if (cap <= 0) {
      emit('not-tried', { route });
      attempts.push({ route, ms: 0, status: 0, bytes: 0, note: 'not tried (out of time)' });
      continue;
    }

    emit('attempt-start', { route });
    const startedAt = now();
    const deadline = startedAt + cap;
    const headers =
      route === 'direct'
        ? { 'User-Agent': PHONE_UA, Accept: 'text/html,application/pdf,*/*;q=0.8' }
        : route === 'reader-html'
          ? { 'X-Return-Format': 'html' }
          : {};

    const fetched = await attemptFetch({ route, targetUrl, headers, deadline, fetchImpl, signal, now });
    const ms = now() - startedAt;

    if (fetched.stopped) {
      emit('attempt-fail', { route, ms, note: 'stopped' });
      attempts.push({ route, ms, status: 0, bytes: 0, note: 'stopped' });
      return { outcome: 'stopped', attempts, body: null, route: null, sniffed: null, memory: previous };
    }

    if (fetched.error || !fetched.response) {
      const err = fetched.error;
      const isCors = route === 'direct' && err instanceof TypeError;
      if (isCors) corsBlocked = true;
      const note = err?.name === 'AbortError'
        ? 'timed out'
        : isCors
          ? 'the site would not let the browser read it'
          : err?.message || 'failed';
      emit('attempt-fail', { route, ms, bytes: 0, note });
      attempts.push({ route, ms, status: 0, bytes: 0, note });
      continue;
    }

    const { response, body } = fetched;
    const status = response.status ?? 0;
    const bytes = body.length;

    if (response.ok === false) {
      emit('attempt-fail', { route, ms, bytes, note: `HTTP ${status}` });
      attempts.push({ route, ms, status, bytes, note: `HTTP ${status}` });
      continue;
    }
    if (!body.trim()) {
      emit('attempt-fail', { route, ms, bytes, note: 'empty response' });
      attempts.push({ route, ms, status, bytes, note: 'empty response' });
      continue;
    }
    if (route === 'reader-html' && bytes > MAX_HTML_CHARS) {
      emit('attempt-fail', { route, ms, bytes, note: 'too large, using text' });
      attempts.push({ route, ms, status, bytes, note: 'too large, using text' });
      continue;
    }

    const sniffed = sniff(body);
    // A remote PDF only yields bytes on the direct route; through the reader it
    // arrives as extracted text, which is exactly what the parser wants.
    if (kind === 'pdf' && route === 'direct' && sniffed !== 'pdf') {
      emit('attempt-fail', { route, ms, bytes, note: 'not a PDF' });
      attempts.push({ route, ms, status, bytes, note: 'not a PDF' });
      continue;
    }

    emit('attempt-ok', { route, ms, bytes, status });
    attempts.push({ route, ms, status, bytes, note: 'ok' });
    return {
      outcome: 'ok',
      route,
      body,
      sniffed,
      contentType: response.headers?.get?.('content-type') ?? null,
      attempts,
      memory: { route, corsBlocked },
    };
  }

  return { outcome: 'failed', attempts, body: null, route: null, sniffed: null, memory: { corsBlocked } };
}
