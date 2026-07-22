# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Multi-stage build.
#
# The final image carries only production dependencies and compiled output — no
# TypeScript sources, no dev tooling, no build cache. That is both smaller to ship
# and a smaller attack surface: a compiler and a test runner in a production image
# are tools an intruder would otherwise find waiting for them.
# ---------------------------------------------------------------------------

FROM node:22-alpine AS base
# libc6-compat: several native modules (sharp, argon2) are built against glibc and
# need the compatibility shim on Alpine's musl.
RUN apk add --no-cache libc6-compat
WORKDIR /app


# ---- Dependencies -------------------------------------------------------
FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
# `npm ci` installs exactly the lockfile, so a build is reproducible and cannot
# silently pick up a newer transitive dependency.
RUN npm ci --ignore-scripts && npx prisma generate


# ---- Build ---------------------------------------------------------------
FROM base AS build
COPY package.json package-lock.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/src/infrastructure/prisma/generated ./src/infrastructure/prisma/generated
COPY tsconfig*.json nest-cli.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY src ./src
RUN npm run build


# ---- Production dependencies --------------------------------------------
FROM base AS prod-deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci --omit=dev --ignore-scripts && npx prisma generate && npm cache clean --force


# ---- Runtime -------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production

# Runs as an unprivileged user. A container process running as root shares the host
# kernel, so a container escape starts from root rather than from nobody.
RUN addgroup -g 1001 -S nodejs && adduser -u 1001 -S nestjs -G nodejs

COPY --from=prod-deps --chown=nestjs:nodejs /app/node_modules ./node_modules
COPY --from=build --chown=nestjs:nodejs /app/dist ./dist
COPY --chown=nestjs:nodejs package.json ./
COPY --chown=nestjs:nodejs prisma ./prisma
COPY --chown=nestjs:nodejs prisma.config.ts ./

# Local-storage uploads live here. Mount a volume over it, or switch to the S3
# adapter, before running more than one replica.
RUN mkdir -p /app/uploads && chown -R nestjs:nodejs /app/uploads

USER nestjs
EXPOSE 3000

# Uses the liveness probe, which deliberately does not check the database — a
# database outage should not cause the orchestrator to restart every container.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Exec form, so the process receives SIGTERM directly and Nest's shutdown hooks can
# drain in-flight requests. Wrapped in a shell it would be PID 1's child and never
# see the signal.
CMD ["node", "dist/main.js"]
