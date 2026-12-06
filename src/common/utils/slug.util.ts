/**
 * Slug utility for URL-friendly resource identifiers
 */

export function slugify(text: string): string {
  if (!text) return '';
  return text
    .toString()
    .toLowerCase()
    .trim()
    .normalize('NFD') // Separate accented characters
    .replace(/[\u0300-\u036f]/g, '') // Remove accents
    .replace(/\s+/g, '-') // Replace spaces with -
    .replace(/[^\w\-]+/g, '') // Remove all non-word chars
    .replace(/\-\-+/g, '-') // Replace multiple - with single -
    .replace(/^-+/, '') // Trim - from start
    .replace(/-+$/, ''); // Trim - from end
}

export async function generateUniqueSlug(
  base: string,
  isUniqueFn: (candidate: string) => Promise<boolean>,
): Promise<string> {
  const initial = slugify(base) || 'exam';
  let candidate = initial;
  let counter = 1;

  while (!(await isUniqueFn(candidate))) {
    candidate = `${initial}-${counter}`;
    counter++;
  }

  return candidate;
}

