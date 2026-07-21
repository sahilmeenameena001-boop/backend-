import { type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import {
  REQUIRED_PERMISSIONS_KEY,
  REQUIRED_ROLES_KEY,
} from '@common/decorators/permissions.decorator';

import { type AuthenticatedUser } from '../interfaces/jwt-payload.interface';
import { PermissionsGuard } from './permissions.guard';

function makeContext(user?: AuthenticatedUser): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => 'handler',
    getClass: () => 'class',
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

const editor: AuthenticatedUser = {
  id: 'u1',
  email: 'e@example.com',
  roles: ['EDITOR'],
  permissions: ['blog:read', 'blog:create', 'blog:publish'],
};

describe('PermissionsGuard', () => {
  let reflector: Reflector;
  let guard: PermissionsGuard;

  /** Mirrors how Nest resolves metadata from handler then class. */
  function requireMetadata(permissions?: string[], roles?: string[]) {
    jest
      .spyOn(reflector, 'getAllAndOverride')
      .mockImplementation((key: unknown) =>
        key === REQUIRED_PERMISSIONS_KEY
          ? permissions
          : key === REQUIRED_ROLES_KEY
            ? roles
            : undefined,
      );
  }

  beforeEach(() => {
    reflector = new Reflector();
    guard = new PermissionsGuard(reflector);
  });

  describe('routes with no requirement', () => {
    it('allows the request through', () => {
      requireMetadata(undefined, undefined);

      expect(guard.canActivate(makeContext(editor))).toBe(true);
    });

    it('allows it even with no user, leaving authentication to the auth guard', () => {
      requireMetadata([], []);

      expect(guard.canActivate(makeContext(undefined))).toBe(true);
    });
  });

  describe('permission checks', () => {
    it('allows a user holding the required permission', () => {
      requireMetadata(['blog:read']);

      expect(guard.canActivate(makeContext(editor))).toBe(true);
    });

    it('rejects a user missing it', () => {
      requireMetadata(['user:delete']);

      expect(() => guard.canActivate(makeContext(editor))).toThrow(/do not have permission/i);
    });

    it('requires every listed permission, not merely one', () => {
      // An endpoint that both reads and deletes must demand both capabilities.
      requireMetadata(['blog:read', 'user:delete']);

      expect(() => guard.canActivate(makeContext(editor))).toThrow();
    });

    it('names the missing permissions in the error, not the ones already held', () => {
      requireMetadata(['blog:read', 'user:delete']);

      try {
        guard.canActivate(makeContext(editor));
        throw new Error('expected the guard to reject');
      } catch (error) {
        expect(JSON.stringify(error)).toContain('user:delete');
        expect(JSON.stringify(error)).not.toContain('blog:read');
      }
    });

    it('rejects a user with no permissions at all', () => {
      requireMetadata(['blog:read']);

      expect(() => guard.canActivate(makeContext({ ...editor, permissions: [] }))).toThrow();
    });
  });

  describe('role checks', () => {
    it('allows a user holding one of the accepted roles', () => {
      requireMetadata(undefined, ['EDITOR', 'ADMIN']);

      expect(guard.canActivate(makeContext(editor))).toBe(true);
    });

    it('rejects a user holding none of them', () => {
      requireMetadata(undefined, ['SUPER_ADMIN']);

      expect(() => guard.canActivate(makeContext(editor))).toThrow();
    });

    it('enforces roles and permissions together', () => {
      requireMetadata(['blog:read'], ['SUPER_ADMIN']);

      expect(() => guard.canActivate(makeContext(editor))).toThrow();
    });
  });

  describe('fail-closed behaviour', () => {
    it('rejects when a requirement is declared but no user is present', () => {
      // Reachable only if a route is both @Public and permission-guarded, which is a
      // contradiction that must not resolve in the caller's favour.
      requireMetadata(['blog:read']);

      expect(() => guard.canActivate(makeContext(undefined))).toThrow(/Authentication is required/);
    });
  });

  it('ignores non-http contexts such as queue workers', () => {
    requireMetadata(['blog:read']);

    const rpcContext = { getType: () => 'rpc' } as unknown as ExecutionContext;

    expect(guard.canActivate(rpcContext)).toBe(true);
  });
});
