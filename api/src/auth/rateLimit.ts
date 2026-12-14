export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export interface LoginLimiter {
  isBlocked(key: string): boolean;
  recordFailure(key: string): void;
  reset(key: string): void;
  size(): number;
}

/**
 * In-memory sliding-window limiter for failed logins. State is per process and is lost on restart,
 * which is acceptable for a single-instance family app.
 */
export function createLoginLimiter(opts: { now?: () => number; max?: number; windowMs?: number; maxKeys?: number } = {}): LoginLimiter {
  const now = opts.now ?? Date.now;
  const max = opts.max ?? LOGIN_MAX_FAILURES;
  const windowMs = opts.windowMs ?? LOGIN_WINDOW_MS;
  const maxKeys = opts.maxKeys ?? 10_000;
  const failures = new Map<string, number[]>();

  const recent = (key: string): number[] => {
    const cutoff = now() - windowMs;
    const list = (failures.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) failures.set(key, list);
    else failures.delete(key);
    return list;
  };

  const prune = () => {
    const cutoff = now() - windowMs;
    for (const [k, list] of failures) {
      if (list[list.length - 1]! <= cutoff) failures.delete(k);
    }
    // Still full of live entries (a spray of distinct usernames): drop the oldest keys; Map keeps insertion order.
    for (const k of failures.keys()) {
      if (failures.size < maxKeys) break;
      failures.delete(k);
    }
  };

  return {
    isBlocked: (key) => recent(key).length >= max,
    recordFailure(key) {
      const list = recent(key);
      if (!failures.has(key) && failures.size >= maxKeys) prune();
      list.push(now());
      failures.set(key, list);
    },
    reset: (key) => void failures.delete(key),
    size: () => failures.size,
  };
}
