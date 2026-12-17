/**
 * A short, secret-free description of a failed request for the console: HTTP status or error code only.
 * Never log a raw AxiosError: its `config.data` holds the request body (a typed password on sign-in or
 * registration) and `config.headers` the bearer token.
 */
export function errorSummary(error: unknown): string {
  const e = error as { response?: { status?: unknown }; code?: unknown; name?: unknown } | null | undefined;
  const status = e?.response?.status;
  if (typeof status === "number") return `HTTP ${status}`;
  if (typeof e?.code === "string" && e.code) return e.code;
  if (typeof e?.name === "string" && e.name) return e.name;
  return "unknown error";
}
