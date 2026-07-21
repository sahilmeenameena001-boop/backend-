import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Observable, tap } from 'rxjs';
import { type Request, type Response } from 'express';
import { type Logger } from 'winston';

/**
 * One structured access-log line per request, emitted on both success and failure.
 *
 * Level is chosen from the outcome so that log-level filtering in production still
 * surfaces failures: server errors log at `error`, client errors at `warn`, and
 * successful traffic at `http`.
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const startedAt = process.hrtime.bigint();

    const finish = (statusCode: number, error?: unknown): void => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;

      const meta = {
        context: 'HTTP',
        method: request.method,
        path: request.originalUrl,
        statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        ip: request.ip,
        userAgent: request.get('user-agent'),
      };

      const summary = `${request.method} ${request.originalUrl} ${statusCode} ${meta.durationMs}ms`;

      if (statusCode >= 500) {
        this.logger.error(summary, { ...meta, error: this.describe(error) });
      } else if (statusCode >= 400) {
        this.logger.warn(summary, meta);
      } else {
        this.logger.log('http', summary, meta);
      }
    };

    return next.handle().pipe(
      tap({
        next: () => finish(http.getResponse<Response>().statusCode),
        error: (error: unknown) => finish(this.statusOf(error), error),
      }),
    );
  }

  private statusOf(error: unknown): number {
    if (typeof error === 'object' && error !== null && 'status' in error) {
      const { status } = error;

      if (typeof status === 'number') {
        return status;
      }
    }

    return 500;
  }

  private describe(error: unknown): string | undefined {
    if (error instanceof Error) {
      return error.stack ?? error.message;
    }

    if (error === undefined) {
      return undefined;
    }

    if (typeof error === 'string') {
      return error;
    }

    // A thrown non-Error is serialised rather than coerced: `String({})` yields
    // "[object Object]", which tells us nothing when diagnosing a 500.
    try {
      return JSON.stringify(error) ?? Object.prototype.toString.call(error);
    } catch {
      // Cyclic references and BigInt both make JSON.stringify throw.
      return Object.prototype.toString.call(error);
    }
  }
}
