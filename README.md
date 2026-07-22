# Enterprise CMS Backend

Production-grade backend for an internal CMS Dashboard, powering a Next.js admin dashboard, a
public website, a future mobile app, and internal services. Blog content is generated through
**n8n** workflows and stored, reviewed, and published here.

## Stack

| Concern       | Choice                                     |
| ------------- | ------------------------------------------ |
| Runtime       | Node.js 24 · TypeScript (strict)           |
| Framework     | NestJS                                     |
| Database      | PostgreSQL · Prisma ORM                    |
| Auth          | JWT access + rotating refresh tokens, RBAC |
| Cache / Queue | Redis · BullMQ                             |
| Docs          | Swagger / OpenAPI                          |
| Logging       | Winston, structured with correlation IDs   |
| Tests         | Jest (unit + e2e)                          |
| Delivery      | Docker · docker-compose · GitHub Actions   |

## Capabilities

Users, roles and granular permissions · blog lifecycle (draft, scheduled, published, archived,
soft delete, restore) · categories and tags · media uploads with image processing · dashboard
analytics · notifications · audit activity logs · website settings · n8n webhook integration
with signed payloads, retries and generation logs.

## Status

The build runs in seven reviewable phases. See
**[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)** for the full plan, architecture
decisions, and current progress.

| Phase | Scope                                                        | Status                                  |
| ----- | ------------------------------------------------------------ | --------------------------------------- |
| 0     | Repository & plan                                            | ✅ Complete                             |
| 1     | Foundation & architecture                                    | ✅ Complete                             |
| 2     | Data layer (Prisma schema, migrations, seed)                 | ✅ Authored — migration not yet applied |
| 3     | Auth, RBAC & users                                           | ✅ Complete                             |
| 4     | Content core (categories, tags, blogs, media)                | ✅ Complete                             |
| 5     | Platform services (dashboard, settings, notifications, logs) | ✅ Complete                             |
| 6     | n8n integration                                              | ✅ Complete                             |
| 7     | Hardening & delivery (Docker, CI, runbook)                   | ✅ Complete                             |

**Not yet verified against a real database.** Migrations are authored but have never been
applied, so no SQL path has executed. See
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) to finish setup.

## Getting started

Requirements: Node.js 22+, a PostgreSQL 15+ database (hosted or local, required from Phase 2),
and Redis from Phase 5.

```bash
npm install
cp .env.example .env      # fill in COOKIE_SECRET (32+ chars)
npm run start:dev
```

| URL                                      | Purpose           |
| ---------------------------------------- | ----------------- |
| `http://localhost:3000/api/v1`           | API base path     |
| `http://localhost:3000/api/docs`         | Swagger reference |
| `http://localhost:3000/api/health`       | Liveness probe    |
| `http://localhost:3000/api/health/ready` | Readiness probe   |

### Scripts

| Command             | Does                            |
| ------------------- | ------------------------------- |
| `npm run start:dev` | Watch-mode development server   |
| `npm run build`     | Compile to `dist/`              |
| `npm run typecheck` | `tsc --noEmit`                  |
| `npm run lint`      | ESLint, zero warnings tolerated |
| `npm test`          | Unit tests                      |
| `npm run test:e2e`  | End-to-end tests                |
| `npm run verify`    | Typecheck + lint + unit tests   |

### Database

| Command                     | Does                                                           |
| --------------------------- | -------------------------------------------------------------- |
| `npm run db:migrate`        | Create and apply a migration (development)                     |
| `npm run db:migrate:deploy` | Apply pending migrations (production/CI)                       |
| `npm run db:seed`           | Seed permissions, roles, super admin and settings — idempotent |
| `npm run db:studio`         | Browse data in Prisma Studio                                   |
| `npm run db:generate`       | Regenerate the client (runs automatically after install)       |

Two connection strings are used deliberately: `DATABASE_URL` (pooled) for the running
application and `DIRECT_URL` (direct/session) for migrations, which need advisory locks
that a transaction-mode pooler drops. See `.env.example`.

Soft deletes are enforced by a Prisma client extension, so `prisma.db.blog.delete()` sets
`deletedAt` and every read excludes deleted rows unless the caller passes an explicit
`deletedAt` filter.

### Response format

Every endpoint returns the same envelope. Clients branch on `error.code`, which is stable,
never on the message text.

```jsonc
// success
{ "success": true, "data": { }, "meta": { }, "timestamp": "…", "path": "…", "requestId": "…" }

// failure
{ "success": false, "error": { "code": "NOT_FOUND", "message": "…", "details": [] },
  "timestamp": "…", "path": "…", "requestId": "…" }
```

Every response also carries an `x-request-id` header matching `requestId`, so a reported
failure maps to an exact log line.

## Conventions

- Feature-first modules under `src/modules`, cross-cutting concerns under `src/common`
- No business logic in controllers — controllers validate and delegate
- Every endpoint versioned under `/api/v1` and returned in a standard response envelope
- Every table carries UUID keys, timestamps, and soft deletes
- Conventional Commits
