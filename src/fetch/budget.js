export const TOTAL_MS = 45000;
export const RESERVE_MS = 2000;
export const MIN_LEAD_MS = 18000;

export function createBudget(nowMs, totalMs = TOTAL_MS) {
  return { startedAt: nowMs, totalMs };
}

export function remaining(budget, nowMs) {
  return Math.max(0, budget.startedAt + budget.totalMs - nowMs);
}

export function elapsed(budget, nowMs) {
  return Math.max(0, nowMs - budget.startedAt);
}

export function attemptTimeout(budget, capMs, nowMs) {
  return Math.max(0, Math.min(capMs, remaining(budget, nowMs) - RESERVE_MS));
}

export function canOpenLink(budget, nowMs) {
  return remaining(budget, nowMs) >= MIN_LEAD_MS;
}
