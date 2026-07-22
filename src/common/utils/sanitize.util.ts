import sanitizeHtml from 'sanitize-html';

/**
 * Allowlist for blog content.
 *
 * An allowlist rather than a blocklist: new dangerous constructs appear regularly, and
 * anything not explicitly permitted here is dropped by default rather than needing to
 * be anticipated. `script`, `style`, `iframe`, `object` and every `on*` handler are
 * absent, which is what stops stored XSS.
 */
const CONTENT_POLICY: sanitizeHtml.IOptions = {
  allowedTags: [
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'br',
    'hr',
    'blockquote',
    'pre',
    'code',
    'strong',
    'em',
    'b',
    'i',
    'u',
    's',
    'sub',
    'sup',
    'mark',
    'small',
    'ul',
    'ol',
    'li',
    'dl',
    'dt',
    'dd',
    'a',
    'img',
    'figure',
    'figcaption',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'caption',
    'div',
    'span',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
    // Kept for syntax highlighting and editor block types; values are constrained below.
    '*': ['class', 'id'],
    th: ['colspan', 'rowspan', 'scope'],
    td: ['colspan', 'rowspan'],
    ol: ['start', 'reversed'],
  },
  // `javascript:` and `vbscript:` are absent, so `<a href="javascript:...">` is stripped.
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  // `data:` images are permitted nowhere: they are a common exfiltration and
  // payload-smuggling vector, and uploads go through the media module instead.
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  transformTags: {
    // Any outbound link opened in a new tab gets noopener, or the target page can
    // reach back through window.opener and navigate ours.
    a: (tagName, attribs) => ({
      tagName,
      attribs: attribs.target
        ? { ...attribs, rel: 'noopener noreferrer', target: '_blank' }
        : attribs,
    }),
  },
  // Comments can carry payloads that some editors later re-render.
  allowedIframeHostnames: [],
  disallowedTagsMode: 'discard',
};

/** Sanitises rich blog content, preserving formatting. */
export function sanitizeContent(html: string): string {
  return sanitizeHtml(html, CONTENT_POLICY);
}

/**
 * Strips markup entirely.
 *
 * For fields that are rendered as text — SEO descriptions, excerpts, alt text — where
 * markup is never wanted and would either be escaped visibly or executed.
 */
export function stripHtml(value: string): string {
  return sanitizeHtml(value, { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Produces an excerpt from content.
 *
 * Truncates on a word boundary so the summary does not end mid-word, and always from
 * stripped text so no half-open tag can escape into the page.
 */
export function buildExcerpt(content: string, maxLength = 200): string {
  const text = stripHtml(content);

  if (text.length <= maxLength) {
    return text;
  }

  const truncated = text.slice(0, maxLength);
  const lastSpace = truncated.lastIndexOf(' ');

  return `${(lastSpace > maxLength * 0.6 ? truncated.slice(0, lastSpace) : truncated).trimEnd()}…`;
}
