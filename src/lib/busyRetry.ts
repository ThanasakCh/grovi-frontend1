// One automatic retry when the server says the password check is busy for a moment.
//
// /auth/login and /auth/register share a small number of password-hashing slots on the server. When none frees up
// in time the server answers 503 with `Retry-After: <seconds>` (the header is exposed to the browser by CORS). The
// sign-in pages then wait that long (at most BUSY_RETRY_MAX_SECONDS), say "กำลังลองใหม่…", and send the same request
// once more; a second refusal is shown to the user as before. Any other answer (429 limiter, wrong password, a 503
// without a readable Retry-After such as a proxy's) is never retried.

/** The longest wait before the automatic retry, in seconds (a longer Retry-After is shortened to this). */
export const BUSY_RETRY_MAX_SECONDS = 10;

function headerValue(headers: unknown, name: string): string | null {
  if (!headers || typeof headers !== "object") return null;
  const h = headers as { get?: (n: string) => unknown } & Record<string, unknown>;
  let v: unknown = typeof h.get === "function" ? h.get(name) : undefined;
  if (v == null) v = h[name] ?? h[name.toLowerCase()];
  if (v == null) {
    const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
    if (key) v = h[key];
  }
  if (typeof v === "number") return String(v);
  return typeof v === "string" ? v : null;
}

/**
 * Seconds to wait before retrying a failed sign-in/registration request, or null when it must not be retried.
 * Only a 503 with a usable Retry-After (delay seconds, or an HTTP date) qualifies; the wait is 1..10 seconds.
 */
export function busyRetryDelaySeconds(error: unknown, now: number = Date.now()): number | null {
  const res = (error as { response?: { status?: unknown; headers?: unknown } } | null | undefined)?.response;
  if (!res || res.status !== 503) return null;
  const raw = headerValue(res.headers, "Retry-After")?.trim();
  if (!raw) return null;
  let seconds: number;
  if (/^\d+$/.test(raw)) {
    seconds = Number(raw);
  } else {
    const at = Date.parse(raw);
    if (Number.isNaN(at)) return null;
    seconds = Math.ceil((at - now) / 1000);
  }
  if (!Number.isFinite(seconds)) return null;
  return Math.min(BUSY_RETRY_MAX_SECONDS, Math.max(1, seconds));
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Run `request`; when it fails with a busy 503 (see busyRetryDelaySeconds), call `onRetry(seconds)`, wait, and run it
 * exactly once more. The second result (success or failure) is final.
 */
export async function withOneBusyRetry<T>(
  request: () => Promise<T>,
  onRetry?: (seconds: number) => void,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): Promise<T> {
  try {
    return await request();
  } catch (error) {
    const seconds = busyRetryDelaySeconds(error);
    if (seconds === null) throw error;
    onRetry?.(seconds);
    await sleep(seconds * 1000);
    return await request();
  }
}
