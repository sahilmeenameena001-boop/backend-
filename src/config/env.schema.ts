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

    // ---- Database (consumed from Phase 2 onward) ----
    DATABASE_URL: z.url().optional(),

    // ---- Auth (consumed from Phase 3 onward) ----
    JWT_ACCESS_SECRET: z.string().min(32).optional(),
    JWT_ACCESS_EXPIRES_IN: duration.default('15m'),
    JWT_REFRESH_SECRET: z.string().min(32).optional(),
    JWT_REFRESH_EXPIRES_IN: duration.default('7d'),
  })
  .superRefine((env, ctx) => {
    // Defaults that are convenient in development are dangerous in production,
    // so production carries stricter requirements than the base schema.
    if (env.NODE_ENV !== 'production') {
      return;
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
