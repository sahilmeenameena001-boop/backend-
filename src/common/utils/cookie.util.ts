import { type Request } from 'express';

/**
 * Reads a cookie without trusting Express's loose typing.
 *
 * `request.cookies` is populated by middleware and typed as `any`, so reading it
 * directly launders attacker-controlled input into a typed variable with no check.
 * Narrowing in one place keeps that from being repeated at every call site.
 */
export function readCookie(request: Request, name: string): string | undefined {
  const cookies: unknown = (request as Request & { cookies?: unknown }).cookies;

  if (typeof cookies !== 'object' || cookies === null) {
    return undefined;
  }

  const value: unknown = (cookies as Record<string, unknown>)[name];

  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
