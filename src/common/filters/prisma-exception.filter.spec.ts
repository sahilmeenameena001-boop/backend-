import { type ArgumentsHost, type ExceptionFilter, HttpStatus } from '@nestjs/common';

import { PrismaExceptionFilter } from './prisma-exception.filter';

interface CapturedResponse {
  status: number;
  body: Record<string, unknown>;
}

function makeHost(captured: Partial<CapturedResponse>): ArgumentsHost {
  const response = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      captured.body = body;
      return this;
    },
  };

  return {
    switchToHttp: () => ({
      getRequest: () => ({ originalUrl: '/api/v1/blogs', method: 'POST' }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
}

/** Stands in for the application-wide filter, so delegation can be asserted. */
class SpyDelegate implements ExceptionFilter {
  calls: unknown[] = [];

  catch(exception: unknown): void {
    this.calls.push(exception);
  }
}

function prismaError(code: string, meta?: Record<string, unknown>) {
  return { code, meta, message: `Prisma error ${code} on table "public"."blogs"` };
}

describe('PrismaExceptionFilter', () => {
  let delegate: SpyDelegate;
  let filter: PrismaExceptionFilter;

  beforeEach(() => {
    delegate = new SpyDelegate();
    filter = new PrismaExceptionFilter(delegate);
  });

  function run(exception: unknown): CapturedResponse {
    const captured: Partial<CapturedResponse> = {};
    filter.catch(exception, makeHost(captured));

    return captured as CapturedResponse;
  }

  describe('delegation', () => {
    it('passes non-Prisma errors to the catch-all filter', () => {
      const error = new Error('something else');

      filter.catch(error, makeHost({}));

      expect(delegate.calls).toEqual([error]);
    });

    it('does not treat an arbitrary object with a code as a Prisma error', () => {
      const error = { code: 'ECONNREFUSED', message: 'connection refused' };

      filter.catch(error, makeHost({}));

      expect(delegate.calls).toEqual([error]);
    });

    it('handles Prisma errors itself', () => {
      run(prismaError('P2002', { target: ['email'] }));

      expect(delegate.calls).toHaveLength(0);
    });
  });

  describe('mapping', () => {
    it('maps a unique violation to 409 with the offending field', () => {
      const { status, body } = run(prismaError('P2002', { target: ['email'] }));

      expect(status).toBe(HttpStatus.CONFLICT);
      expect(body).toMatchObject({
        success: false,
        error: {
          code: 'RESOURCE_ALREADY_EXISTS',
          message: 'A record with this email already exists',
          details: [{ field: 'email', message: 'must be unique' }],
        },
      });
    });

    it('names every column of a composite unique violation', () => {
      const { body } = run(prismaError('P2002', { target: ['resource', 'action'] }));

      expect((body.error as { message: string }).message).toBe(
        'A record with this resource and action already exists',
      );
    });

    it('maps a missing record to 404', () => {
      const { status, body } = run(prismaError('P2025'));

      expect(status).toBe(HttpStatus.NOT_FOUND);
      expect((body.error as { code: string }).code).toBe('NOT_FOUND');
    });

    it('maps a foreign key violation to 400 rather than 500', () => {
      const { status, body } = run(prismaError('P2003'));

      expect(status).toBe(HttpStatus.BAD_REQUEST);
      expect((body.error as { code: string }).code).toBe('BAD_REQUEST');
    });

    it('maps a required-relation violation to 409', () => {
      const { status, body } = run(prismaError('P2014'));

      expect(status).toBe(HttpStatus.CONFLICT);
      expect((body.error as { code: string }).code).toBe('DEPENDENT_RESOURCES_EXIST');
    });

    it('maps pool exhaustion to 503, which is retryable', () => {
      const { status, body } = run(prismaError('P2024'));

      expect(status).toBe(HttpStatus.SERVICE_UNAVAILABLE);
      expect((body.error as { code: string }).code).toBe('EXTERNAL_SERVICE_ERROR');
    });

    it('maps an unreachable database to 503', () => {
      expect(run(prismaError('P1001')).status).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    });

    it('maps an unknown Prisma code to a generic 500', () => {
      const { status, body } = run(prismaError('P9999'));

      expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect((body.error as { code: string }).code).toBe('INTERNAL_ERROR');
    });
  });

  describe('information disclosure', () => {
    it('never echoes the raw Prisma message, which names tables and columns', () => {
      const serialised = JSON.stringify(run(prismaError('P2002', { target: ['email'] })).body);

      expect(serialised).not.toContain('public');
      expect(serialised).not.toContain('Prisma error');
    });

    it('keeps schema detail out of unmapped errors too', () => {
      // Scoped to `error`: `path` legitimately contains the request URL, which may
      // share a word with a table name.
      const serialised = JSON.stringify(run(prismaError('P9999')).body.error);

      expect(serialised).not.toContain('blogs');
      expect(serialised).not.toContain('P9999');
      expect(serialised).toContain('A database error occurred');
    });
  });

  it('returns the standard error envelope', () => {
    const { body } = run(prismaError('P2025'));

    expect(body).toMatchObject({ success: false, path: '/api/v1/blogs' });
    expect(typeof body.timestamp).toBe('string');
  });
});
