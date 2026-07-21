# Enterprise CMS Backend

Production-grade backend for an internal CMS Dashboard, powering a Next.js admin dashboard, a
public website, a future mobile app, and internal services. Blog content is generated through
**n8n** workflows and stored, reviewed, and published here.

## Stack

| Concern | Choice |
| ------- | ------ |
| Runtime | Node.js 24 · TypeScript (strict) |
| Framework | NestJS |
| Database | PostgreSQL · Prisma ORM |
| Auth | JWT access + rotating refresh tokens, RBAC |
| Cache / Queue | Redis · BullMQ |
| Docs | Swagger / OpenAPI |
| Logging | Winston, structured with correlation IDs |
| Tests | Jest (unit + e2e) |
| Delivery | Docker · docker-compose · GitHub Actions |

## Capabilities

Users, roles and granular permissions · blog lifecycle (draft, scheduled, published, archived,
soft delete, restore) · categories and tags · media uploads with image processing · dashboard
analytics · notifications · audit activity logs · website settings · n8n webhook integration
with signed payloads, retries and generation logs.

## Status

The build runs in seven reviewable phases. See
**[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)** for the full plan, architecture
decisions, and current progress.

| Phase | Scope | Status |
| ----- | ----- | ------ |
| 0 | Repository & plan | ✅ Complete |
| 1 | Foundation & architecture | ⏳ Next |
| 2 | Data layer (Prisma schema, migrations, seed) | Pending |
| 3 | Auth, RBAC & users | Pending |
| 4 | Content core (categories, tags, blogs, media) | Pending |
| 5 | Platform services (dashboard, settings, notifications, logs) | Pending |
| 6 | n8n integration | Pending |
| 7 | Hardening & delivery | Pending |

## Getting started

Setup instructions land with Phase 1, once the application scaffold exists.

Requirements: Node.js 24+, a PostgreSQL 15+ database (hosted or local), and Redis from Phase 5.

## Conventions

- Feature-first modules under `src/modules`, cross-cutting concerns under `src/common`
- No business logic in controllers — controllers validate and delegate
- Every endpoint versioned under `/api/v1` and returned in a standard response envelope
- Every table carries UUID keys, timestamps, and soft deletes
- Conventional Commits
