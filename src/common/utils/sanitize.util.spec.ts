import { buildExcerpt, sanitizeContent, stripHtml } from './sanitize.util';

describe('sanitizeContent', () => {
  describe('script injection', () => {
    it('removes script tags', () => {
      expect(sanitizeContent('<p>Hi</p><script>alert(1)</script>')).toBe('<p>Hi</p>');
    });

    it('removes inline event handlers', () => {
      const result = sanitizeContent('<p onclick="steal()">Text</p>');

      expect(result).not.toContain('onclick');
      expect(result).toContain('Text');
    });

    it('removes javascript: URLs', () => {
      const result = sanitizeContent('<a href="javascript:alert(1)">Click</a>');

      expect(result).not.toContain('javascript');
    });

    it('removes data: URLs on images, a payload-smuggling vector', () => {
      const result = sanitizeContent('<img src="data:text/html;base64,PHNjcmlwdD4=">');

      expect(result).not.toContain('data:');
    });

    it('removes style tags, which can exfiltrate via CSS selectors', () => {
      expect(sanitizeContent('<style>body{background:url(//evil)}</style><p>x</p>')).toBe(
        '<p>x</p>',
      );
    });

    it('removes iframes', () => {
      expect(sanitizeContent('<iframe src="https://evil.test"></iframe><p>x</p>')).toBe('<p>x</p>');
    });

    it('removes svg, which can carry scripts', () => {
      const result = sanitizeContent('<svg><script>alert(1)</script></svg><p>x</p>');

      expect(result).not.toContain('script');
      expect(result).toContain('<p>x</p>');
    });

    it('handles nested and malformed injection attempts', () => {
      const result = sanitizeContent('<scr<script>ipt>alert(1)</script>');

      expect(result).not.toContain('<script');
    });
  });

  describe('legitimate content', () => {
    it('preserves formatting', () => {
      const html = '<h2>Title</h2><p><strong>Bold</strong> and <em>italic</em></p>';

      expect(sanitizeContent(html)).toBe(html);
    });

    it('preserves lists, tables and code blocks', () => {
      const html = '<ul><li>a</li></ul><pre><code>const x = 1;</code></pre>';

      expect(sanitizeContent(html)).toBe(html);
    });

    it('preserves https links and images', () => {
      const html = '<a href="https://example.com" title="t">link</a>';

      expect(sanitizeContent(html)).toBe(html);
    });

    it('preserves class attributes used for syntax highlighting', () => {
      expect(sanitizeContent('<code class="language-ts">x</code>')).toContain('language-ts');
    });

    it('preserves mailto and tel links', () => {
      expect(sanitizeContent('<a href="mailto:a@b.com">mail</a>')).toContain('mailto:');
      expect(sanitizeContent('<a href="tel:+123">call</a>')).toContain('tel:');
    });
  });

  describe('link hardening', () => {
    it('adds noopener to links opening in a new tab', () => {
      // Without it, the opened page can reach back through window.opener and
      // navigate this one to a phishing page.
      const result = sanitizeContent('<a href="https://x.test" target="_blank">x</a>');

      expect(result).toContain('rel="noopener noreferrer"');
    });

    it('leaves same-tab links alone', () => {
      expect(sanitizeContent('<a href="https://x.test">x</a>')).not.toContain('rel=');
    });
  });

  it('handles empty input', () => {
    expect(sanitizeContent('')).toBe('');
  });
});

describe('stripHtml', () => {
  it('removes all markup', () => {
    expect(stripHtml('<p>Hello <strong>world</strong></p>')).toBe('Hello world');
  });

  it('collapses whitespace', () => {
    expect(stripHtml('<p>a</p>\n\n   <p>b</p>')).toBe('a b');
  });

  it('removes script content entirely rather than exposing its text', () => {
    expect(stripHtml('<script>alert(1)</script>visible')).not.toContain('alert');
  });
});

describe('buildExcerpt', () => {
  it('returns short content unchanged', () => {
    expect(buildExcerpt('Short text')).toBe('Short text');
  });

  it('strips markup', () => {
    expect(buildExcerpt('<p>Hello <b>world</b></p>')).toBe('Hello world');
  });

  it('truncates on a word boundary with an ellipsis', () => {
    const content = Array.from({ length: 100 }, () => 'word').join(' ');
    const excerpt = buildExcerpt(content, 50);

    expect(excerpt.length).toBeLessThanOrEqual(51);
    expect(excerpt.endsWith('…')).toBe(true);
    expect(excerpt).not.toMatch(/wor…$/);
  });

  it('never emits a partial tag', () => {
    const content = `<p>${'a'.repeat(300)}</p>`;

    expect(buildExcerpt(content, 50)).not.toContain('<');
  });
});
