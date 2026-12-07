export const MEMORY_KEY = 'mango-menu-routes-v1';
export const TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function readMemory(storage) {
  try {
    const raw = storage.getItem(MEMORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function pickRoute(memory, host, nowMs) {
  const entry = memory && memory[host];
  if (!entry) return { route: null, corsBlocked: false };
  if (typeof entry.expiresAt === 'number' && entry.expiresAt <= nowMs) {
    return { route: null, corsBlocked: false };
  }
  return { route: entry.route ?? null, corsBlocked: Boolean(entry.corsBlocked) };
}

export function remember(memory, host, patch, nowMs) {
  const base = { ...(memory && memory[host] ? memory[host] : {}), ...patch };
  return { ...memory, [host]: { ...base, seenAt: nowMs, expiresAt: nowMs + TTL_MS } };
}
