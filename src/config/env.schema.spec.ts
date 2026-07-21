import { validateEnv } from './env.schema';

const valid = {
  NODE_ENV: 'development',
  COOKIE_SECRET: 'a'.repeat(32),
  JWT_ACCESS_SECRET: 'access'.padEnd(32, 'x'),
  JWT_REFRESH_SECRET: 'refresh'.padEnd(32, 'y'),
};

describe('validateEnv', () => {
  it('applies documented defaults', () => {
    const env = validateEnv(valid);

    expect(env.PORT).toBe(3000);
    expect(env.API_PREFIX).toBe('api');
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.THROTTLE_LIMIT).toBe(100);
  });

  it('rejects a cookie secret that is too short to be useful', () => {
    expect(() => validateEnv({ ...valid, COOKIE_SECRET: 'short' })).toThrow(/COOKIE_SECRET/);
  });

  it('reports every invalid variable at once', () => {
    expect(() => validateEnv({ COOKIE_SECRET: 'short', PORT: '99999' })).toThrow(
      /COOKIE_SECRET[\s\S]*PORT|PORT[\s\S]*COOKIE_SECRET/,
    );
  });

  it('coerces numeric strings, since process.env is all strings', () => {
    const env = validateEnv({ ...valid, PORT: '8080' });

    expect(env.PORT).toBe(8080);
  });

  it('parses a comma-separated origin list into an array', () => {
    const env = validateEnv({
      ...valid,
      CORS_ORIGINS: 'https://a.com, https://b.com ,https://c.com',
    });

    expect(env.CORS_ORIGINS).toEqual(['https://a.com', 'https://b.com', 'https://c.com']);
  });

  it('rejects an out-of-range port', () => {
    expect(() => validateEnv({ ...valid, PORT: '70000' })).toThrow(/PORT/);
  });

  it('rejects a malformed JWT duration', () => {
    expect(() => validateEnv({ ...valid, JWT_ACCESS_EXPIRES_IN: 'fifteen minutes' })).toThrow(
      /JWT_ACCESS_EXPIRES_IN/,
    );
  });

  describe('auth secrets', () => {
    it('requires both JWT secrets outside tests', () => {
      const { JWT_ACCESS_SECRET: _a, JWT_REFRESH_SECRET: _b, ...withoutSecrets } = valid;

      expect(() => validateEnv(withoutSecrets)).toThrow(
        /JWT_ACCESS_SECRET[\s\S]*JWT_REFRESH_SECRET/,
      );
    });

    it('rejects reusing one secret for both token types', () => {
      // Sharing the secret would let an access token be presented as a refresh token,
      // defeating rotation entirely.
      const shared = 'shared'.padEnd(32, 'z');

      expect(() =>
        validateEnv({ ...valid, JWT_ACCESS_SECRET: shared, JWT_REFRESH_SECRET: shared }),
      ).toThrow(/must differ/);
    });

    it('rejects a secret that is too short', () => {
      expect(() => validateEnv({ ...valid, JWT_ACCESS_SECRET: 'short' })).toThrow(
        /JWT_ACCESS_SECRET/,
      );
    });

    it('allows tests to omit them, since the suite supplies its own', () => {
      expect(() => validateEnv({ NODE_ENV: 'test', COOKIE_SECRET: 'a'.repeat(32) })).not.toThrow();
    });
  });

  describe('production hardening', () => {
    const prod = {
      NODE_ENV: 'production',
      COOKIE_SECRET: 'a'.repeat(32),
      JWT_ACCESS_SECRET: 'access'.padEnd(32, 'x'),
      JWT_REFRESH_SECRET: 'refresh'.padEnd(32, 'y'),
      APP_URL: 'https://cms.example.com',
      CORS_ORIGINS: 'https://cms.example.com',
      MAIL_HOST: 'smtp.example.com',
    };

    it('accepts a correctly hardened production environment', () => {
      expect(() => validateEnv(prod)).not.toThrow();
    });

    it('rejects wildcard CORS in production', () => {
      expect(() => validateEnv({ ...prod, CORS_ORIGINS: '*' })).toThrow(/wildcard/);
    });

    it('rejects a non-https app URL in production', () => {
      expect(() => validateEnv({ ...prod, APP_URL: 'http://cms.example.com' })).toThrow(/https/);
    });

    it('permits both in development', () => {
      expect(() =>
        validateEnv({ ...valid, CORS_ORIGINS: '*', APP_URL: 'http://localhost:3000' }),
      ).not.toThrow();
    });

    it('requires a mail host in production', () => {
      // Without one, password reset fails silently — users simply never receive the
      // email, and nothing in the API response indicates a problem.
      const { MAIL_HOST: _omitted, ...withoutMail } = prod;

      expect(() => validateEnv(withoutMail)).toThrow(/MAIL_HOST/);
    });

    it('does not require a mail host in development', () => {
      expect(() => validateEnv(valid)).not.toThrow();
    });
  });
});
