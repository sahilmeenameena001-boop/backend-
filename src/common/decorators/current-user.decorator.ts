import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { type Request } from 'express';

import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

/**
 * Injects the authenticated principal into a handler.
 *
 * Typed as non-optional because the global guard rejects unauthenticated requests
 * before a handler runs. On a `@Public()` route the value would be undefined, so
 * public handlers must use `@OptionalUser()` instead — the throw below makes that
 * mistake loud rather than letting `undefined` propagate into a query.
 */
export const CurrentUser = createParamDecorator(
  (field: keyof AuthenticatedUser | undefined, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const user = request.user;

    if (!user) {
      throw new Error(
        '@CurrentUser() used on a route with no authenticated user. Public routes must ' +
          'use @OptionalUser() instead.',
      );
    }

    return field ? user[field] : user;
  },
);

/** For routes that behave differently when signed in but do not require it. */
export const OptionalUser = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();

  return request.user;
});
