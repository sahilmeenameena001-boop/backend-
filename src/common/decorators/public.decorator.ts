import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Exempts a route from the globally registered authentication guard.
 *
 * The guard is applied globally and opted out of here, rather than applied per
 * controller: a developer who forgets a decorator ends up with an endpoint that is
 * protected, not one that is silently open to the internet. Every use of this
 * decorator is a deliberate, reviewable decision visible in the diff.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
