import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { AppConfigService } from '@config/app-config.service';

import { PrismaClient } from './generated/client';
import { softDeleteExtension } from './soft-delete.extension';

/**
 * Log configuration as an explicitly typed tuple.
 *
 * The literal types matter: Prisma derives the `$on` event union from
 * `Options['log']`, so a widened `{ emit: string; level: string }[]` would leave
 * every event handler typed `never`.
 */
const PRISMA_LOG: [
  { emit: 'event'; level: 'query' },
  { emit: 'event'; level: 'warn' },
  { emit: 'event'; level: 'error' },
] = [
  { emit: 'event', level: 'query' },
  { emit: 'event', level: 'warn' },
  { emit: 'event', level: 'error' },
];

/**
 * Options for the client *class*. Note that `PrismaClient` is exported both as a
 * class (whose first generic is this options object) and as a type alias (whose
 * first generic is the log-level union) — they are not interchangeable.
 */
type PrismaServiceOptions = { adapter: PrismaPg; log: typeof PRISMA_LOG };

function extend(client: PrismaClient<'query' | 'warn' | 'error'>) {
  return client.$extends(softDeleteExtension);
}

/** The soft-delete-aware client type, derived without instantiating a client. */
export type ExtendedPrismaClient = ReturnType<typeof extend>;

/**
 * Owns the database connection and its lifecycle.
 *
 * Two access paths are exposed deliberately:
 *
 *   * `prisma.db` — the extended client. Soft-deleted rows are invisible. This is what
 *     application code uses.
 *   * `prisma` itself — the raw client, for `$transaction`, `$queryRaw`, migrations
 *     and the deliberate hard-delete helpers below.
 *
 * Making the distinction explicit at the call site is the point: reaching past the
 * soft-delete filter should look different from ordinary querying, so it shows up in
 * review rather than hiding behind an identical-looking call.
 *
 * Restoring a soft-deleted row and hard-deleting one both go through the raw client
 * in the owning feature module (`prisma.blog.update({ data: { deletedAt: null } })`),
 * where the operation is fully typed. A generic helper here would trade that typing
 * for nothing.
 */
@Injectable()
export class PrismaService
  extends PrismaClient<PrismaServiceOptions>
  implements OnModuleInit, OnModuleDestroy
{
  /** Soft-delete-aware client. Application code should use this. */
  readonly db: ExtendedPrismaClient;

  private readonly logQueries: boolean;

  constructor(
    config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {
    const database = config.database;

    super({
      // Prisma 7 connects through an explicit driver adapter. Using node-postgres
      // directly also gives real pool control, which the pooled Supabase/Neon
      // connection needs — an unbounded pool exhausts the provider's connection cap.
      adapter: new PrismaPg({
        connectionString: database.url,
        max: database.poolMax,
        connectionTimeoutMillis: database.connectTimeoutMs,
        // A runaway query holding a pooled connection open is a slow outage; bound it.
        statement_timeout: database.statementTimeoutMs,
        application_name: 'cms-backend',
      }),
      // All three levels are declared unconditionally so the client's event types are
      // a fixed union rather than something inferred from a runtime branch. Whether
      // query events are actually *forwarded* is the conditional part, below.
      log: PRISMA_LOG,
    });

    this.logQueries = database.logQueries;
    this.db = extend(this);
  }

  async onModuleInit(): Promise<void> {
    this.registerLogForwarding();

    await this.$connect();
    this.logger.info('Database connection established', { context: 'PrismaService' });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    this.logger.info('Database connection closed', { context: 'PrismaService' });
  }

  /** Cheap round trip used by the readiness probe. */
  async isHealthy(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch (error) {
      this.logger.error('Database health check failed', {
        context: 'PrismaService',
        error: error instanceof Error ? error.message : String(error),
      });

      return false;
    }
  }

  private registerLogForwarding(): void {
    // Database warnings and errors belong in the application log with the same
    // correlation ID as the request that caused them, not on stdout in another format.
    this.$on('warn', (event) => {
      this.logger.warn(event.message, { context: 'Prisma' });
    });

    this.$on('error', (event) => {
      this.logger.error(event.message, { context: 'Prisma' });
    });

    if (!this.logQueries) {
      return;
    }

    // Opt-in only. Query logs are voluminous and `params` contains bound values,
    // which for a login query means the submitted password reaches the log.
    this.$on('query', (event) => {
      this.logger.debug('Query executed', {
        context: 'Prisma',
        query: event.query,
        durationMs: event.duration,
      });
    });
  }
}
