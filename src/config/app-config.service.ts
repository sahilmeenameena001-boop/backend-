import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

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

  get jwtAccess(): { secret: string; expiresIn: string } {
    return {
      secret: this.requireSecret('JWT_ACCESS_SECRET'),
      expiresIn: this.get('JWT_ACCESS_EXPIRES_IN'),
    };
  }

  get jwtRefresh(): { secret: string; expiresIn: string } {
    return {
      secret: this.requireSecret('JWT_REFRESH_SECRET'),
      expiresIn: this.get('JWT_REFRESH_EXPIRES_IN'),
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
