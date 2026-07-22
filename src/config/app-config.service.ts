import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { parseDurationToSeconds } from '@common/utils/duration.util';

import { type Env } from './env.schema';

/**
 * Typed façade over `ConfigService`.
 *
 * Consumers inject this instead of `ConfigService` so that configuration access is
 * checked by the compiler: there are no string keys to misspell, no `?? fallback`
 * scattered across modules (defaults live in the schema), and no `string | undefined`
 * to narrow at every call site.
 */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private get<K extends keyof Env>(key: K): Env[K] {
    return this.config.get(key, { infer: true });
  }

  // ---- Application ----

  get nodeEnv(): Env['NODE_ENV'] {
    return this.get('NODE_ENV');
  }

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }

  get isDevelopment(): boolean {
    return this.nodeEnv === 'development';
  }

  get isTest(): boolean {
    return this.nodeEnv === 'test';
  }

  get port(): number {
    return this.get('PORT');
  }

  get appName(): string {
    return this.get('APP_NAME');
  }

  get appUrl(): string {
    return this.get('APP_URL');
  }

  get apiPrefix(): string {
    return this.get('API_PREFIX');
  }

  get logLevel(): Env['LOG_LEVEL'] {
    return this.get('LOG_LEVEL');
  }

  // ---- Security ----

  get corsOrigins(): string[] {
    return this.get('CORS_ORIGINS');
  }

  get cookieSecret(): string {
    return this.get('COOKIE_SECRET');
  }

  get throttleTtlSeconds(): number {
    return this.get('THROTTLE_TTL_SECONDS');
  }

  get throttleLimit(): number {
    return this.get('THROTTLE_LIMIT');
  }

  get requestTimeoutMs(): number {
    return this.get('REQUEST_TIMEOUT_MS');
  }

  get bodyLimit(): string {
    return this.get('BODY_LIMIT');
  }

  /**
   * Cookies are only marked `Secure` outside development, otherwise the browser
   * would refuse them over plain-HTTP localhost and local login would silently fail.
   */
  get cookieOptions(): {
    httpOnly: true;
    secure: boolean;
    sameSite: 'strict';
    signed: true;
    path: string;
  } {
    return {
      httpOnly: true,
      secure: !this.isDevelopment,
      sameSite: 'strict',
      signed: true,
      path: '/',
    };
  }

  // ---- Documentation ----

  get swaggerEnabled(): boolean {
    return this.get('SWAGGER_ENABLED');
  }

  get swaggerPath(): string {
    return this.get('SWAGGER_PATH');
  }

  // ---- Database ----

  /** Throws rather than returning a broken URL, so misconfiguration fails at boot. */
  get databaseUrl(): string {
    const url = this.get('DATABASE_URL');

    if (!url) {
      throw new Error(
        'DATABASE_URL is not configured. Copy a Postgres connection string into .env — ' +
          'see .env.example.',
      );
    }

    return url;
  }

  get isDatabaseConfigured(): boolean {
    return Boolean(this.get('DATABASE_URL'));
  }

  get database(): {
    url: string;
    poolMax: number;
    connectTimeoutMs: number;
    statementTimeoutMs: number;
    logQueries: boolean;
  } {
    return {
      url: this.databaseUrl,
      poolMax: this.get('DATABASE_POOL_MAX'),
      connectTimeoutMs: this.get('DATABASE_CONNECT_TIMEOUT_MS'),
      statementTimeoutMs: this.get('DATABASE_STATEMENT_TIMEOUT_MS'),
      // Query logging is opt-in even in development: it is extremely noisy and
      // can echo parameter values into the log.
      logQueries: this.get('DATABASE_LOG_QUERIES'),
    };
  }

  // ---- Seeding ----

  get seedAdmin(): { email: string; password: string | undefined } {
    return { email: this.get('SEED_ADMIN_EMAIL'), password: this.get('SEED_ADMIN_PASSWORD') };
  }

  // ---- Auth ----

  /** `expiresIn` is in seconds, already parsed from the configured duration string. */
  get jwtAccess(): { secret: string; expiresIn: number } {
    return {
      secret: this.requireSecret('JWT_ACCESS_SECRET'),
      expiresIn: parseDurationToSeconds(this.get('JWT_ACCESS_EXPIRES_IN')),
    };
  }

  get jwtRefresh(): { secret: string; expiresIn: number } {
    return {
      secret: this.requireSecret('JWT_REFRESH_SECRET'),
      expiresIn: parseDurationToSeconds(this.get('JWT_REFRESH_EXPIRES_IN')),
    };
  }

  get authTokenTtlMinutes(): number {
    return this.get('AUTH_TOKEN_TTL_MINUTES');
  }

  get requireEmailVerification(): boolean {
    return this.get('AUTH_REQUIRE_EMAIL_VERIFICATION');
  }

  // ---- Health ----

  get healthMemoryHeapBytes(): number {
    return this.get('HEALTH_MEMORY_HEAP_MB') * 1024 * 1024;
  }

  // ---- Cache and scheduling ----

  get redisUrl(): string | undefined {
    return this.get('REDIS_URL');
  }

  get cacheTtlSeconds(): number {
    return this.get('CACHE_TTL_SECONDS');
  }

  get schedulerEnabled(): boolean {
    return this.get('SCHEDULER_ENABLED');
  }

  // ---- n8n ----

  get n8n(): {
    webhookUrl: string | undefined;
    secret: string | undefined;
    timeoutMs: number;
    maxAttempts: number;
    signatureToleranceSeconds: number;
    isConfigured: boolean;
  } {
    const webhookUrl = this.get('N8N_WEBHOOK_URL');
    const secret = this.get('N8N_WEBHOOK_SECRET');

    return {
      webhookUrl,
      secret,
      timeoutMs: this.get('N8N_TIMEOUT_MS'),
      maxAttempts: this.get('N8N_MAX_ATTEMPTS'),
      signatureToleranceSeconds: this.get('N8N_SIGNATURE_TOLERANCE_SECONDS'),
      isConfigured: Boolean(secret),
    };
  }

  /** Throws rather than silently accepting unsigned webhooks. */
  get n8nSecret(): string {
    const secret = this.get('N8N_WEBHOOK_SECRET');

    if (!secret) {
      throw new Error('N8N_WEBHOOK_SECRET is not configured — the n8n integration is disabled.');
    }

    return secret;
  }

  // ---- Mail ----

  get mail(): {
    from: string;
    host: string | undefined;
    port: number;
    user: string | undefined;
    password: string | undefined;
    secure: boolean;
  } {
    return {
      from: this.get('MAIL_FROM'),
      host: this.get('MAIL_HOST'),
      port: this.get('MAIL_PORT'),
      user: this.get('MAIL_USER'),
      password: this.get('MAIL_PASSWORD'),
      secure: this.get('MAIL_SECURE'),
    };
  }

  private requireSecret(key: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET'): string {
    const secret = this.get(key);

    if (!secret) {
      throw new Error(`${key} is not configured`);
    }

    return secret;
  }
}
