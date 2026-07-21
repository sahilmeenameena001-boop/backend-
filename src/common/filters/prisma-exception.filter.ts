import { type ArgumentsHost, Catch, type ExceptionFilter, HttpStatus } from '@nestjs/common';
import { type Request, type Response } from 'express';

import { ErrorCode, type ErrorCodeValue } from '../constants/error-code.constant';
import { RequestContextStore } from '../context/request-context';
import { type ApiErrorDetail, type ApiErrorResponse } from '../interfaces/api-response.interface';

/**
 * Structural match on Prisma's known-request-error shape.
 *
 * Deliberately not `instanceof PrismaClientKnownRequestError`: the generated client
 * lives outside `@prisma/client`, and an `instanceof` check against the wrong copy of
 * the class silently fails, sending every database error to the client as a 500.
 */
interface PrismaKnownError {
  code: string;
  meta?: Record<string, unknown>;
  message: string;
}

function isPrismaKnownError(error: unknown): error is PrismaKnownError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    // Prisma error codes are P followed by four digits; anything else (ECONNREFUSED,
    // an application error carrying a `code`) belongs to the catch-all filter.
    /^P\d{4}$/.test(error.code) &&
    'message' in error
  );
}

interface Mapped {
  status: HttpStatus;
  code: ErrorCodeValue;
  message: string;
  details?: ApiErrorDetail[];
}

/** Prisma reports the offending columns in `meta.target`. */
function targetFields(meta: Record<string, unknown> | undefined): string[] {
  const target = meta?.target;

  if (Array.isArray(target)) {
    return target.filter((field): field is string => typeof field === 'string');
  }

  return typeof target === 'string' ? [target] : [];
}

/**
 * Translates database errors into the standard API error contract.
 *
 * Two reasons this exists rather than letting errors reach the catch-all filter:
 *
 *   * **Correctness of status.** A unique-constraint violation is a 409 the client can
 *     act on, not a 500. Without this mapping, "email already registered" is
 *     indistinguishable from a genuine outage.
 *   * **Disclosure.** Prisma messages embed table names, column names and sometimes
 *     parameter values. Those belong in the log, never in a response body.
 */
@Catch()
export class PrismaExceptionFilter implements ExceptionFilter {
  constructor(private readonly delegate: ExceptionFilter) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (!isPrismaKnownError(exception)) {
      // Not ours — hand back to the application-wide filter.
      this.delegate.catch(exception, host);
      return;
    }

    const mapped = this.map(exception);
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();

    const body: ApiErrorResponse = {
      success: false,
      error: {
        code: mapped.code,
        message: mapped.message,
        ...(mapped.details?.length ? { details: mapped.details } : {}),
      },
      timestamp: new Date().toISOString(),
      path: request.originalUrl,
      requestId: RequestContextStore.getRequestId(),
    };

    http.getResponse<Response>().status(mapped.status).json(body);
  }

  private map(error: PrismaKnownError): Mapped {
    switch (error.code) {
      // Unique constraint violation.
      case 'P2002': {
        const fields = targetFields(error.meta);

        return {
          status: HttpStatus.CONFLICT,
          code: ErrorCode.RESOURCE_EXISTS,
          message: fields.length
            ? `A record with this ${fields.join(' and ')} already exists`
            : 'A record with these values already exists',
          details: fields.map((field) => ({ field, message: 'must be unique' })),
        };
      }

      // Foreign key constraint violation — the referenced row does not exist.
      case 'P2003':
        return {
          status: HttpStatus.BAD_REQUEST,
          code: ErrorCode.BAD_REQUEST,
          message: 'A referenced record does not exist',
        };

      // Change blocked by a required relation (our onDelete: Restrict relations).
      case 'P2014':
        return {
          status: HttpStatus.CONFLICT,
          code: ErrorCode.DEPENDENCY_EXISTS,
          message: 'This record is still referenced by other records and cannot be removed',
        };

      // Operation targeted a row that does not exist.
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          code: ErrorCode.NOT_FOUND,
          message: 'The requested record was not found',
        };

      // Value too long for the column.
      case 'P2000':
        return {
          status: HttpStatus.BAD_REQUEST,
          code: ErrorCode.VALIDATION_ERROR,
          message: 'A submitted value is too long for its field',
          details: targetFields(error.meta).map((field) => ({ field, message: 'value too long' })),
        };

      // Null constraint violation.
      case 'P2011':
        return {
          status: HttpStatus.BAD_REQUEST,
          code: ErrorCode.VALIDATION_ERROR,
          message: 'A required field was missing',
          details: targetFields(error.meta).map((field) => ({ field, message: 'is required' })),
        };

      // Timed out fetching a connection from the pool.
      case 'P2024':
        return {
          status: HttpStatus.SERVICE_UNAVAILABLE,
          code: ErrorCode.EXTERNAL_SERVICE_ERROR,
          message: 'The database is busy, please retry shortly',
        };

      // Cannot reach the database.
      case 'P1001':
      case 'P1002':
        return {
          status: HttpStatus.SERVICE_UNAVAILABLE,
          code: ErrorCode.EXTERNAL_SERVICE_ERROR,
          message: 'The database is temporarily unavailable',
        };

      default:
        // Unmapped Prisma codes are genuine bugs. The specific code is logged by the
        // catch-all filter; the client is told nothing about our schema.
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: ErrorCode.INTERNAL_ERROR,
          message: 'A database error occurred',
        };
    }
  }
}
