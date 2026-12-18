/**
 * A short, secret-free description of a failure for the console: HTTP status or error code for a request, name and
 * a cut-down message for anything else. Use it for every caught error that is logged (review FE-2).
 * Never log a raw AxiosError: its `config.data` holds the request body (a typed password on sign-in or
 * registration) and `config.headers` the bearer token.
 */
export function errorSummary(error: unknown): string {
  const e = error as
    | { response?: { status?: unknown }; code?: unknown; name?: unknown; message?: unknown; config?: unknown; request?: unknown }
    | null
    | undefined;
  const status = e?.response?.status;
  if (typeof status === "number") return `HTTP ${status}`;
  if (typeof e?.code === "string" && e.code) return e.code;
  // Not a request error (no config/request/response that could carry a body or a token): a short message helps
  // debugging. Query strings are cut (a URL in the message may carry a key); 160 characters at most.
  const isRequestError = Boolean(e && (e.config !== undefined || e.request !== undefined || e.response !== undefined));
  const message =
    !isRequestError && typeof e?.message === "string"
      ? e.message.replace(/\?\S*/g, "?…").replace(/\s+/g, " ").trim().slice(0, 160)
      : "";
  const name = typeof e?.name === "string" && e.name ? e.name : "";
  if (typeof e?.code === "number") return `${name || "error"} code ${e.code}${message ? `: ${message}` : ""}`;
  if (name && message) return `${name}: ${message}`;
  if (name) return name;
  if (message) return message;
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
