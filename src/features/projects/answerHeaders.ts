/** `X-Grovi-Truncated: 1` on GET /projects/{id}/points: the server sent only its newest points (a safety cap, 5,000). */
export function isTruncatedAnswer(headers: unknown): boolean {
  const h = headers as { get?: (k: string) => unknown; [k: string]: unknown } | null | undefined;
  const v = typeof h?.get === "function" ? h.get("x-grovi-truncated") : h?.["x-grovi-truncated"];
  return String(v ?? "").trim() === "1";
}
