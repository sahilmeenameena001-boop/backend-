import './setup-env';

import { type Server } from 'node:http';

import { Controller, Get, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { Permissions } from '@common/constants/permission.constant';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { RequirePermissions } from '@common/decorators/permissions.decorator';
import { Public } from '@common/decorators/public.decorator';
import { AppModule } from '@/app.module';
import { configureApp } from '@/bootstrap/configure-app';
import { PrismaService } from '@infrastructure/prisma/prisma.service';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

/**
 * Routes that exercise the guard chain.
 *
 * `/guarded/open` carries no decorator at all — it is the load-bearing case for the
 * fail-closed design: an endpoint a developer forgot to think about must still be
 * protected.
 */
@Controller({ path: 'guarded', version: '1' })
class GuardedController {
  @Get('open')
  open() {
    return { reached: true };
  }

  @Get('public')
  @Public()
  publicRoute() {
    return { reached: true };
  }

  @Get('needs-permission')
  @RequirePermissions(Permissions.USER_DELETE)
  needsPermission() {
    return { reached: true };
  }

  @Get('whoami')
  whoami(@CurrentUser() user: AuthenticatedUser) {
    return { id: user.id, roles: user.roles };
  }
}

describe('Authentication and authorisation (e2e)', () => {
  let app: INestApplication;
  let jwt: JwtService;

  const api = () => request(app.getHttpServer() as Server);

  /** Mints an access token directly, so guard behaviour can be tested without a database. */
  const tokenFor = (overrides: Partial<AuthenticatedUser> & { iat?: number } = {}) =>
    jwt.sign(
      {
        sub: overrides.id ?? 'user-1',
        email: overrides.email ?? 'ada@example.com',
        roles: overrides.roles ?? ['EDITOR'],
        permissions: overrides.permissions ?? ['blog:read'],
        ...(overrides.iat ? { iat: overrides.iat } : {}),
      },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 900 },
    );

  const prismaStub = {
    onModuleInit: () => Promise.resolve(),
    onModuleDestroy: () => Promise.resolve(),
    isHealthy: () => Promise.resolve(true),
    $connect: () => Promise.resolve(),
    $disconnect: () => Promise.resolve(),
    db: {
      user: {
        // The guard re-checks status and passwordChangedAt on every request.
        findUnique: () => Promise.resolve({ status: 'ACTIVE', passwordChangedAt: null }),
      },
    },
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [GuardedController],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaStub)
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app as NestExpressApplication);
    await app.init();

    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('fail-closed by default', () => {
    it('rejects an undecorated route when unauthenticated', async () => {
      // The whole point of registering the guard globally: forgetting a decorator
      // yields a protected endpoint, never an open one.
      const res = await api().get('/api/v1/guarded/open').expect(401);

      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('allows the same route with a valid token', async () => {
      await api()
        .get('/api/v1/guarded/open')
        .set('Authorization', `Bearer ${tokenFor()}`)
        .expect(200);
    });

    it('allows a route explicitly marked @Public', async () => {
      await api().get('/api/v1/guarded/public').expect(200);
    });
  });

  describe('token validation', () => {
    it('rejects a malformed token', async () => {
      const res = await api()
        .get('/api/v1/guarded/open')
        .set('Authorization', 'Bearer not-a-jwt')
        .expect(401);

      expect(res.body.error.code).toBe('TOKEN_INVALID');
    });

    it('rejects a token signed with the wrong secret', async () => {
      const forged = jwt.sign(
        { sub: 'user-1', email: 'e@e.com', roles: [], permissions: [] },
        { secret: 'an-entirely-different-secret-32-characters', expiresIn: 900 },
      );

      await api().get('/api/v1/guarded/open').set('Authorization', `Bearer ${forged}`).expect(401);
    });

    it('reports an expired token distinctly, so clients know to refresh', async () => {
      const expired = jwt.sign(
        { sub: 'user-1', email: 'e@e.com', roles: [], permissions: [] },
        { secret: process.env.JWT_ACCESS_SECRET, expiresIn: -10 },
      );

      const res = await api()
        .get('/api/v1/guarded/open')
        .set('Authorization', `Bearer ${expired}`)
        .expect(401);

      expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });

    it('rejects a refresh token presented as an access token', async () => {
      // Separate secrets are what prevent this cross-use.
      const refreshToken = jwt.sign(
        { sub: 'user-1', family: 'f', jti: 'j' },
        { secret: process.env.JWT_REFRESH_SECRET, expiresIn: 900 },
      );

      await api()
        .get('/api/v1/guarded/open')
        .set('Authorization', `Bearer ${refreshToken}`)
        .expect(401);
    });

    it('ignores a bearer header with no token', async () => {
      await api().get('/api/v1/guarded/open').set('Authorization', 'Bearer ').expect(401);
    });
  });

  describe('permission enforcement', () => {
    it('rejects a user without the required permission', async () => {
      const res = await api()
        .get('/api/v1/guarded/needs-permission')
        .set('Authorization', `Bearer ${tokenFor({ permissions: ['blog:read'] })}`)
        .expect(403);

      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });

    it('allows a user holding it', async () => {
      await api()
        .get('/api/v1/guarded/needs-permission')
        .set('Authorization', `Bearer ${tokenFor({ permissions: ['user:delete'] })}`)
        .expect(200);
    });

    it('requires authentication before authorisation', async () => {
      const res = await api().get('/api/v1/guarded/needs-permission').expect(401);

      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('principal', () => {
    it('exposes the authenticated user to handlers', async () => {
      const res = await api()
        .get('/api/v1/guarded/whoami')
        .set('Authorization', `Bearer ${tokenFor({ id: 'user-42', roles: ['ADMIN'] })}`)
        .expect(200);

      expect(res.body.data).toEqual({ id: 'user-42', roles: ['ADMIN'] });
    });

    it('accepts the token from an httpOnly cookie', async () => {
      const res = await api()
        .get('/api/v1/guarded/whoami')
        .set('Cookie', `access_token=${tokenFor({ id: 'cookie-user' })}`)
        .expect(200);

      expect(res.body.data.id).toBe('cookie-user');
    });

    it('prefers the cookie over a bearer header', async () => {
      // A stale header must not override the session the browser actually holds.
      const res = await api()
        .get('/api/v1/guarded/whoami')
        .set('Cookie', `access_token=${tokenFor({ id: 'from-cookie' })}`)
        .set('Authorization', `Bearer ${tokenFor({ id: 'from-header' })}`)
        .expect(200);

      expect(res.body.data.id).toBe('from-cookie');
    });
  });

  describe('password-change invalidation', () => {
    it('rejects an access token minted before the password changed', async () => {
      const changedAt = new Date();
      prismaStub.db.user.findUnique = () =>
        Promise.resolve({ status: 'ACTIVE', passwordChangedAt: changedAt } as never);

      // Issued a minute before the change — revoking refresh tokens alone would leave
      // this working for the rest of its lifetime.
      const stale = tokenFor({ iat: Math.floor(changedAt.getTime() / 1000) - 60 });

      const res = await api()
        .get('/api/v1/guarded/open')
        .set('Authorization', `Bearer ${stale}`)
        .expect(401);

      expect(res.body.error.message).toMatch(/password was changed/i);

      prismaStub.db.user.findUnique = () =>
        Promise.resolve({ status: 'ACTIVE', passwordChangedAt: null });
    });

    it('rejects a token for a deactivated account', async () => {
      prismaStub.db.user.findUnique = () =>
        Promise.resolve({ status: 'SUSPENDED', passwordChangedAt: null });

      const res = await api()
        .get('/api/v1/guarded/open')
        .set('Authorization', `Bearer ${tokenFor()}`)
        .expect(403);

      expect(res.body.error.code).toBe('ACCOUNT_DISABLED');

      prismaStub.db.user.findUnique = () =>
        Promise.resolve({ status: 'ACTIVE', passwordChangedAt: null });
    });
  });

  describe('auth endpoints', () => {
    it('validates the registration payload', async () => {
      const res = await api()
        .post('/api/v1/auth/register')
        .send({ email: 'not-an-email', password: 'short', firstName: '', lastName: 'X' })
        .expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      const fields = JSON.stringify(res.body.error.details);
      expect(fields).toContain('email');
      expect(fields).toContain('password');
    });

    it('enforces the password policy', async () => {
      const res = await api()
        .post('/api/v1/auth/register')
        .send({
          email: 'ada@example.com',
          password: 'alllowercaseletters',
          firstName: 'Ada',
          lastName: 'L',
        })
        .expect(400);

      expect(JSON.stringify(res.body.error.details)).toMatch(/uppercase|digit/i);
    });

    it('rejects unknown properties rather than ignoring them', async () => {
      const res = await api()
        .post('/api/v1/auth/register')
        .send({
          email: 'ada@example.com',
          password: 'Correct-Horse-9',
          firstName: 'Ada',
          lastName: 'L',
          roles: ['SUPER_ADMIN'],
        })
        .expect(400);

      // A client must not be able to grant itself a role at registration.
      expect(JSON.stringify(res.body.error.details)).toContain('roles');
    });

    it('rejects a refresh with no token supplied', async () => {
      const res = await api().post('/api/v1/auth/refresh').send({}).expect(401);

      expect(res.body.error.code).toBe('TOKEN_INVALID');
    });

    it('allows logout without authentication, so a stuck client can clear its session', async () => {
      await api().post('/api/v1/auth/logout').expect(200);
    });

    it('requires authentication for logout-all', async () => {
      await api().post('/api/v1/auth/logout-all').expect(401);
    });
  });

  describe('users endpoints', () => {
    it('requires authentication', async () => {
      await api().get('/api/v1/users').expect(401);
    });

    it('requires user:read to list', async () => {
      const res = await api()
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${tokenFor({ permissions: ['blog:read'] })}`)
        .expect(403);

      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });

    it('validates the id parameter as a UUID', async () => {
      await api()
        .get('/api/v1/users/not-a-uuid')
        .set('Authorization', `Bearer ${tokenFor({ permissions: ['user:read'] })}`)
        .expect(400);
    });

    it('rejects an invalid sort column, which would reach the query builder', async () => {
      await api()
        .get('/api/v1/users?sortBy=password')
        .set('Authorization', `Bearer ${tokenFor({ permissions: ['user:read'] })}`)
        .expect(400);
    });

    it('caps the page size', async () => {
      await api()
        .get('/api/v1/users?limit=5000')
        .set('Authorization', `Bearer ${tokenFor({ permissions: ['user:read'] })}`)
        .expect(400);
    });

    it('does not let a self-service profile update change status', async () => {
      const res = await api()
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${tokenFor()}`)
        .send({ firstName: 'Ada', status: 'ACTIVE' })
        .expect(400);

      expect(JSON.stringify(res.body.error.details)).toContain('status');
    });
  });
});
