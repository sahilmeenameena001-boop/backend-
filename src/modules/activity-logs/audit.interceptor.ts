import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Request } from 'express';
import { tap, type Observable } from 'rxjs';

import { RequestContextStore } from '@common/context/request-context';
import { type ActivityAction } from '@infrastructure/prisma/generated/client';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

import { ActivityLogService } from './activity-log.service';

export const AUDIT_KEY = 'audit';

export interface AuditMetadata {
  action: ActivityAction;
  resource: string;
  description?: string;
}

/**
 * Marks a handler for the audit trail.
 *
 * Declarative rather than a call inside each service method: the alternative is a
 * `record()` line in every mutating method, which is exactly the kind of thing that
 * gets omitted from the one method somebody adds in a hurry.
 */
export const Audit = (action: ActivityAction, resource: string, description?: string) =>
  SetMetadata(AUDIT_KEY, { action, resource, description } satisfies AuditMetadata);

/**
 * Writes an audit entry after a successfully completed request.
 *
 * Only on success: a rejected request changed nothing, and recording attempts here
 * would bury real changes in noise. Failed *authentication* is audited separately, in
 * the auth service, because that is a security signal rather than a data change.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly activity: ActivityLogService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const metadata = this.reflector.getAllAndOverride<AuditMetadata | undefined>(AUDIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!metadata || context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();

    return next.handle().pipe(
      tap((result: unknown) => {
        // Fire and forget: the audit write must not delay the response, and
        // `record` swallows its own failures.
        void this.activity.record({
          userId: request.user?.id ?? null,
          action: metadata.action,
          resource: metadata.resource,
          resourceId: this.resourceIdOf(request, result),
          description: metadata.description,
          metadata: this.summarise(request),
          ipAddress: request.ip,
          userAgent: request.get('user-agent'),
          requestId: RequestContextStore.getRequestId(),
        });
      }),
    );
  }

  /** Prefers the id of the affected record; falls back to the path parameter. */
  private resourceIdOf(request: Request, result: unknown): string | undefined {
    if (typeof result === 'object' && result !== null && 'id' in result) {
      const { id } = result;

      if (typeof id === 'string') {
        return id;
      }
    }

    const params = request.params as Record<string, string> | undefined;

    return params?.id;
  }

  /**
   * Captures the request body for the diff.
   *
   * Sensitive keys are dropped before storage: the audit table is long-lived and
   * widely readable by administrators, so a password in a body here would outlive
   * every other copy of it.
   */
  private summarise(request: Request): Record<string, unknown> | undefined {
    const body: unknown = request.body;

    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return undefined;
    }

    const redacted = new Set([
      'password',
      'currentpassword',
      'newpassword',
      'token',
      'refreshtoken',
      'secret',
    ]);

    const entries = Object.entries(body as Record<string, unknown>)
      .filter(([key]) => !redacted.has(key.toLowerCase()))
      // Bound the stored payload; a full blog body would bloat every audit row.
      .map(([key, value]) => [key, this.truncate(value)] as const);

    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }

  private truncate(value: unknown): unknown {
    if (typeof value === 'string' && value.length > 200) {
      return `${value.slice(0, 200)}…`;
    }

    return value;
  }
}
