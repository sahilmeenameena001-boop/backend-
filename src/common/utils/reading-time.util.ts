/** Average adult reading speed for online prose; the figure the publishing industry uses. */
const WORDS_PER_MINUTE = 225;

export interface ReadingStats {
  wordCount: number;
  /** Whole minutes, minimum 1 — "0 min read" is never a useful thing to show. */
  readingTimeMinutes: number;
}

/**
 * Computes word count and reading time from blog content.
 *
 * HTML tags, code blocks and markdown syntax are removed first: counting `<div>`
 * as a word inflates the estimate badly on technical posts, which are exactly the
 * posts where the estimate matters most.
 */
export function calculateReadingStats(content: string): ReadingStats {
  const text = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_>~-]/g, ' ')
    .replace(/&[a-z]+;/gi, ' ');

  const wordCount = text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

  return {
    wordCount,
    readingTimeMinutes: wordCount === 0 ? 0 : Math.max(1, Math.round(wordCount / WORDS_PER_MINUTE)),
  };
}
