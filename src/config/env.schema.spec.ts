import { validateEnv } from './env.schema';

const valid = {
  NODE_ENV: 'development',
  COOKIE_SECRET: 'a'.repeat(32),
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

  describe('production hardening', () => {
    const prod = {
      NODE_ENV: 'production',
      COOKIE_SECRET: 'a'.repeat(32),
      APP_URL: 'https://cms.example.com',
      CORS_ORIGINS: 'https://cms.example.com',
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
  });
});
