import 'dotenv/config';

import { defineConfig } from 'prisma/config';

/**
 * Configuration for the Prisma CLI (migrate, db pull, studio).
 *
 * The CLI deliberately uses `DIRECT_URL` rather than `DATABASE_URL`. Migrations take
 * Postgres advisory locks and run multi-statement DDL within one session; a
 * transaction-mode pooler hands each statement to an arbitrary backend and silently
 * drops those locks, which makes migrations hang or half-apply. The application
 * itself still connects through the pooler — see `PrismaService`.
 *
 * Falls back to `DATABASE_URL` so a single-URL setup (local Postgres, or a provider
 * with no pooler) needs no extra configuration.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'ts-node -r tsconfig-paths/register prisma/seed.ts',
  },
  datasource: {
    url: process.env['DIRECT_URL'] ?? process.env['DATABASE_URL'],
  },
});
