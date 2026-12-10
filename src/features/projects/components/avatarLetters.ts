/**
 * Letter avatar helpers (users have no picture): the first letter of the name, and a stable tint per user id.
 */

const graphemes = (s: string): string[] => {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: "grapheme" }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) return Array.from(new Seg(undefined, { granularity: "grapheme" }).segment(s), (x) => x.segment);
  // Older engines: keep Thai combining marks (vowels above/below, tone marks) with their consonant.
  const out: string[] = [];
  for (const ch of Array.from(s)) {
    if (out.length && /[ัิ-ฺ็-๎]/.test(ch)) out[out.length - 1] += ch;
    else out.push(ch);
  }
  return out;
};

/** Thai vowels written before their consonant (เ แ โ ใ ไ). */
const LEADING_VOWEL = /^[เ-ไ]$/;

/**
 * The letter shown in the avatar: the first letter of the name, else the username, else the e-mail; upper-cased.
 * A Thai leading vowel keeps its consonant ("เกษม" → "เก"); combining marks stay with their consonant ("ผู้" → "ผู้").
 */
export function avatarInitial(u: { name?: string | null; username?: string | null; email?: string | null } | null | undefined): string {
  for (const raw of [u?.name, u?.username, u?.email]) {
    const g = graphemes((raw ?? "").trim());
    const i = g.findIndex((x) => /[\p{L}\p{N}]/u.test(x));
    if (i < 0) continue;
    let s = g[i];
    if (LEADING_VOWEL.test(s) && g[i + 1] && /\p{L}/u.test(g[i + 1])) s += g[i + 1];
    return s.toLocaleUpperCase();
  }
  return "?";
}

/** Calm tints (Tailwind 100 background, 800/900 text: contrast well over 4.5:1). */
export const AVATAR_TONES = [
  "bg-emerald-100 text-emerald-800",
  "bg-sky-100 text-sky-800",
  "bg-amber-100 text-amber-900",
  "bg-violet-100 text-violet-800",
  "bg-rose-100 text-rose-800",
  "bg-teal-100 text-teal-800",
] as const;

/** Stable tint for a user id (FNV-1a hash). */
export function avatarTone(id: string | number | null | undefined): string {
  const s = String(id ?? "");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return AVATAR_TONES[h % AVATAR_TONES.length];
}
