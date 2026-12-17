/**
 * True only when `url` is an absolute URL on exactly the origin of `base` (scheme + host + port).
 * Used to decide whether the bearer token and cookies may be attached, so a string prefix test is not
 * enough: 'https://api.example.com.evil.tld/x' starts with 'https://api.example.com'.
 * Relative URLs, pmtiles:// and other opaque-origin URLs never match.
 */
export function isSameOrigin(url: string, base: string): boolean {
  try {
    const origin = new URL(base).origin;
    return origin !== "null" && new URL(url).origin === origin;
  } catch {
    return false;
  }
}
