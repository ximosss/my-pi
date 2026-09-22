export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_MS = 5 * 60 * 1000;
export const LOGIN_BLOCK_MS = 15 * 60 * 1000;

interface LoginRateLimitState {
  failures: number;
  windowStartedAt: number;
  blockedUntil: number;
}

declare global {
  var __piWebLoginRateLimit: LoginRateLimitState | undefined;
}

function state(now: number): LoginRateLimitState {
  const current = globalThis.__piWebLoginRateLimit;
  if (!current || (current.blockedUntil <= now && now - current.windowStartedAt >= LOGIN_FAILURE_WINDOW_MS)) {
    return globalThis.__piWebLoginRateLimit = {
      failures: 0,
      windowStartedAt: now,
      blockedUntil: 0,
    };
  }
  return current;
}

/**
 * A single global bucket is intentional. Pi Web is a single-user application,
 * and proxy IP headers are attacker-controlled unless every deployment has a
 * separately configured trusted-proxy list.
 */
export function loginRetryAfterSeconds(now = Date.now()): number {
  const current = state(now);
  return current.blockedUntil > now
    ? Math.max(1, Math.ceil((current.blockedUntil - now) / 1000))
    : 0;
}

export function recordFailedLogin(now = Date.now()): number {
  const current = state(now);
  if (current.blockedUntil > now) return loginRetryAfterSeconds(now);
  current.failures += 1;
  if (current.failures >= LOGIN_FAILURE_LIMIT) {
    current.blockedUntil = now + LOGIN_BLOCK_MS;
    return loginRetryAfterSeconds(now);
  }
  return 0;
}

export function clearLoginFailures(): void {
  delete globalThis.__piWebLoginRateLimit;
}
