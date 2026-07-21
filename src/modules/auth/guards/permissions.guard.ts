import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Request } from 'express';

import { ErrorCode } from '@common/constants/error-code.constant';
import { type PermissionValue } from '@common/constants/permission.constant';
import {
  REQUIRED_PERMISSIONS_KEY,
  REQUIRED_ROLES_KEY,
} from '@common/decorators/permissions.decorator';
import { AppException } from '@common/exceptions/app.exception';
import { InsufficientPermissionsException } from '@common/exceptions/app.exception';

import { type AuthenticatedUser } from '../interfaces/jwt-payload.interface';

/**
 * Enforces `@RequirePermissions` and `@RequireRoles`.
 *
 * Runs after `JwtAuthGuard`, so a principal is present whenever a requirement is
 * declared. Permissions come from the access token, which means authorisation costs no
 * database round trip; the trade-off is that a revoked permission remains effective
 * until the token expires, which is why access tokens are short-lived and why
 * password changes invalidate them outright.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }

    const required = this.reflector.getAllAndOverride<PermissionValue[] | undefined>(
      REQUIRED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    const requiredRoles = this.reflector.getAllAndOverride<string[] | undefined>(
      REQUIRED_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required?.length && !requiredRoles?.length) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const user = request.user;

    if (!user) {
      // Reachable only if a route declares a requirement and is also marked @Public,
      // which is a contradiction worth failing loudly rather than letting through.
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Authentication is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (requiredRoles?.length) {
      const hasRole = requiredRoles.some((role) => user.roles.includes(role));

      if (!hasRole) {
        throw new InsufficientPermissionsException(requiredRoles);
      }
    }

    if (required?.length) {
      // Every listed permission is required, not any — an endpoint that both reads and
      // publishes should demand both capabilities.
      const missing = required.filter((permission) => !user.permissions.includes(permission));

      if (missing.length > 0) {
        throw new InsufficientPermissionsException(missing);
      }
    }

    return true;
  }
}
