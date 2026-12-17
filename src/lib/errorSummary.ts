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

/**
 * The server's explanation of a refused request, for the user: `detail` when it is text (400/409 explain the
 * reason: last admin, still owns data, weak password, duplicate), the messages of a 422 validation list, else
 * `fallback`. Never "[object Object]".
 */
export function apiErrorDetail(error: unknown, fallback: string): string {
  const e = error as { response?: { status?: unknown; data?: { detail?: unknown } } } | null | undefined;
  const status = e?.response?.status;
  if (typeof status !== "number" || status < 400 || status >= 500) return fallback;
  const detail = e?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail.trim();
  if (Array.isArray(detail)) {
    const msgs = detail
      .map((d) => (typeof d === "string" ? d : typeof d?.msg === "string" ? d.msg : ""))
      .map((m: string) => m.replace(/^Value error,\s*/i, "").trim())
      .filter(Boolean);
    if (msgs.length) return Array.from(new Set(msgs)).join(" • ");
  }
  return fallback;
}
