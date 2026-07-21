/**
 * The authoritative permission catalog.
 *
 * Guards reference these constants rather than string literals, so a typo in a
 * `@RequirePermissions()` decorator is a compile error rather than a permission that
 * silently never matches — which would fail open for a check nobody notices is dead.
 *
 * The seed script derives the `permissions` table from this file, making the code the
 * source of truth and the database a projection of it.
 */

export const RESOURCES = {
  USER: 'user',
  ROLE: 'role',
  PERMISSION: 'permission',
  BLOG: 'blog',
  CATEGORY: 'category',
  TAG: 'tag',
  MEDIA: 'media',
  SETTINGS: 'settings',
  NOTIFICATION: 'notification',
  ACTIVITY_LOG: 'activity_log',
  DASHBOARD: 'dashboard',
  INTEGRATION: 'integration',
} as const;

export const Permissions = {
  // Users
  USER_READ: 'user:read',
  USER_CREATE: 'user:create',
  USER_UPDATE: 'user:update',
  USER_DELETE: 'user:delete',
  USER_RESTORE: 'user:restore',
  USER_ASSIGN_ROLE: 'user:assign_role',

  // Roles and permissions
  ROLE_READ: 'role:read',
  ROLE_CREATE: 'role:create',
  ROLE_UPDATE: 'role:update',
  ROLE_DELETE: 'role:delete',
  PERMISSION_READ: 'permission:read',

  // Blogs
  BLOG_READ: 'blog:read',
  /// Reading drafts and other authors' unpublished work.
  BLOG_READ_ALL: 'blog:read_all',
  BLOG_CREATE: 'blog:create',
  BLOG_UPDATE: 'blog:update',
  /// Editing posts authored by somebody else.
  BLOG_UPDATE_ANY: 'blog:update_any',
  BLOG_DELETE: 'blog:delete',
  BLOG_DELETE_ANY: 'blog:delete_any',
  BLOG_PUBLISH: 'blog:publish',
  BLOG_SCHEDULE: 'blog:schedule',
  BLOG_ARCHIVE: 'blog:archive',
  BLOG_RESTORE: 'blog:restore',
  /// Irreversible removal, distinct from soft delete.
  BLOG_PURGE: 'blog:purge',

  // Taxonomy
  CATEGORY_READ: 'category:read',
  CATEGORY_CREATE: 'category:create',
  CATEGORY_UPDATE: 'category:update',
  CATEGORY_DELETE: 'category:delete',
  TAG_READ: 'tag:read',
  TAG_CREATE: 'tag:create',
  TAG_UPDATE: 'tag:update',
  TAG_DELETE: 'tag:delete',

  // Media
  MEDIA_READ: 'media:read',
  MEDIA_UPLOAD: 'media:upload',
  MEDIA_UPDATE: 'media:update',
  MEDIA_DELETE: 'media:delete',
  MEDIA_DELETE_ANY: 'media:delete_any',

  // Platform
  SETTINGS_READ: 'settings:read',
  SETTINGS_UPDATE: 'settings:update',
  NOTIFICATION_READ: 'notification:read',
  NOTIFICATION_MANAGE: 'notification:manage',
  ACTIVITY_LOG_READ: 'activity_log:read',
  DASHBOARD_READ: 'dashboard:read',

  // n8n integration
  INTEGRATION_READ: 'integration:read',
  INTEGRATION_TRIGGER: 'integration:trigger',
  INTEGRATION_MANAGE: 'integration:manage',
} as const;

export type PermissionValue = (typeof Permissions)[keyof typeof Permissions];

export const ALL_PERMISSIONS = Object.values(Permissions);

/** Human-readable descriptions, surfaced in the role-management UI. */
export const PERMISSION_DESCRIPTIONS: Record<PermissionValue, string> = {
  'user:read': 'View users',
  'user:create': 'Create users',
  'user:update': 'Edit users',
  'user:delete': 'Deactivate and soft-delete users',
  'user:restore': 'Restore deleted users',
  'user:assign_role': 'Grant and revoke roles',
  'role:read': 'View roles',
  'role:create': 'Create roles',
  'role:update': 'Edit roles and their permissions',
  'role:delete': 'Delete non-system roles',
  'permission:read': 'View the permission catalog',
  'blog:read': 'View published blogs',
  'blog:read_all': 'View drafts and unpublished blogs by any author',
  'blog:create': 'Create blogs',
  'blog:update': 'Edit own blogs',
  'blog:update_any': 'Edit blogs authored by anyone',
  'blog:delete': 'Delete own blogs',
  'blog:delete_any': 'Delete blogs authored by anyone',
  'blog:publish': 'Publish and unpublish blogs',
  'blog:schedule': 'Schedule blogs for future publication',
  'blog:archive': 'Archive blogs',
  'blog:restore': 'Restore deleted blogs',
  'blog:purge': 'Permanently delete blogs, bypassing the trash',
  'category:read': 'View categories',
  'category:create': 'Create categories',
  'category:update': 'Edit categories',
  'category:delete': 'Delete categories',
  'tag:read': 'View tags',
  'tag:create': 'Create tags',
  'tag:update': 'Edit tags',
  'tag:delete': 'Delete tags',
  'media:read': 'View the media library',
  'media:upload': 'Upload media',
  'media:update': 'Edit media metadata',
  'media:delete': 'Delete own media',
  'media:delete_any': 'Delete media uploaded by anyone',
  'settings:read': 'View website settings',
  'settings:update': 'Change website settings',
  'notification:read': 'View own notifications',
  'notification:manage': 'Send and manage notifications for other users',
  'activity_log:read': 'View the audit trail',
  'dashboard:read': 'View dashboard analytics',
  'integration:read': 'View n8n generation logs',
  'integration:trigger': 'Trigger n8n blog generation',
  'integration:manage': 'Configure n8n webhooks and secrets',
};

