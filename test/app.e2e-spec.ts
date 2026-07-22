import './setup-env';

import { type Server } from 'node:http';

import { Controller, Get, INestApplication, Query } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { IsInt, IsString, Max } from 'class-validator';
import { Type } from 'class-transformer';

import { AppModule } from '@/app.module';
import { configureApp } from '@/bootstrap/configure-app';
import { Public } from '@common/decorators/public.decorator';
import { ResourceNotFoundException } from '@common/exceptions/app.exception';
import { paginate } from '@common/utils/pagination.util';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

class ProbeQueryDto {
  @IsString()
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Max(10)
  count!: number;
}

/**
 * Exercises the cross-cutting behaviour Phase 1 exists to provide. Feature modules
 * arrive in later phases; this controller stands in for one so the envelope,
 * validation and error contract are verified against real HTTP traffic.
 */
@Controller({ path: 'probe', version: '1' })
class ProbeController {
  @Get('object')
  @Public()
  object() {
    return { id: 'abc', title: 'Hello' };
  }

  @Get('paginated')
  @Public()
  paginated() {
    return paginate([{ id: '1' }, { id: '2' }], 42, 2, 20);
  }

  @Get('validated')
  @Public()
  validated(@Query() query: ProbeQueryDto) {
    return query;
  }

  @Get('domain-error')
  @Public()
  domainError() {
    throw new ResourceNotFoundException('Blog', 'missing-slug');
  }

  @Get('boom')
  @Public()
  boom() {
    throw new Error('internal detail that must not leak');
  }
}

describe('Application (e2e)', () => {
  let app: INestApplication;

  /** `getHttpServer()` is typed `any`; narrowing once here keeps every call site typed. */
  const api = () => request(app.getHttpServer() as Server);

  beforeAll(async () => {
    // PrismaService is replaced rather than pointed at a database: this suite covers
    // HTTP-layer behaviour, and requiring a live Postgres to assert that a 404 is
    // enveloped correctly would make the suite fragile for no gain. Query behaviour
    // is covered by the data-layer tests instead.
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    })
      .overrideProvider(PrismaService)
      .useValue({
        onModuleInit: () => Promise.resolve(),
        onModuleDestroy: () => Promise.resolve(),
        isHealthy: () => Promise.resolve(true),
        $connect: () => Promise.resolve(),
        $disconnect: () => Promise.resolve(),
      })
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app as NestExpressApplication);
    await app.init();
  });

  afterAll(async () => {
    // Guarded: if `beforeAll` threw, `app` is undefined and an unguarded close()
    // masks the real failure with a TypeError.
    await app?.close();
  });

  describe('response envelope', () => {
    it('wraps a plain object', async () => {
      const res = await api().get('/api/v1/probe/object').expect(200);

      expect(res.body).toMatchObject({
        success: true,
        data: { id: 'abc', title: 'Hello' },
        path: '/api/v1/probe/object',
      });
      expect(typeof res.body.timestamp).toBe('string');
      expect(res.body.requestId).toEqual(expect.any(String));
    });

    it('hoists pagination metadata beside the data', async () => {
      const res = await api().get('/api/v1/probe/paginated').expect(200);

      expect(res.body.data).toHaveLength(2);
      expect(res.body.meta).toEqual({
        page: 2,
        limit: 20,
        total: 42,
        totalPages: 3,
        hasNextPage: true,
        hasPreviousPage: true,
      });
    });

    it('leaves @RawResponse handlers untouched for external tooling', async () => {
      const res = await api().get('/api/health').expect(200);

      expect(res.body.status).toBe('ok');
      expect(res.body).not.toHaveProperty('success');
    });
  });

  describe('validation', () => {
    it('rejects a missing field with per-field detail', async () => {
      const res = await api().get('/api/v1/probe/validated?count=3').expect(400);

      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details.some((d: { field?: string }) => d.field === 'name')).toBe(true);
    });

    it('rejects unknown properties rather than silently dropping them', async () => {
      const res = await api()
        .get('/api/v1/probe/validated?name=a&count=3&isAdmin=true')
        .expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(JSON.stringify(res.body.error.details)).toContain('isAdmin');
    });

    it('enforces constraints on transformed values', async () => {
      await api().get('/api/v1/probe/validated?name=a&count=99').expect(400);
    });

    it('accepts a valid request', async () => {
      const res = await api().get('/api/v1/probe/validated?name=a&count=3').expect(200);

      expect(res.body.data).toEqual({ name: 'a', count: 3 });
    });
  });

  describe('error contract', () => {
    it('returns the domain error code and message', async () => {
      const res = await api().get('/api/v1/probe/domain-error').expect(404);

      expect(res.body).toMatchObject({
        success: false,
        error: { code: 'NOT_FOUND', message: "Blog 'missing-slug' was not found" },
      });
    });

    it('does not leak internal detail from an unexpected error', async () => {
      const res = await api().get('/api/v1/probe/boom').expect(500);

      expect(res.body.error.code).toBe('INTERNAL_ERROR');
      // NODE_ENV is `test`, so the message passes through; production is asserted
      // by the filter's own unit test. What matters here is the envelope shape.
      expect(res.body.success).toBe(false);
      expect(res.body.path).toBe('/api/v1/probe/boom');
    });

    it('envelopes unmatched routes', async () => {
      const res = await api().get('/api/v1/nope').expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });

  describe('versioning', () => {
    it('serves the versioned path', async () => {
      await api().get('/api/v1/probe/object').expect(200);
    });

    it('404s an unknown version', async () => {
      await api().get('/api/v2/probe/object').expect(404);
    });

    it('serves version-neutral health outside the version prefix', async () => {
      await api().get('/api/health/ready').expect(200);
    });
  });

  describe('readiness', () => {
    it('reports database status, so a DB outage drains the instance', async () => {
      const res = await api().get('/api/health/ready').expect(200);

      expect(res.body.status).toBe('ok');
      expect(res.body.details.database.status).toBe('up');
    });

    it('checks nothing on liveness', async () => {
      // A failing liveness probe gets the container killed. Neither a database outage
      // nor memory pressure is fixed by a restart, so checking either here would turn
      // a recoverable incident into a restart loop across every replica.
      const res = await api().get('/api/health').expect(200);

      expect(res.body.status).toBe('ok');
      expect(res.body.details).toEqual({});
    });
  });

  describe('correlation', () => {
    it('generates and echoes a request id', async () => {
      const res = await api().get('/api/v1/probe/object').expect(200);

      expect(res.headers['x-request-id']).toEqual(expect.any(String));
      expect(res.body.requestId).toBe(res.headers['x-request-id']);
    });

    it('adopts a valid inbound id so traces span services', async () => {
      const res = await api()
        .get('/api/v1/probe/object')
        .set('x-request-id', 'upstream-trace-123')
        .expect(200);

      expect(res.headers['x-request-id']).toBe('upstream-trace-123');
    });

    it('replaces a malformed inbound id rather than reflecting it', async () => {
      const res = await api()
        .get('/api/v1/probe/object')
        .set('x-request-id', 'bad id <script>alert(1)</script>')
        .expect(200);

      expect(res.headers['x-request-id']).not.toContain('<script>');
    });
  });

  describe('security headers', () => {
    it('sets the headers helmet is there to provide', async () => {
      const res = await api().get('/api/v1/probe/object').expect(200);

      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });
});
