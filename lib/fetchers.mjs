/* ------------------------------------------------------------------
   Getting another site's bytes into this page.

   GitHub Pages has no backend, and almost no restaurant sends CORS
   headers, so a plain fetch() usually fails. This module tries the
   address directly first, then a short list of public read-only
   proxies, in order, with a timeout each, and remembers which one
   worked for that host.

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

/** Direct first, then the proxy that worked last time, then the rest. */
export function orderFor(host) {
  const remembered = readMemory()[host];
  const usable = PROXIES.filter((proxy) => !dead.has(proxy.id));
  const head = usable.filter((proxy) => proxy.id === "direct");
  const maybe = usable.filter((proxy) => proxy.id === remembered);
  const rest = usable.filter((proxy) => proxy.id !== "direct" && proxy.id !== remembered);
  return [...head, ...maybe, ...rest];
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

async function attempt(url, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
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
    const aborted = error && error.name === "AbortError";
    return { ok: false, status: 0, error: aborted ? "timed out" : "network" };
  } finally {
    clearTimeout(timer);
  }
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
 * Returns { bytes, mime, kind, text, via, viaLabel, failures, url } or throws.
 *
 * options: { timeout, proxy } — proxy forces one route (used when retrying).
 */
export async function fetchThrough(target, options = {}) {
  const host = hostOf(target);
  const attempts = options.proxy
    ? PROXIES.filter((proxy) => proxy.id === options.proxy)
    : orderFor(host);
  const failures = [];
  let forbidden = false;

  for (const proxy of attempts) {
    const timeout = options.timeout || proxy.timeout || 15000;
    const built = proxy.build(target);
    const result = await attempt(built, timeout);
    if (!result.ok) {
      if (result.status === 403 || result.status === 429 || result.status === 503) forbidden = true;
      if (result.error === "network" && proxy.id !== "direct") dead.add(proxy.id);
      failures.push(`${proxy.label}: ${result.status || result.error || "failed"}`);
      continue;
    }
    if (looksEmpty(result.buffer)) {
      failures.push(`${proxy.label}: empty response`);
      continue;
    }
    if (proxyErrorPage(result.buffer)) {
      failures.push(`${proxy.label}: proxy refused the request`);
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
        failures.push(`${proxy.label}: unreadable bytes`);
        continue;
      }
      const shape = sniff(bytes);
      if (shape.kind === "html") kind = "html";
      else if (shape.kind === "json") kind = "json";
      else kind = "text";
      text = decoded;
      if (text.length < 20) {
        failures.push(`${proxy.label}: empty page`);
        continue;
      }
    }

    if (proxy.id !== "direct") rememberProxy(host, proxy.id);

    return {
      bytes,
      mime: result.type,
      kind,
      text,
      via: proxy.id,
      viaLabel: proxy.label,
      url: target,
      failures,
    };
  }

  const error = new Error(
    `Could not load ${host || target}. Tried ${attempts.length} routes: ${failures.join("; ")}`
  );
  error.code = "fetch-failed";
  error.forbidden = forbidden;
  error.failures = failures;
  throw error;
}
