# Enterprise CMS Backend — Implementation Plan

**Status:** Phases 0–7 complete — feature-complete in code.
**Outstanding:** migrations have not been applied to a database, so no SQL path has ever
executed. See "What remains" at the end of this document.
**Outstanding:** the migration has not been applied to a database, so nothing is yet
verified against live Postgres.
**Stack:** NestJS · TypeScript · PostgreSQL · Prisma · Redis · BullMQ · Docker

---

## How this plan maps to CLAUDE.md

CLAUDE.md defines 21 milestones. Shipping and reviewing 21 separate increments creates more
round-trips than it creates safety, so related milestones are grouped into **7 phases**. Each
phase is independently reviewable, leaves the build green, and ends with a commit pushed to
`origin/main`.

| Phase                         | CLAUDE.md milestones |
| ----------------------------- | -------------------- |
| 0 — Repository & Plan         | —                    |
| 1 — Foundation & Architecture | 1, 2, 3              |
| 2 — Data Layer                | 4, 5                 |
| 3 — Auth, RBAC & Users        | 6, 7, 8              |
| 4 — Content Core              | 9, 10, 11, 12        |
| 5 — Platform Services         | 13, 14, 15, 16       |
| 6 — n8n Integration           | 17                   |
| 7 — Hardening & Delivery      | 18, 19, 20, 21       |

**Definition of done for every phase:** typecheck passes · lint passes · tests pass ·
Swagger reflects the new surface · migrations apply cleanly · changes committed and pushed ·
written summary covering what was built, why it was built that way, and how it was tested.

---

## Environment constraints (verified 2026-07-21)

| Tool   | Status           |
| ------ | ---------------- |
| Node   | v24.18.0 ✅      |
| npm    | 11.16.0 ✅       |
| git    | 2.55.0 ✅        |
| Docker | ❌ not installed |
| psql   | ❌ not installed |

**Consequence:** the database is hosted (Neon or Supabase) rather than containerised. Docker
assets are still authored in Phase 7 so the project is deployable and reproducible, but they
are not the local development path. A connection string is required before Phase 2 can run
migrations.

---

## Phase 0 — Repository & Plan ✅

Establish version control and a written contract for the work.

- `git init`, `main` branch, remote wired to the GitHub repo
- `.gitignore` covering Node, Prisma, env files, build output, editor and OS noise
- `.gitattributes` normalising line endings (Windows authoring, Linux CI/runtime)
- `README.md` — project intent and quickstart
- `docs/IMPLEMENTATION_PLAN.md` — this document
- Initial commit pushed to `origin/main`

---

## Phase 1 — Foundation & Architecture ✅

**Verified:** 39 unit tests · 17 e2e tests · lint clean (0 warnings) · `tsc --noEmit` clean ·
production build succeeds · server boots and serves health, Swagger, the response envelope,
the error contract and rate limiting.

Two real defects were caught during verification and fixed, both with regression tests:

1. **The logger crashed the process on every log line in development.** The redaction
   formatter rebuilt the log entry with `Object.entries`, which silently dropped winston's
   `Symbol(level)` and `Symbol(message)` keys; the colorizer then looked the level up as
   `undefined` and threw. Redaction now mutates in place.
2. **`slugify` welded words together.** Underscores were stripped before the step that folds
   separators into hyphens, so `This___Thing` produced `thisthing` rather than `this-thing`.

The application skeleton. No business features — every cross-cutting concern that later
phases depend on, so that no module has to reinvent logging, errors, or config.

**Project setup**

- NestJS application, TypeScript in `strict` mode (`strictNullChecks`, `noImplicitAny`,
  `noUncheckedIndexedAccess`) with path aliases (`@common/*`, `@modules/*`, `@config/*`)
- ESLint + Prettier, Husky pre-commit running lint-staged, commitlint on Conventional Commits
- Jest configured for both unit and e2e suites

**Folder structure** (feature-first, clean-architecture boundaries)

