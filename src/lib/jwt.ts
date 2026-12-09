/**
 * The `sub` claim (user id) of a JWT, read from its payload WITHOUT verifying the signature, or null when the
 * value is not a JWT with a subject. Accepts a bare token or an `Authorization` header value ("Bearer <jwt>").
 *
 * Only for telling two signed-in users apart in this browser (another tab signed in someone else, a refreshed
 * token belongs to another user): the server still checks every token it receives.
 */
export function jwtSubject(token: string | null | undefined): string | null {
  if (typeof token !== "string" || !token) return null;
  const raw = token.replace(/^Bearer\s+/i, "").trim();
  const parts = raw.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    let b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const json = decodeURIComponent(Array.from(bin, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`).join(""));
    const payload: unknown = JSON.parse(json);
    if (!payload || typeof payload !== "object") return null;
    const sub = (payload as { sub?: unknown }).sub;
    if (typeof sub === "string") return sub || null;
    if (typeof sub === "number" && Number.isFinite(sub)) return String(sub);
    return null;
  } catch {
    return null;
  }
}
