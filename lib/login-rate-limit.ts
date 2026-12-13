import { getKernel } from "./kernel";

export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_MS = 5 * 60 * 1000;
export const LOGIN_BLOCK_MS = 15 * 60 * 1000;

interface LoginRateLimitState {
  failures: number;
  windowStartedAt: number;
  blockedUntil: number;
}

const LOGIN_RATE_LIMIT_KEY = "web-login-rate-limit";

function state(now: number): LoginRateLimitState {
  const kernel = getKernel();
  const current = kernel.peekState<LoginRateLimitState>(LOGIN_RATE_LIMIT_KEY);
  if (
    !current ||
    (current.blockedUntil <= now && now - current.windowStartedAt >= LOGIN_FAILURE_WINDOW_MS)
  ) {
    const next: LoginRateLimitState = {
      failures: 0,
      windowStartedAt: now,
      blockedUntil: 0,
    };
    kernel.setState(LOGIN_RATE_LIMIT_KEY, next);
    return next;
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
  getKernel().deleteState(LOGIN_RATE_LIMIT_KEY);
}
