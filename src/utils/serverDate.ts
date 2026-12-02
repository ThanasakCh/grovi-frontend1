/**
 * Parse a timestamp from the API as a Date.
 *
 * The backend stores UTC (datetime.utcnow) and many endpoints send it without a timezone
 * ("2026-12-02T06:44:25"). `new Date()` reads such a string as *local* time, so Thai users saw
 * times 7 hours behind. A date-time without "Z" or an offset is therefore treated as UTC; values
 * that already carry a timezone, and plain dates ("2026-12-02"), are left as they are.
 */
export function serverDate(value: string | number | Date | null | undefined): Date {
  if (value instanceof Date || typeof value === "number") return new Date(value);
  if (!value) return new Date(NaN);
  const s = String(value).trim();
  const hasTime = /\d{2}:\d{2}/.test(s);
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(s);
  return new Date(hasTime && !hasZone ? s.replace(" ", "T") + "Z" : s);
}