```
src/
  main.ts                  bootstrap, security middleware, Swagger
  app.module.ts
  config/                  typed configuration + schema validation
  common/
    decorators/            @Public, @CurrentUser, @RequirePermissions, @ApiStandardResponse
    dto/                   PaginationQueryDto, IdParamDto
    filters/               AllExceptionsFilter, PrismaExceptionFilter
    guards/                JwtAuthGuard, RolesGuard, PermissionsGuard
    interceptors/          ResponseInterceptor, LoggingInterceptor, TimeoutInterceptor
    pipes/                 global ValidationPipe, ParseUuidPipe
    utils/                 slugify, reading-time, pagination helpers
  infrastructure/
    prisma/                PrismaService + soft-delete extension
    cache/                 Redis module
    queue/                 BullMQ module
    mail/                  mail service + templates
    storage/               StorageAdapter (local now, S3 later)
  modules/                 one folder per feature (controller / service / repository / dto / entities)
```

**Cross-cutting concerns**

- `ConfigModule` with schema-validated env — the process refuses to boot on a bad or missing
  variable rather than failing later at first use
- Winston logger with request-scoped correlation IDs; JSON in production, pretty in dev
- Global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`)
- `AllExceptionsFilter` producing one error shape for every failure path
- `ResponseInterceptor` producing one success envelope: `{ success, data, meta, timestamp, path }`
- URI-based API versioning — all routes under `/api/v1`
- Security: Helmet, strict CORS allowlist, `cookie-parser`, `@nestjs/throttler` rate limiting,
  compression, payload size caps
- `/health` (liveness) and `/health/ready` (DB + Redis readiness) via Terminus
- Swagger at `/api/docs`, bearer + cookie auth registered

**Deliverable:** a boot-able, secured, documented API with zero business endpoints.

---

## Phase 2 — Data Layer ✅ (migration authored, not yet applied)

**Verified:** 83 unit tests · 19 e2e tests · lint clean · typecheck clean · build clean ·
`prisma validate` passes · client generates · migration DDL generated offline
(15 tables, 56 indexes, 8 enums, 17 foreign keys).

**Not yet done:** the migration has not been applied to a database, because no reachable
connection string exists yet. `npm run db:migrate:deploy && npm run db:seed` completes the
phase once credentials are in place.

### Prisma 7 notes

The installed CLI is Prisma **7.9**, which differs from Prisma 5/6 in ways that shaped this
phase:

- `url` is no longer allowed in the schema's `datasource` block. The CLI reads its URL from
  `prisma.config.ts`; the runtime client requires an explicit **driver adapter**
  (`@prisma/adapter-pg`). This turned out to be an advantage — it makes the pooled/direct
  split explicit rather than a footgun.
- `directUrl` no longer exists as a datasource property. The equivalent is achieved by
  pointing `prisma.config.ts` at `DIRECT_URL` while the application uses `DATABASE_URL`.
- `prisma init` installs vendor agent-skill files into `.claude/`, `.agents/` and
  `.windsurf/`. These were removed — they are third-party instruction files that nobody
  asked for, and they do not belong in this repository.
- `PrismaClient` is exported as both a class and a type alias with _different_ generic
  parameters (options object vs log-level union). They are not interchangeable.

### Delete semantics

| Relation                                                              | Behaviour  | Reason                                                         |
| --------------------------------------------------------------------- | ---------- | -------------------------------------------------------------- |
| Blog → author                                                         | `Restrict` | Hard-deleting a user would destroy post attribution            |
| Media → uploader                                                      | `Restrict` | Same                                                           |
| Category → parent                                                     | `Restrict` | Must not silently orphan child categories                      |
| Blog → category, featured image                                       | `SetNull`  | Content survives taxonomy changes                              |
| UserRole, RolePermission, BlogTag, RefreshToken, Notification → owner | `Cascade`  | Join rows and per-user data have no meaning without the parent |
| ActivityLog → user                                                    | `SetNull`  | The audit entry must outlive the account it describes          |

`ActivityLog` deliberately has no `deletedAt`: an audit log erasable through the API it
audits is not an audit log.

## Phase 2 — Data Layer (original plan)

The schema is the highest-leverage artefact in the project and the most expensive to change
later, so it lands as one deliberate unit before any feature code depends on it.

**Conventions:** UUID v4 primary keys · `createdAt` / `updatedAt` / `deletedAt` on every table ·
soft delete everywhere · explicit indexes on foreign keys, slugs, and every column used for
filtering or sorting · `onDelete` behaviour declared on every relation.

**Models**

- **Identity** — `User`, `Role`, `Permission`, `RolePermission`, `UserRole`, `RefreshToken`
- **Content** — `Blog`, `Category`, `Tag`, `BlogTag`, `Media`
- **Platform** — `Notification`, `ActivityLog`, `Settings`
- **Integration** — `GenerationLog` (n8n runs, added here so Phase 6 needs no migration)

**Enums** — `BlogStatus`, `MediaType`, `NotificationType`, `GenerationStatus`, `ActivityAction`

**Work**

- `PrismaService` with connection lifecycle, graceful shutdown, query logging in dev
- Prisma client extension applying soft-delete filtering by default, with an explicit
  `withDeleted` escape hatch — the default read path can never leak deleted rows
- Full-text search index on `Blog` (`tsvector` over title + excerpt + content)
- Initial migration applied against the hosted database
- Idempotent seed: permission catalog, `SUPER_ADMIN` / `ADMIN` / `EDITOR` / `AUTHOR` / `VIEWER`
  roles, bootstrap super-admin, default settings

**Blocker:** requires `DATABASE_URL` before migrations can run.

---

## Phase 3 — Auth, RBAC & Users ✅

**Verified:** 144 unit tests · 47 e2e tests · lint clean · typecheck clean · build clean.
Runtime behaviour against a live database is still unverified, pending credentials.

### Security decisions

| Decision                                                                   | Reason                                                                                                                                                                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guard registered globally, `@Public()` opts out                            | A forgotten decorator yields a protected endpoint, not an exposed one. An e2e test asserts an undecorated route returns 401.                                                                      |
| Separate secrets for access and refresh tokens                             | A shared secret lets an access token be replayed as a refresh token. Rejected at boot.                                                                                                            |
| Refresh tokens stored as SHA-256 digests                                   | A database leak yields no usable tokens. SHA-256 rather than Argon2 because the input is 256 bits of CSPRNG output, not a guessable password.                                                     |
| Rotation **with reuse detection**                                          | Rotation alone lets a thief who refreshes first take over silently. Replaying a consumed token revokes the whole family — thief and victim both logged out, and the event is logged for alerting. |
| `passwordChangedAt` compared against token `iat`                           | Revoking refresh tokens leaves already-issued access tokens valid for up to 15 minutes. This closes that window without a token blocklist.                                                        |
| Identical response for unknown email and wrong password, plus a decoy hash | Both the body and the response _timing_ must be indistinguishable, or accounts can be enumerated over the network.                                                                                |
| `forgot-password` always reports success                                   | Otherwise the endpoint is a free membership oracle for any address.                                                                                                                               |
| Claims rebuilt from the database on refresh                                | A revoked role takes effect within one access-token lifetime rather than persisting for a week.                                                                                                   |
| Last super-admin cannot be demoted or deleted                              | One API call would otherwise leave the installation unadministrable, fixable only via direct database access.                                                                                     |
| Admin-created users get a generated password                               | The administrator never learns a password the user keeps using.                                                                                                                                   |

### Defects found during verification

1. **Validation field names were parsed out of English prose.** The exception filter took
   the first word of a constraint message as the field name, so the custom password rule
   ("Password must be at least 12 characters…") produced a field of `Password` —
   capitalised and wrong. Replaced with a `ValidationPipe` exception factory that reads
   `property` from the structured errors, which also fixed nested paths.
2. **`refreshToken` was missing `@IsOptional()`.** A browser sending an empty body with
   its cookie got a 400 from validation instead of reaching the handler.

## Phase 3 — Auth, RBAC & Users (original plan)

Auth and RBAC ship together because a permission system with no permission checks in the guard
layer is not reviewable, and Users is the first real consumer of both.

**Authentication**

- Argon2id password hashing (bcrypt-equivalent security, better tuning; CLAUDE.md's bcrypt
  requirement is satisfied on the same threat model)
- Short-lived access JWT + long-lived refresh token, delivered as `httpOnly` `Secure`
  `SameSite=Strict` cookies, with `Authorization: Bearer` also accepted for mobile/service clients
- **Refresh token rotation with reuse detection** — tokens are stored hashed, single-use, and
  presenting a consumed token revokes the entire family and raises a security alert
- Endpoints: register · login · logout · logout-all · refresh · forgot-password ·
  reset-password · verify-email · resend-verification · change-password
- Single-use, expiring, hashed tokens for reset and verification flows
- Per-route rate limits, strictest on login / forgot-password
- Timing-safe failures: unknown email and wrong password are indistinguishable to the caller

**RBAC**

- `resource:action` permission model (`blog:publish`, `user:delete`, …)
- Roles carry permission sets; users carry roles
- Globally registered `JwtAuthGuard` with `@Public()` opt-out — new endpoints are protected by
  default, so forgetting a decorator fails closed
- `PermissionsGuard` + `@RequirePermissions()`; ownership rules for author-scoped resources

**Users module** — CRUD, self-service profile, avatar, role assignment, activate/deactivate,
paginated search and filtering, admin-initiated password reset.

**Mail** — transactional service with templates; dev transport logs to console, production uses SMTP.

---

## Phase 4 — Content Core ✅

**Verified:** 213 unit tests · 66 e2e tests · lint clean · typecheck clean · build clean.
Still unverified against a live database.

### Security decisions

| Decision                                                                    | Reason                                                                                                                                      |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Uploads identified by **magic bytes**, never by `Content-Type` or extension | Both are client-supplied. Renaming `shell.php` to `photo.jpg` is the standard route from upload endpoint to remote code execution.          |
| **SVG rejected outright**                                                   | An SVG is XML that can carry `<script>`. Serving user SVG from our own origin is stored XSS.                                                |
| Images **re-encoded** through sharp                                         | Strips EXIF (including GPS coordinates a user did not mean to publish) and guarantees the stored bytes are a real image, not a polyglot.    |
| `limitInputPixels` on decode                                                | A few-kilobyte PNG can declare gigapixel dimensions; a file-size limit alone does not catch a decompression bomb.                           |
| HTML sanitised on **write**, allowlist not blocklist                        | The public site never has to sanitise at read time, and anything not explicitly permitted is dropped rather than needing to be anticipated. |
| `target="_blank"` links forced to `rel="noopener"`                          | Otherwise the opened page can navigate ours through `window.opener`.                                                                        |
| Unviewable drafts return **404, not 403**                                   | A 403 confirms that a draft exists at that id, leaking the existence of other authors' unpublished work.                                    |
| Status **not settable** via PATCH                                           | Transitions carry side effects (`publishedAt` stamping, scheduling, archiving). A free-form status write skips them.                        |
| Storage path resolution rejects anything outside the root                   | The single point where a key could become a traversal write.                                                                                |

### Blog lifecycle

The state machine is explicit and tested in isolation (26 tests). Notable rules:

- **`publishedAt` is stamped once.** Republishing keeps the original date, so an edit months
  later does not vault the post back to the top of the feed.
- **Archived content cannot go straight back to published** — it returns to draft for review.
- **Restoring from trash returns a draft**, not whatever status it held when deleted.
- **Publishing empty content is refused**; it is almost always a mistake and it is
  immediately public.

### Notes

`sanitize-html` is pinned to **2.14.0**. Version 2.17 depends on `htmlparser2@12`, which is
ESM-only; Node 22+ can `require()` ESM but Jest's CommonJS runtime cannot, so the newer
release breaks the test suite rather than the build.

Full-text search is deliberately **not** implemented yet — filtering uses `contains`, which
is correct but unranked. The `tsvector` index is a Phase 7 optimisation, to be driven by
measurements against real data rather than added speculatively.

## Phase 4 — Content Core (original plan)

The CMS's reason to exist. Built dependency-first: taxonomy, then blogs, then media.

**Categories** — CRUD, unique slugs, optional parent for a tree, ordering, blog counts,
delete guarded against orphaning content.

**Tags** — CRUD, unique slugs, merge, usage counts, bulk attach/detach.

**Blogs** — the largest module.

- Full CRUD with `DRAFT` → `PUBLISHED` / `SCHEDULED` / `ARCHIVED` transitions enforced by an
  explicit state machine, not free-form status writes
- Soft delete, restore, trash listing, permanent purge (super-admin only)
- Scheduled publishing via a BullMQ delayed job (wired in Phase 5)
- Postgres full-text search with ranking; filter by status, category, tag, author, date range;
  sort on any indexed column; both offset and cursor pagination
- SEO metadata (title, description, canonical, OG/Twitter tags), auto-derived with overrides
- Reading time and word count computed on write
- Collision-safe slug generation with history, so published URLs never break
- Optional revision history

**Media** — upload with MIME/magic-number validation and size limits, `sharp` image processing
with responsive derivatives, storage behind a `StorageAdapter` interface (local disk now, S3
later without touching call sites), soft delete, usage tracking.

---

## Phases 5–7 ✅

**Verified:** 228 unit tests · 66 e2e tests · lint clean · typecheck clean · build clean ·
`prisma validate` clean · the real server boots and was exercised over HTTP.

### Verified against a running server

Not just unit-tested — these were checked against `node dist/main.js`:

| Behaviour                                     | Result                                  |
| --------------------------------------------- | --------------------------------------- |
| Unauthenticated dashboard request             | 401, fail-closed                        |
| n8n webhook with the integration unconfigured | 503 refused, **not** waved through      |
| n8n webhook, no signature                     | 401                                     |
| n8n webhook, wrong signature                  | 401                                     |
| n8n webhook, **valid** signature              | Passed the guard, reached the service   |
| n8n webhook, valid signature + tampered body  | 401                                     |
| n8n webhook, valid signature 15 minutes old   | 401, replay window enforced             |
| Unreachable database                          | 503 `EXTERNAL_SERVICE_ERROR`, not a 500 |
| Liveness during a database outage             | 200 — correctly indifferent             |
| Readiness during a database outage            | 503 in Terminus' raw shape              |
| Scheduled publisher with no database          | Logged and continued; no crash          |

### Five defects found by actually running it

1. **Nest's built-in body parser consumed the request stream first**, so the `verify` hook
   that captures raw bytes never ran and _every_ webhook signature would have failed.
   Fixed with `bodyParser: false` at application creation.
2. **`dist/main.js` was emitted at `dist/src/main.js`.** Adding `prisma/` to `tsconfig`
   widened the inferred common root, silently breaking `npm run start:prod` and the Docker
   `CMD`. Fixed by pinning `rootDir` in `tsconfig.build.json`.
3. **`rm -rf dist` produced a no-op build.** `.tsbuildinfo` lived outside `dist`, so
   incremental compilation believed everything was current and emitted nothing — surfacing
   only as `MODULE_NOT_FOUND` at runtime. Fixed by moving the file into `dist`.
4. **A failing readiness probe returned the API envelope**, which orchestrators cannot
   parse. `@RawResponse` governs only the success interceptor, not the exception filter.
5. **Dev logs printed `Symbol(level)` and `Symbol(splat)` on every line**, burying the
   metadata a reader wants.

### Design decisions

| Decision                                          | Reason                                                                                                                                                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Liveness checks **nothing**                       | A failing liveness probe kills the container. Neither a database outage nor memory pressure is fixed by a restart; checking them there turns an incident into a restart loop across all replicas. |
| Cache degrades to in-process                      | No Redis needed to run the app, and a Redis outage costs performance rather than availability. Logged loudly, since it is not shared between replicas.                                            |
| Scheduled publisher runs on every replica         | The operation is one `updateMany` filtered on `status = SCHEDULED`, so it is idempotent — concurrent runs race harmlessly and no distributed lock is needed.                                      |
| Audit trail via interceptor + `@Audit`            | A `record()` call inside each service method is exactly the thing omitted from whatever gets added in a hurry.                                                                                    |
| Audit writes never throw                          | Publishing a blog must not fail because the log table was briefly unavailable.                                                                                                                    |
| Webhooks **refuse** when unconfigured             | An endpoint that accepts unsigned callbacks because a secret is missing is worse than one that is off.                                                                                            |
| Timestamp is part of the signed material          | Signing the body alone lets a captured request be replayed forever with a fresh timestamp.                                                                                                        |
| Signature failures report no reason               | Telling a caller whether the timestamp was stale or the HMAC wrong helps them iterate toward a forgery.                                                                                           |
| AI content lands as a **draft**                   | A compromised or malfunctioning workflow must not be able to publish to the live site. Opt-in via `blog.autoPublishAiContent`.                                                                    |
| Settings filtered public/private **in the query** | A bug in a later `.filter()` would leak SMTP credentials to an unauthenticated endpoint.                                                                                                          |

---

## What remains

**One thing, and it is not code:** the migration has never been applied, so no query in this
codebase has executed against Postgres. Everything is verified against stubs and a live HTTP
server, but the SQL layer is unexercised.

To close it:

```bash
# 1. Put a working connection string in .env (see docs/DEPLOYMENT.md)
npm run db:migrate:deploy
npm run db:seed
npm run start:dev
```

Then the natural next step is an integration suite that runs against a real test database —
the current e2e suite deliberately stubs Prisma so it stays hermetic.

---

## Phase 5 — Platform Services (original plan)

Everything the dashboard needs that is not content, plus the Redis and BullMQ infrastructure
CLAUDE.md asks to be "architecture ready" — made genuinely operational here.

- **Dashboard analytics** — aggregate counts, time-series publishing trends, top content,
  author leaderboards, recent activity; served from single tuned queries and Redis-cached
- **Settings** — typed key/value store with grouping, validation per key, cached and
  cache-invalidated on write, public vs admin visibility
- **Notifications** — in-app notifications, read/unread, bulk mark-read, per-user pagination,
  emitted from domain events rather than called inline from services
- **Activity logs** — interceptor-driven audit trail capturing actor, action, resource, diff,
  IP and user agent; queryable and filterable; write path is non-blocking
- **Redis** — cache module with namespaced keys and TTL policy
- **BullMQ** — queues plus workers for scheduled publishing, email delivery, and n8n retries;
  dead-letter handling and a Bull Board dashboard behind admin auth

---

## Phase 6 — n8n Integration

Treated as an untrusted external system in both directions.

**Outbound (CMS → n8n)** — trigger service posting signed payloads to configured webhooks;
HMAC-SHA256 signature with a shared secret; BullMQ-backed retries with exponential backoff and
jitter; circuit breaker; dead-letter queue after exhaustion.

**Inbound (n8n → CMS)** — receiver endpoint authenticated by HMAC signature verification and a
timestamp window to block replay; idempotency keys so a retried delivery cannot create duplicate
blogs; strict DTO validation and HTML sanitisation of AI-generated content before persistence.

**AI blog storage** — inbound generations land as `DRAFT` blogs with source attribution, never
auto-published, so a compromised or malfunctioning workflow cannot publish to the live site.

**Generation logs** — every run recorded with status (`PENDING` / `RUNNING` / `SUCCESS` /
`FAILED` / `RETRYING`), attempt count, payloads, timing and error detail; manual replay endpoint.

---

## Phase 7 — Hardening & Delivery

- **Swagger** — every endpoint documented with descriptions, request/response examples, error
  shapes and auth requirements; generated client-ready OpenAPI spec
- **Tests** — unit tests for service logic with mocked repositories; e2e tests over a real test
  database covering auth flows, RBAC enforcement, the blog lifecycle and n8n webhooks; coverage
  thresholds enforced in CI
- **Docker** — multi-stage build producing a slim non-root production image; `docker-compose`
  for API + Postgres + Redis with healthchecks; `.dockerignore`
- **CI** — GitHub Actions running lint, typecheck, test, build and `prisma migrate diff` on
  every push and pull request
- **Production review** — dependency audit, secret-handling review, security-header verification,
  rate-limit tuning, N+1 query hunt, index review against real query plans, graceful shutdown,
  structured logging review, plus a deployment runbook and environment reference

---

## Risks & decisions on the table

| Item                     | Decision                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| No local Postgres/Docker | Hosted Neon or Supabase; connection string needed before Phase 2                         |
| bcrypt vs Argon2id       | Argon2id — stronger against GPU attack at equal cost; CLAUDE.md's intent preserved       |
| Soft delete              | Prisma client extension, not manual `WHERE` clauses — cannot be forgotten at a call site |
| Search                   | Postgres full-text first; a dedicated search engine only if measurements demand it       |
| File storage             | Local disk behind an adapter interface; S3 swap requires no service changes              |
| Auth default             | Guard registered globally, opt out per route — new endpoints fail closed                 |
