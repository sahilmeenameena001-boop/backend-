import { generateUniqueSlug, slugify } from './slug.util';

describe('slugify', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Hello World')).toBe('hello-world');
  });

  it('strips accents to readable ASCII', () => {
    expect(slugify('Café Society')).toBe('cafe-society');
    expect(slugify('Añejo Piñata')).toBe('anejo-pinata');
  });

  it('removes punctuation and collapses separators', () => {
    expect(slugify('What?! Is   This___Thing')).toBe('what-is-this-thing');
  });

  it('trims leading and trailing hyphens', () => {
    expect(slugify('  --hello--  ')).toBe('hello');
  });

  it('returns an empty string when no slug characters survive', () => {
    expect(slugify('!!!')).toBe('');
  });

  it('truncates on a word boundary rather than mid-word', () => {
    const result = slugify('the quick brown fox jumps over the lazy dog', 20);

    expect(result.length).toBeLessThanOrEqual(20);
    expect(result).toBe('the-quick-brown-fox');
    expect(result.endsWith('-')).toBe(false);
  });

  it('hard-truncates when no boundary is near the limit', () => {
    const result = slugify('supercalifragilisticexpialidocious', 10);

    expect(result).toBe('supercalif');
  });
});

describe('generateUniqueSlug', () => {
  it('returns the base slug when it is free', async () => {
    const result = await generateUniqueSlug('My Post', () => Promise.resolve(false));

    expect(result).toBe('my-post');
  });

  it('appends a sequential suffix on collision', async () => {
    const taken = new Set(['my-post', 'my-post-2']);

    const result = await generateUniqueSlug('My Post', (candidate) =>
      Promise.resolve(taken.has(candidate)),
    );

    expect(result).toBe('my-post-3');
  });

  it('keeps suffixed slugs within the length limit', async () => {
    const taken = new Set(['abcdefghij']);

    const result = await generateUniqueSlug(
      'abcdefghij',
      (candidate) => Promise.resolve(taken.has(candidate)),
      { maxLength: 10 },
    );

    expect(result.length).toBeLessThanOrEqual(10);
    expect(result).toBe('abcdefgh-2');
  });

  it('falls back to a timestamp suffix instead of looping forever', async () => {
    const result = await generateUniqueSlug('taken', () => Promise.resolve(true), {
      maxAttempts: 3,
    });

    expect(result).toMatch(/^taken-[a-z0-9]+$/);
  });

  it('substitutes a base for input that slugifies to nothing', async () => {
    const result = await generateUniqueSlug('!!!', () => Promise.resolve(false));

    expect(result).toBe('untitled');
  });
});
