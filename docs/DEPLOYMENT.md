# Deployment & Operations

## Before the first deploy

### 1. Generate secrets

Three independent random values. Never reuse one for another, and never commit them.

```bash
openssl rand -base64 48   # COOKIE_SECRET
openssl rand -base64 48   # JWT_ACCESS_SECRET
openssl rand -base64 48   # JWT_REFRESH_SECRET
```

The application refuses to boot if `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are equal —
sharing them would let an access token be replayed as a refresh token, defeating rotation.

### 2. Database

Two connection strings, for two different jobs:

| Variable       | Connection                | Why                                                                                                                                           |
| -------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` | Pooled (transaction mode) | Application traffic. Needs `?pgbouncer=true&connection_limit=1`, because a transaction pooler cannot support prepared statements.             |
| `DIRECT_URL`   | Direct or session mode    | Migrations only. `prisma migrate` takes advisory locks and runs multi-statement DDL in one session; a transaction pooler silently drops both. |

If a password contains `@ : / ? # &`, percent-encode it (`@` → `%40`) or the URL will not parse.

### 3. Apply migrations and seed

```bash
npm run db:migrate:deploy
npm run db:seed
```

The seed is idempotent and safe to run on every release. It never rewrites an existing
administrator's password. On a fresh database it generates a strong super-admin password
and prints it **once** — capture it then, or it is unrecoverable and you will need to use
the password-reset flow.

## Environment reference

Every variable is validated at boot by `src/config/env.schema.ts`. A missing or malformed
value fails startup with a message naming the variable, rather than surfacing later as an
undefined at the first request that touches it.

Production additionally requires: HTTPS `APP_URL`, no wildcard in `CORS_ORIGINS`, and a
`MAIL_HOST` — without the last, password reset fails silently and users simply never receive
the email.

## Optional dependencies

Both degrade rather than failing:

| Absent               | Effect                                                                                                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REDIS_URL`          | Cache falls back to an in-process map. Correct for a single instance; **not shared between replicas**, so set it before scaling out.                                                               |
| `MAIL_HOST`          | Email is written to the log instead of being sent. Fine locally, rejected in production.                                                                                                           |
| `N8N_WEBHOOK_SECRET` | The integration is disabled. Inbound webhooks are **refused**, not waved through — an endpoint that accepts unsigned callbacks because a secret is missing is worse than one that is switched off. |

## Health probes

| Endpoint            | Checks                                     | Use for                              |
| ------------------- | ------------------------------------------ | ------------------------------------ |
| `/api/health`       | Nothing — only that the process can answer | Liveness / restart decisions         |
| `/api/health/ready` | Database, cache, heap                      | Readiness / load-balancer membership |

Liveness deliberately checks no dependency and no resource threshold. A failing liveness
probe kills the container, and neither a database outage nor a moment of memory pressure is
fixed by a restart — checking them there converts a recoverable incident into a restart loop
across every replica. Both belong on readiness, which drains an instance without killing it.

Responses use Terminus' documented shape, not the API's envelope, so orchestrators can parse
them.

## Scaling out

The application is stateless apart from two things:

1. **Local media storage.** `LocalStorageAdapter` writes to disk, so each replica would hold
   a different subset of files. Mount shared storage, or implement `StorageAdapter` against
   S3 — the interface exists so this needs no changes at any call site.
2. **The in-process cache**, if `REDIS_URL` is unset. Invalidation on one replica does not
   reach the others.

The scheduled publisher is safe on every replica: it is a single `updateMany` filtered on
`status = SCHEDULED`, so concurrent runs race harmlessly and the loser updates nothing. Set
`SCHEDULER_ENABLED=false` to pin it to one node anyway.

## Zero-downtime deploys

`app.enableShutdownHooks()` is on and the Docker `CMD` uses exec form, so the process
receives `SIGTERM` directly and drains in-flight requests. Ensure the orchestrator's
termination grace period exceeds `REQUEST_TIMEOUT_MS` (default 30s), or long requests are
severed mid-response.

Migrations run **before** the new image is rolled out. Keep them backward compatible for one
release — during a rolling deploy both versions run at once, so a migration that drops a
column the old version still reads will break the old pods.

## Security checklist

- [ ] Three distinct secrets generated, none committed
- [ ] `CORS_ORIGINS` lists exact origins, no wildcard
- [ ] `APP_URL` uses HTTPS, so cookies are issued `Secure`
- [ ] TLS terminated in front of the app; `trust proxy` is set to one hop
- [ ] `SWAGGER_ENABLED=false` in production unless the docs are deliberately public
- [ ] `DATABASE_LOG_QUERIES=false` — query logs echo bound parameters, including passwords
- [ ] Database credentials scoped to this database only
- [ ] The seeded super-admin password rotated after first sign-in
- [ ] Backups configured and a restore actually tested

## Incident notes

**Every response carries `x-request-id`.** A user reporting a failure needs only to quote it;
the same value appears on every log line for that request and on the audit entry it produced.

**Refresh token reuse is logged at `warn` with `family` and `userId`.** It means a token was
replayed — the family is revoked automatically, but it is worth alerting on, since it is a
credible signal of theft.

**Failed sign-ins are written to `activity_logs` with action `LOGIN_FAILED`,** including the
IP, whether or not the account exists.
