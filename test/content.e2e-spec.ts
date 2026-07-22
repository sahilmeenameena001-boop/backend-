import './setup-env';

import { type Server } from 'node:http';

import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { Permissions, ROLE_DEFINITIONS } from '@common/constants/permission.constant';
import { AppModule } from '@/app.module';
import { configureApp } from '@/bootstrap/configure-app';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

/**
 * Access control over the content endpoints.
 *
 * Prisma is stubbed to return empty result sets: the assertions here are about who is
 * allowed to reach a handler, which is decided by the guards before any query runs.
 * Query behaviour is covered by the service-level tests.
 */
describe('Content endpoints (e2e)', () => {
  let app: INestApplication;
  let jwt: JwtService;

  const api = () => request(app.getHttpServer() as Server);

  const emptyDelegate = {
    count: () => Promise.resolve(0),
    findMany: () => Promise.resolve([]),
    findFirst: () => Promise.resolve(null),
    findUnique: () => Promise.resolve(null),
  };

  const prismaStub = {
    onModuleInit: () => Promise.resolve(),
    onModuleDestroy: () => Promise.resolve(),
    isHealthy: () => Promise.resolve(true),
    $connect: () => Promise.resolve(),
    $disconnect: () => Promise.resolve(),
    blog: emptyDelegate,
    category: emptyDelegate,
    tag: emptyDelegate,
    media: emptyDelegate,
    db: {
      user: { findUnique: () => Promise.resolve({ status: 'ACTIVE', passwordChangedAt: null }) },
      category: emptyDelegate,
      tag: emptyDelegate,
      media: emptyDelegate,
    },
  };

  /** Issues a token carrying exactly the permissions of a named system role. */
  const tokenForRole = (role: keyof typeof ROLE_DEFINITIONS) =>
    jwt.sign(
      {
        sub: `user-${role}`,
        email: `${role.toLowerCase()}@example.com`,
        roles: [role],
        permissions: ROLE_DEFINITIONS[role].permissions,
      },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 900 },
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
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

  describe('public surface', () => {
    it.each([
      '/api/v1/categories',
      '/api/v1/categories/tree',
      '/api/v1/tags',
      '/api/v1/tags/popular',
      '/api/v1/blogs/public',
    ])('%s is reachable without a token', async (path) => {
      await api().get(path).expect(200);
    });

    it('does not expose the dashboard blog list publicly', async () => {
      await api().get('/api/v1/blogs').expect(401);
    });

    it('does not expose the media library publicly', async () => {
      await api().get('/api/v1/media').expect(401);
    });
  });

  describe('role-based access', () => {
    it('lets an AUTHOR create a blog', async () => {
      // Stubbed create is not reached — a 401/403 here would mean the guard rejected.
      const res = await api()
        .post('/api/v1/blogs')
        .set('Authorization', `Bearer ${tokenForRole('AUTHOR')}`)
        .send({ title: 'Test', content: 'Body text' });

      expect([201, 500]).toContain(res.status);
      expect(res.status).not.toBe(403);
    });

    it('does not let an AUTHOR publish', async () => {
      // Authors write; publishing is a review step they do not hold.
      const res = await api()
        .post('/api/v1/blogs/11111111-1111-4111-8111-111111111111/publish')
        .set('Authorization', `Bearer ${tokenForRole('AUTHOR')}`)
        .expect(403);

      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });

    it('lets an EDITOR publish', async () => {
      const res = await api()
        .post('/api/v1/blogs/11111111-1111-4111-8111-111111111111/publish')
        .set('Authorization', `Bearer ${tokenForRole('EDITOR')}`);

      expect(res.status).not.toBe(403);
    });

    it('does not let an EDITOR manage users', async () => {
      await api()
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${tokenForRole('EDITOR')}`)
        .expect(403);
    });

    it('keeps a VIEWER read-only', async () => {
      await api()
        .post('/api/v1/categories')
        .set('Authorization', `Bearer ${tokenForRole('VIEWER')}`)
        .send({ name: 'Nope' })
        .expect(403);
    });
  });

  describe('purge is restricted to super administrators', () => {
    const purgePath = '/api/v1/blogs/11111111-1111-4111-8111-111111111111/purge';

    it('refuses an ADMIN', async () => {
      // Deliberate: a compromised admin account must not be able to erase content
      // permanently. ADMIN holds everything except the destructive permissions.
      expect(ROLE_DEFINITIONS.ADMIN.permissions).not.toContain(Permissions.BLOG_PURGE);

      await api()
        .delete(purgePath)
        .set('Authorization', `Bearer ${tokenForRole('ADMIN')}`)
        .expect(403);
    });

    it('allows a SUPER_ADMIN', async () => {
      const res = await api()
        .delete(purgePath)
        .set('Authorization', `Bearer ${tokenForRole('SUPER_ADMIN')}`);

      expect(res.status).not.toBe(403);
    });
  });

  describe('input validation', () => {
    it('rejects a blog with no title or content', async () => {
      const res = await api()
        .post('/api/v1/blogs')
        .set('Authorization', `Bearer ${tokenForRole('EDITOR')}`)
        .send({})
        .expect(400);

      const fields = JSON.stringify(res.body.error.details);
      expect(fields).toContain('title');
      expect(fields).toContain('content');
    });

    it('rejects an attempt to set status directly, bypassing the state machine', async () => {
      const res = await api()
        .post('/api/v1/blogs')
        .set('Authorization', `Bearer ${tokenForRole('EDITOR')}`)
        .send({ title: 'T', content: 'C', status: 'PUBLISHED' })
        .expect(400);

      expect(JSON.stringify(res.body.error.details)).toContain('status');
    });

    it('rejects an unsortable column on the blog list', async () => {
      await api()
        .get('/api/v1/blogs?sortBy=password')
        .set('Authorization', `Bearer ${tokenForRole('EDITOR')}`)
        .expect(400);
    });

    it('rejects more than 20 tags', async () => {
      const res = await api()
        .post('/api/v1/blogs')
        .set('Authorization', `Bearer ${tokenForRole('EDITOR')}`)
        .send({ title: 'T', content: 'C', tags: Array.from({ length: 25 }, (_, i) => `t${i}`) })
        .expect(400);

      expect(JSON.stringify(res.body.error.details)).toContain('tags');
    });

    it('rejects a non-UUID category id', async () => {
      await api()
        .post('/api/v1/blogs')
        .set('Authorization', `Bearer ${tokenForRole('EDITOR')}`)
        .send({ title: 'T', content: 'C', categoryId: 'not-a-uuid' })
        .expect(400);
    });
  });
});
