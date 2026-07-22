import { z } from 'zod';

/**
 * The single source of truth for every environment variable the process reads.
 *
 * Validation runs once, at boot, before any module is instantiated. A missing or
 * malformed variable therefore crashes the process on startup with an actionable
 * message rather than surfacing as an undefined value at the first request that
 * happens to touch it.
 */

const nodeEnv = z.enum(['development', 'test', 'production']).default('development');

const port = z.coerce.number().int().min(1).max(65535);

/** Accepts `15m`, `7d`, `3600s`, or a bare number of seconds — the formats `ms` supports. */
const duration = z
  .string()
  .regex(/^\d+(ms|s|m|h|d|w|y)?$/, 'must be a duration such as "15m", "7d" or "3600"');

/** Comma-separated origin list: `https://a.com,https://b.com`, or `*` in development. */
const originList = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(z.array(z.string()).min(1, 'at least one origin is required'));

export const envSchema = z
  .object({
    // ---- Application ----
    NODE_ENV: nodeEnv,
    PORT: port.default(3000),
    APP_NAME: z.string().min(1).default('CMS Backend'),
    APP_URL: z.url().default('http://localhost:3000'),
    API_PREFIX: z.string().min(1).default('api'),
    LOG_LEVEL: z.enum(['error', 'warn', 'info', 'http', 'debug', 'verbose']).default('info'),

    // ---- Security ----
    // The default is the parsed (post-transform) value, so it is already a list.
    CORS_ORIGINS: originList.default(['http://localhost:3000']),
    COOKIE_SECRET: z.string().min(32, 'must be at least 32 characters'),
    THROTTLE_TTL_SECONDS: z.coerce.number().int().positive().default(60),
    THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),
    REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
    BODY_LIMIT: z.string().default('1mb'),

    // ---- Documentation ----
    SWAGGER_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    SWAGGER_PATH: z.string().min(1).default('api/docs'),

    // ---- Database ----
    /// Pooled connection used by the running application.
    DATABASE_URL: z.url().optional(),
    /// Direct (session) connection used by `prisma migrate`, which needs advisory
    /// locks that a transaction-mode pooler drops. Optional: with no pooler in play,
    /// the CLI falls back to DATABASE_URL.
    DIRECT_URL: z.url().optional(),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().max(100).default(10),
    DATABASE_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
    DATABASE_LOG_QUERIES: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),

    // ---- Seeding ----
    SEED_ADMIN_EMAIL: z.email().default('admin@example.com'),
    SEED_ADMIN_PASSWORD: z.string().min(12).optional(),

    // ---- Auth ----
    JWT_ACCESS_SECRET: z.string().min(32).optional(),
    JWT_ACCESS_EXPIRES_IN: duration.default('15m'),
    JWT_REFRESH_SECRET: z.string().min(32).optional(),
    JWT_REFRESH_EXPIRES_IN: duration.default('7d'),
    /// Lifetime of the single-use email verification and password reset tokens.
    AUTH_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(60),
    /// Whether registration requires a verified email before login is permitted.
    AUTH_REQUIRE_EMAIL_VERIFICATION: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),

    // ---- Health ----
    /// Heap ceiling for the readiness probe, in MB. Depends on the container's memory
    /// limit, which the application cannot discover, so it is configured rather than
    /// guessed. Deliberately not applied to liveness — see HealthController.
    HEALTH_MEMORY_HEAP_MB: z.coerce.number().int().positive().default(1024),

    // ---- Cache and queue ----
    /// Optional. Without it the cache falls back to an in-process map and queued work
    /// runs inline, which is correct for a single instance but not shared across replicas.
    REDIS_URL: z.string().optional(),
    CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(300),
    /// Runs the due-post publisher in this instance. Disable on all but one replica if
    /// you would rather not rely on the publisher being idempotent.
    SCHEDULER_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),

    // ---- n8n integration ----
    N8N_WEBHOOK_URL: z.url().optional(),
    /// Shared secret for HMAC signing in both directions. Required to use the integration.
    N8N_WEBHOOK_SECRET: z.string().min(32).optional(),
    N8N_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
    N8N_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
    /// How far an inbound signature timestamp may be from now, in seconds. Bounds replay.
    N8N_SIGNATURE_TOLERANCE_SECONDS: z.coerce.number().int().positive().default(300),

    // ---- Mail ----
    MAIL_FROM: z.email().default('no-reply@example.com'),
    MAIL_HOST: z.string().optional(),
    MAIL_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    MAIL_USER: z.string().optional(),
    MAIL_PASSWORD: z.string().optional(),
    MAIL_SECURE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  })
  .superRefine((env, ctx) => {
    // Secrets are mandatory everywhere except tests, which supply their own. Making
    // them optional in the base schema and required here means a developer who forgets
    // to set them gets a boot failure naming the variable, rather than a runtime
    // failure on the first login attempt.
    if (env.NODE_ENV !== 'test') {
      for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required (minimum 32 characters)',
          });
        }
      }

      // Reusing one secret for both token types means an access token can be replayed
      // as a refresh token, defeating rotation entirely.
      if (
        env.JWT_ACCESS_SECRET &&
        env.JWT_REFRESH_SECRET &&
        env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_REFRESH_SECRET'],
          message: 'must differ from JWT_ACCESS_SECRET',
        });
      }
    }

    // Defaults that are convenient in development are dangerous in production,
    // so production carries stricter requirements than the base schema.
    if (env.NODE_ENV !== 'production') {
      return;
    }

    if (!env.MAIL_HOST) {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_HOST'],
        message: 'is required in production — password reset silently breaks without it',
      });
    }

    if (env.CORS_ORIGINS.includes('*')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'wildcard origins are not permitted in production',
      });
    }

    if (!env.APP_URL.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_URL'],
        message: 'must use https in production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * Passed to `ConfigModule.forRoot({ validate })`.
 *
 * Throws a single error listing every invalid variable at once — fixing a broken
 * `.env` should not require restarting the process once per mistake.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);

  if (result.success) {
    return result.data;
  }

  const details = result.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');

  throw new Error(`Invalid environment configuration:\n${details}`);
}