export const SystemRoles = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  EDITOR: 'EDITOR',
  AUTHOR: 'AUTHOR',
  VIEWER: 'VIEWER',
} as const;

export type SystemRoleValue = (typeof SystemRoles)[keyof typeof SystemRoles];

const EDITOR_PERMISSIONS: PermissionValue[] = [
  Permissions.BLOG_READ,
  Permissions.BLOG_READ_ALL,
  Permissions.BLOG_CREATE,
  Permissions.BLOG_UPDATE,
  Permissions.BLOG_UPDATE_ANY,
  Permissions.BLOG_DELETE,
  Permissions.BLOG_DELETE_ANY,
  Permissions.BLOG_PUBLISH,
  Permissions.BLOG_SCHEDULE,
  Permissions.BLOG_ARCHIVE,
  Permissions.BLOG_RESTORE,
  Permissions.CATEGORY_READ,
  Permissions.CATEGORY_CREATE,
  Permissions.CATEGORY_UPDATE,
  Permissions.CATEGORY_DELETE,
  Permissions.TAG_READ,
  Permissions.TAG_CREATE,
  Permissions.TAG_UPDATE,
  Permissions.TAG_DELETE,
  Permissions.MEDIA_READ,
  Permissions.MEDIA_UPLOAD,
  Permissions.MEDIA_UPDATE,
  Permissions.MEDIA_DELETE,
  Permissions.MEDIA_DELETE_ANY,
  Permissions.NOTIFICATION_READ,
  Permissions.DASHBOARD_READ,
  Permissions.INTEGRATION_READ,
  Permissions.INTEGRATION_TRIGGER,
];

/** Can write and manage their own work, but cannot publish it — content still gets reviewed. */
const AUTHOR_PERMISSIONS: PermissionValue[] = [
  Permissions.BLOG_READ,
  Permissions.BLOG_CREATE,
  Permissions.BLOG_UPDATE,
  Permissions.BLOG_DELETE,
  Permissions.CATEGORY_READ,
  Permissions.TAG_READ,
  Permissions.TAG_CREATE,
  Permissions.MEDIA_READ,
  Permissions.MEDIA_UPLOAD,
  Permissions.MEDIA_UPDATE,
  Permissions.MEDIA_DELETE,
  Permissions.NOTIFICATION_READ,
  Permissions.DASHBOARD_READ,
];

const VIEWER_PERMISSIONS: PermissionValue[] = [
  Permissions.BLOG_READ,
  Permissions.CATEGORY_READ,
  Permissions.TAG_READ,
  Permissions.MEDIA_READ,
  Permissions.NOTIFICATION_READ,
  Permissions.DASHBOARD_READ,
];

/**
 * Everything except the destructive and installation-level operations. The gap
 * between ADMIN and SUPER_ADMIN is deliberate: purging content and rewriting the role
 * system itself should require the highest role, so a compromised admin account
 * cannot quietly erase the audit trail or escalate itself.
 */
const ADMIN_EXCLUSIONS = new Set<PermissionValue>([
  Permissions.BLOG_PURGE,
  Permissions.ROLE_CREATE,
  Permissions.ROLE_DELETE,
  Permissions.INTEGRATION_MANAGE,
]);

export const ROLE_DEFINITIONS: Record<
  SystemRoleValue,
  { displayName: string; description: string; permissions: PermissionValue[] }
> = {
  SUPER_ADMIN: {
    displayName: 'Super Administrator',
    description: 'Unrestricted access, including irreversible operations.',
    permissions: [...ALL_PERMISSIONS],
  },
  ADMIN: {
    displayName: 'Administrator',
    description: 'Full operational access, excluding destructive and installation-level actions.',
    permissions: ALL_PERMISSIONS.filter((permission) => !ADMIN_EXCLUSIONS.has(permission)),
  },
  EDITOR: {
    displayName: 'Editor',
    description: 'Manages and publishes all content.',
    permissions: EDITOR_PERMISSIONS,
  },
  AUTHOR: {
    displayName: 'Author',
    description: 'Writes and manages their own content, but cannot publish it.',
    permissions: AUTHOR_PERMISSIONS,
  },
  VIEWER: {
    displayName: 'Viewer',
    description: 'Read-only access to the dashboard.',
    permissions: VIEWER_PERMISSIONS,
  },
};
