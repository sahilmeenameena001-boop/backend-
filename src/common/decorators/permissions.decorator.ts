import { SetMetadata } from '@nestjs/common';

import { type PermissionValue } from '../constants/permission.constant';

export const REQUIRED_PERMISSIONS_KEY = 'requiredPermissions';
export const REQUIRED_ROLES_KEY = 'requiredRoles';

/**
 * Requires every listed permission.
 *
 * Typed against the catalog, so a typo is a compile error rather than a check that
 * silently never matches — which would leave the endpoint unreachable, or worse,
 * appear to pass review as "protected" while guarding nothing meaningful.
 */
export const RequirePermissions = (...permissions: PermissionValue[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);

/**
 * Requires one of the listed roles.
 *
 * Prefer `@RequirePermissions` — roles are a bundling of permissions, and checking the
 * capability directly survives roles being renamed or re-scoped. This exists for the
 * few genuinely role-shaped cases, such as restricting an action to SUPER_ADMIN.
 */
export const RequireRoles = (...roles: string[]) => SetMetadata(REQUIRED_ROLES_KEY, roles);
