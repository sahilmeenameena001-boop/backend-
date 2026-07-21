/**
 * Environment for end-to-end runs, applied before any module is imported.
 *
 * Set here rather than in a committed `.env.test` so the suite is hermetic: it cannot
 * accidentally pick up a developer's local database URL or secrets.
 */
process.env.NODE_ENV = 'test';
// No PORT: supertest binds an ephemeral socket itself and never reads this value.
process.env.APP_NAME = 'CMS Backend (test)';
process.env.APP_URL = 'http://localhost:3000';
process.env.API_PREFIX = 'api';
process.env.LOG_LEVEL = 'error';
process.env.CORS_ORIGINS = 'http://localhost:3000';
process.env.COOKIE_SECRET = 'test-cookie-secret-value-at-least-32-chars';
process.env.SWAGGER_ENABLED = 'false';
// Structurally valid but never connected to: PrismaService is replaced with a stub
// in the e2e suite, so this only has to satisfy schema validation.
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.DIRECT_URL = 'postgresql://test:test@localhost:5432/test';
// Distinct values: reusing one secret would let an access token be replayed as a
// refresh token, and the suite asserts that separation holds.
process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-characters-long';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-characters-long';
// Generous, so a slow CI machine does not trip the limiter mid-suite.
process.env.THROTTLE_LIMIT = '10000';
