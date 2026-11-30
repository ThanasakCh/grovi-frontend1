/**
 * RFC 4122 v4 UUID. `crypto.randomUUID` only exists in secure contexts (HTTPS / localhost) and on
 * iOS ≥ 15.4, so fall back to `crypto.getRandomValues`, and finally to Math.random (never used
 * as a security token — only as an idempotency / local key).
 */
export function uuid(): string {
  const c: Crypto | undefined = typeof globalThis !== "undefined" ? (globalThis.crypto as Crypto | undefined) : undefined;
  try {
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
  } catch {
    /* insecure context */
  }
  const bytes = new Uint8Array(16);
  try {
    if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
    else throw new Error("no getRandomValues");
  } catch {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
