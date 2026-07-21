import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  RequestTimeoutException,
} from '@nestjs/common';
import { catchError, type Observable, throwError, TimeoutError, timeout } from 'rxjs';

/**
 * Bounds how long any single request may occupy a worker.
 *
 * Without this, one stuck upstream call (n8n, SMTP, object storage) can pin
 * connections until the whole pool is exhausted and healthy traffic starts failing.
 * Failing the slow request fast keeps the blast radius to that request.
 */
@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  constructor(private readonly timeoutMs: number) {}

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      timeout(this.timeoutMs),
      catchError((error: unknown) =>
        throwError(() =>
          error instanceof TimeoutError
            ? new RequestTimeoutException('The request took too long to complete')
            : error,
        ),
      ),
    );
  }
}
