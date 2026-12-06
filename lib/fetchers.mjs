/* ------------------------------------------------------------------
   Getting another site's bytes into this page.

   GitHub Pages has no backend, and almost no restaurant sends CORS
   headers, so a plain fetch() usually fails. This module tries the
   route that worked for that host last time first, then the address
   itself, then a short list of public read-only proxies, with a
   timeout each.

   Every attempt is announced before it starts and remembered after it
   ends, so the page can say what it is waiting for and, when nothing
   works, which route failed and why.

   The proxies see the URL they are asked for. To stop relying on
   them, replace this array with one self-hosted proxy (a tiny
   Cloudflare Worker is about 20 lines); nothing else has to change.
   ------------------------------------------------------------------ */

export const PROXIES = [
  {
    id: "direct",
    label: "the site itself",
    build: (target) => target,
    timeout: 12000,
    note: "no proxy; works only when the site allows cross-origin requests",
  },
  {
    id: "allorigins",
    label: "AllOrigins",
    build: (target) => `https://api.allorigins.win/raw?url=${encodeURIComponent(target)}`,
    timeout: 15000,
    note: "passes bytes through untouched, including PDFs",
  },
  {
    id: "codetabs",
    label: "CodeTabs",
    build: (target) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(target)}`,
    timeout: 15000,
    note: "passes bytes through, good for PDFs",
  },
  {
    id: "jina",
    label: "Jina Reader",
    // Returns readable text or markdown, never raw bytes, and is slow:
    // a big menu page can take twenty seconds.
    build: (target) => `https://r.jina.ai/${target}`,
    timeout: 30000,
    note: "returns readable text or markdown, never raw bytes",
  },
];

const MEMORY_KEY = "mango-menu-proxy-memory-v1";

/* Routes that refused this browser outright are skipped for the rest
   of the visit, so a slow page is not slowed down again. */
const dead = new Set();

function readMemory() {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(MEMORY_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (error) {
    return {};
  }
}

function writeMemory(memory) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
  } catch (error) {
    /* storage is optional here */
  }
}

export function rememberProxy(host, id) {
  if (!host || !id) return;
  const memory = readMemory();
  memory[host] = id;
  writeMemory(memory);
}

export function proxyLabel(id) {
  const found = PROXIES.find((proxy) => proxy.id === id);
  return found ? found.label : id;
}

/**
 * The route that worked for this host last time, then a direct fetch,
 * then the rest. A second scrape of the same site — a refresh, or the
 * menu links that follow the first page — should not walk the routes
 * that already failed again.
 */
export function orderFor(host) {
  const remembered = readMemory()[host];
  const usable = PROXIES.filter((proxy) => !dead.has(proxy.id));
  const known = remembered ? usable.filter((proxy) => proxy.id === remembered) : [];
  const direct = usable.filter((proxy) => proxy.id === "direct" && proxy.id !== remembered);
  const rest = usable.filter((proxy) => proxy.id !== remembered && proxy.id !== "direct");
  return [...known, ...direct, ...rest];
}

export function hostOf(value) {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch (error) {
    return "";
  }
}

function sniff(bytes) {
  const head = new TextDecoder("utf-8").decode(bytes.slice(0, 600));
  if (head.startsWith("%PDF")) return { kind: "pdf", text: "" };
  if (/^\s*<(?:!doctype|html|head|body)/i.test(head)) return { kind: "html", text: "" };
  if (/^\s*[[{]/.test(head)) return { kind: "json", text: head };
  return { kind: "text", text: "" };
}

/* One attempt, with two ways to give up: this route's own timeout, and
   the stop button on the page. */
async function attempt(url, timeout, outer) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const forward = () => controller.abort();
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener("abort", forward, { once: true });
  }
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      // No custom headers: they would trigger a preflight the proxies reject.
    });
    if (!response.ok) return { ok: false, status: response.status };
    const buffer = await response.arrayBuffer();
    return { ok: true, buffer, type: (response.headers.get("content-type") || "").toLowerCase() };
  } catch (error) {
    if (outer && outer.aborted) return { ok: false, status: 0, error: "stopped" };
    const aborted = error && error.name === "AbortError";
    return { ok: false, status: 0, error: aborted ? "timed out" : "network" };
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener("abort", forward);
  }
}

/* Why a route did not work, in words that mean something on a phone. */
function whyFailed(result, timeout) {
  if (result.error === "stopped") return "stopped";
  if (result.error === "timed out") return `no answer in ${Math.max(1, Math.round(timeout / 1000))}s`;
  if (result.error === "network") return "blocked by the browser (CORS, or no connection)";
  if (result.status === 401) return "needs an API key (401)";
  if (result.status === 403) return "refused the request (403)";
  if (result.status === 404) return "not found (404)";
  if (result.status === 429) return "rate-limited (429)";
  if (result.status >= 500) return `unavailable (${result.status})`;
  if (result.status) return `HTTP ${result.status}`;
  return "failed";
}

function looksEmpty(buffer) {
  return !buffer || buffer.byteLength < 40;
}

