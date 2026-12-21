/**
 * Edge-compatible constant-time string comparison (no node:crypto).
 *
 * Compares UTF-8 bytes and always iterates over the longer input so timing
 * does not reveal a matching prefix or the secret's length. An empty string
 * never compares equal to anything (including another empty string), so an
 * unset/blank configured token cannot be matched by a blank header.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}
