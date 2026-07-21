/**
 * URL-safe slug generation.
 *
 * Unicode is normalised to NFD and combining marks (`\p{M}`) stripped so that accented input
 * ("Café Society") degrades to readable ASCII ("cafe-society") instead of being
 * percent-encoded into noise in the published URL.
 */
export function slugify(input: string, maxLength = 80): string {
  const slug = input
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    // Underscores survive this step so the next one can fold them into hyphens;
    // stripping them here would silently weld words together ("this_thing" -> "thisthing").
    .replace(/[^a-z0-9\s_-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (slug.length <= maxLength) {
    return slug;
  }

  // Truncate on a word boundary so the slug does not end mid-word.
  const truncated = slug.slice(0, maxLength);
  const lastHyphen = truncated.lastIndexOf('-');

  return (lastHyphen > maxLength * 0.6 ? truncated.slice(0, lastHyphen) : truncated).replace(
    /-+$/,
    '',
  );
}

/**
 * Produces a slug that does not collide with `isTaken`.
 *
 * Suffixes are numeric and sequential (`my-post-2`) rather than random, so URLs stay
 * predictable and readable. The caller supplies the uniqueness check because only it
 * knows the scope — a slug may be unique per collection rather than globally.
 */
export async function generateUniqueSlug(
  input: string,
  isTaken: (candidate: string) => Promise<boolean>,
  options: { maxLength?: number; maxAttempts?: number } = {},
): Promise<string> {
  const { maxLength = 80, maxAttempts = 50 } = options;
  const base = slugify(input, maxLength) || 'untitled';

  if (!(await isTaken(base))) {
    return base;
  }

  for (let suffix = 2; suffix <= maxAttempts; suffix += 1) {
    const tail = `-${suffix}`;
    const candidate = `${base.slice(0, maxLength - tail.length).replace(/-+$/, '')}${tail}`;

    if (!(await isTaken(candidate))) {
      return candidate;
    }
  }

  // Pathological contention only. A timestamp suffix is guaranteed to terminate
  // rather than looping indefinitely against the database.
  return `${base.slice(0, maxLength - 14).replace(/-+$/, '')}-${Date.now().toString(36)}`;
}
