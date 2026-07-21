import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';
import { type Request } from 'express';

import { RAW_RESPONSE_KEY } from '../decorators/raw-response.decorator';
import { RequestContextStore } from '../context/request-context';
import { type ApiSuccessResponse, type PaginationMeta } from '../interfaces/api-response.interface';

/** A paginated service result, recognised so `meta` is hoisted out of `data`. */
function isPaginated(value: unknown): value is { items: unknown[]; meta: PaginationMeta } {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as { items?: unknown }).items) &&
    typeof (value as { meta?: unknown }).meta === 'object' &&
    (value as { meta: unknown }).meta !== null
  );
}

/**
 * Wraps every successful handler result in the standard envelope.
 *
 * Doing this centrally means controllers return plain domain objects and cannot
 * drift into hand-rolled response shapes. Paginated results are unwrapped so
 * `meta` sits beside `data` rather than nested inside it, which keeps the envelope
 * uniform whether or not a list is paginated.
 */
@Injectable()
export class ResponseInterceptor<T> implements NestInterceptor<T, unknown> {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler<T>): Observable<unknown> {
    const isRaw = this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isRaw || context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<Request>();

    return next.handle().pipe(
      map((payload): ApiSuccessResponse<unknown> => {
        const base = {
          success: true as const,
          timestamp: new Date().toISOString(),
          path: request.originalUrl,
          requestId: RequestContextStore.getRequestId(),
        };

        if (isPaginated(payload)) {
          return { ...base, data: payload.items, meta: payload.meta };
        }

        // `undefined` from a void handler (a 204, say) serialises to `null` rather
        // than dropping the key, so the envelope shape stays constant.
        return { ...base, data: payload ?? null };
      }),
    );
  }
}
