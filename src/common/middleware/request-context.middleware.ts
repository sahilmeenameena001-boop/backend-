import { randomUUID } from 'node:crypto';

import { Injectable, type NestMiddleware } from '@nestjs/common';
import { type NextFunction, type Request, type Response } from 'express';

import { REQUEST_ID_HEADER } from '../constants/headers.constant';
import { RequestContextStore } from '../context/request-context';

/**
 * Opens the async context for the lifetime of a request.
 *
 * Registered first in the middleware chain so that every later middleware, guard,
 * interceptor, service and filter can read the same correlation ID.
 */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const requestId = this.resolveRequestId(req);

    // Echoed back so clients (and the dashboard's error reporter) can quote the ID
    // when reporting a problem, making a single request traceable end to end.
    res.setHeader(REQUEST_ID_HEADER, requestId);

    RequestContextStore.run(
      {
        requestId,
        method: req.method,
        url: req.originalUrl,
        ip: req.ip,
        userAgent: req.get('user-agent'),
      },
      () => next(),
    );
  }

  /**
   * An upstream proxy or the calling service may already have started a trace.
   * Reusing its ID keeps logs correlated across service boundaries, but the value is
   * validated first — it is attacker-controlled input that ends up in log output.
   */
  private resolveRequestId(req: Request): string {
    const incoming = req.get(REQUEST_ID_HEADER);

    if (incoming && /^[A-Za-z0-9._-]{1,128}$/.test(incoming)) {
      return incoming;
    }

    return randomUUID();
  }
}
