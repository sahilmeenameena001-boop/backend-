import { calculateReadingStats } from './reading-time.util';

describe('calculateReadingStats', () => {
  it('counts plain words', () => {
    expect(calculateReadingStats('one two three four five').wordCount).toBe(5);
  });

  it('reports zero for empty content', () => {
    expect(calculateReadingStats('')).toEqual({ wordCount: 0, readingTimeMinutes: 0 });
  });

  it('rounds up to a minimum of one minute for short posts', () => {
    expect(calculateReadingStats('a short post').readingTimeMinutes).toBe(1);
  });

  it('scales with length', () => {
    const content = Array.from({ length: 450 }, () => 'word').join(' ');

    expect(calculateReadingStats(content).readingTimeMinutes).toBe(2);
  });

  it('excludes HTML tags from the count', () => {
    expect(calculateReadingStats('<p>hello <strong>world</strong></p>').wordCount).toBe(2);
  });

  it('excludes fenced code blocks, which would badly inflate technical posts', () => {
    const content = 'intro words here\n```ts\nconst a = 1; const b = 2; const c = 3;\n```\noutro';

    expect(calculateReadingStats(content).wordCount).toBe(4);
  });

  it('counts markdown link text but not the URL', () => {
    expect(calculateReadingStats('see [the docs](https://example.com/a/b)').wordCount).toBe(3);
  });

  it('ignores punctuation-only tokens', () => {
    expect(calculateReadingStats('hello --- world !!! ***').wordCount).toBe(2);
  });
});