function proxyErrorPage(buffer) {
  if (!buffer || buffer.byteLength > 300000) return false;
  let text = "";
  try {
    text = new TextDecoder("utf-8").decode(buffer.slice(0, 1200));
  } catch (error) {
    return false;
  }
  return /rate limit|too many requests|invalid url|upstream (error|connect)|proxy error|could not resolve|blocked by|forbidden|payment required/i.test(
    text
  ) && !/<html[\s\S]*<body[\s\S]{200}/i.test(text);
}

/**
 * Fetch a URL through the first proxy that works.
 * Returns { bytes, mime, kind, text, via, viaLabel, routes, url } or throws.
 *
 * options:
 *   proxy     force one route (used when retrying)
 *   timeout   override a route's own timeout
 *   deadline  epoch ms after which no new route is started
 *   signal    AbortSignal from the stop button
 *   onAttempt called before each route with { id, label, index, total, timeout, seconds }
 *
 * A thrown error carries .routes — one { id, label, ok, detail, ms } per
 * route tried — so the page can list exactly what happened.
 */
export async function fetchThrough(target, options = {}) {
  const host = hostOf(target);
  const attempts = options.proxy
    ? PROXIES.filter((proxy) => proxy.id === options.proxy)
    : orderFor(host);
  const signal = options.signal || null;
  const deadline = options.deadline || 0;
  const announce = typeof options.onAttempt === "function" ? options.onAttempt : null;

  const routes = [];
  let forbidden = false;
  let stopped = false;

  for (let index = 0; index < attempts.length; index += 1) {
    const proxy = attempts[index];
    if (signal && signal.aborted) {
      stopped = true;
      break;
    }

    let timeout = options.timeout || proxy.timeout || 15000;
    if (deadline) {
      const left = deadline - Date.now();
      if (left < 2500) {
        routes.push({ id: proxy.id, label: proxy.label, ok: false, detail: "not tried (out of time)", ms: 0 });
        continue;
      }
      timeout = Math.min(timeout, left);
    }

    if (announce) {
      announce({
        id: proxy.id,
        label: proxy.label,
        index: index + 1,
        total: attempts.length,
        timeout,
        seconds: Math.round(timeout / 1000),
      });
    }

    const startedAt = Date.now();
    const result = await attempt(proxy.build(target), timeout, signal);
    const ms = Date.now() - startedAt;

    if (!result.ok) {
      const detail = whyFailed(result, timeout);
      if (result.error === "stopped") stopped = true;
      if (result.status === 403 || result.status === 429 || result.status === 503) forbidden = true;
      if (result.error === "network" && proxy.id !== "direct") dead.add(proxy.id);
      routes.push({ id: proxy.id, label: proxy.label, ok: false, detail, ms });
      if (stopped) break;
      continue;
    }

    if (looksEmpty(result.buffer)) {
      routes.push({ id: proxy.id, label: proxy.label, ok: false, detail: "empty response", ms });
      continue;
    }
    if (proxyErrorPage(result.buffer)) {
      routes.push({ id: proxy.id, label: proxy.label, ok: false, detail: "proxy refused the request", ms });
      continue;
    }

    const bytes = new Uint8Array(result.buffer);
    let kind = "text";
    let text = "";

    if (result.type.includes("pdf") || sniff(bytes).kind === "pdf") {
      kind = "pdf";
    } else {
      let decoded = "";
      try {
        decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      } catch (error) {
        routes.push({ id: proxy.id, label: proxy.label, ok: false, detail: "unreadable bytes", ms });
        continue;
      }
      const shape = sniff(bytes);
      if (shape.kind === "html") kind = "html";
      else if (shape.kind === "json") kind = "json";
      else kind = "text";
      text = decoded;
      if (text.length < 20) {
        routes.push({ id: proxy.id, label: proxy.label, ok: false, detail: "empty page", ms });
        continue;
      }
    }

    if (proxy.id !== "direct") rememberProxy(host, proxy.id);
    routes.push({
      id: proxy.id,
      label: proxy.label,
      ok: true,
      detail: `worked in ${(ms / 1000).toFixed(1)}s`,
      ms,
    });

    return {
      bytes,
      mime: result.type,
      kind,
      text,
      via: proxy.id,
      viaLabel: proxy.label,
      url: target,
      routes,
    };
  }

  if (stopped) {
    const stoppedError = new Error(`Stopped before ${host || target} answered.`);
    stoppedError.code = "stopped";
    stoppedError.stopped = true;
    stoppedError.routes = routes;
    stoppedError.failures = routes.map((route) => `${route.label}: ${route.detail}`);
    throw stoppedError;
  }

  const plain = routes.map((route) => `${route.label} ${route.detail}`).join(", ");
  const error = new Error(
    `Could not load ${host || target}. Tried ${routes.length} route${routes.length === 1 ? "" : "s"}${plain ? `: ${plain}` : ""}.`
  );
  error.code = "fetch-failed";
  error.host = host;
  error.forbidden = forbidden;
  error.routes = routes;
  error.failures = routes.map((route) => `${route.label}: ${route.detail}`);
  throw error;
}
