import {
  ALL_PERMISSIONS,
  PERMISSION_DESCRIPTIONS,
  Permissions,
  ROLE_DEFINITIONS,
  SystemRoles,
} from './permission.constant';

describe('permission catalog', () => {
  it('uses the resource:action form throughout', () => {
    for (const permission of ALL_PERMISSIONS) {
      expect(permission).toMatch(/^[a-z_]+:[a-z_]+$/);
    }
  });

  it('contains no duplicates', () => {
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });

  it('describes every permission, since the role UI renders these', () => {
    for (const permission of ALL_PERMISSIONS) {
      expect(PERMISSION_DESCRIPTIONS[permission]).toBeTruthy();
    }
  });

  it('has no descriptions for permissions that no longer exist', () => {
    expect(Object.keys(PERMISSION_DESCRIPTIONS).sort()).toEqual([...ALL_PERMISSIONS].sort());
  });
});

describe('role definitions', () => {
  it('defines every system role', () => {
    expect(Object.keys(ROLE_DEFINITIONS).sort()).toEqual(Object.values(SystemRoles).sort());
  });

  it('grants only permissions that exist in the catalog', () => {
    for (const [role, definition] of Object.entries(ROLE_DEFINITIONS)) {
      for (const permission of definition.permissions) {
        expect(ALL_PERMISSIONS).toContain(permission);
      }

      expect(definition.permissions.length).toBeGreaterThan(0);
      expect(definition.displayName).toBeTruthy();
      expect(role).toBeTruthy();
    }
  });

  it('gives SUPER_ADMIN everything', () => {
    expect(ROLE_DEFINITIONS.SUPER_ADMIN.permissions.sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  describe('privilege separation', () => {
    it('withholds destructive and installation-level permissions from ADMIN', () => {
      const admin = ROLE_DEFINITIONS.ADMIN.permissions;

      // A compromised admin account must not be able to erase content permanently
      // or rewrite the role system to escalate itself.
      expect(admin).not.toContain(Permissions.BLOG_PURGE);
      expect(admin).not.toContain(Permissions.ROLE_CREATE);
      expect(admin).not.toContain(Permissions.ROLE_DELETE);
      expect(admin).not.toContain(Permissions.INTEGRATION_MANAGE);
    });

    it('still gives ADMIN day-to-day management rights', () => {
      const admin = ROLE_DEFINITIONS.ADMIN.permissions;

      expect(admin).toContain(Permissions.USER_CREATE);
      expect(admin).toContain(Permissions.USER_ASSIGN_ROLE);
      expect(admin).toContain(Permissions.BLOG_PUBLISH);
      expect(admin).toContain(Permissions.SETTINGS_UPDATE);
    });

    it('does not let AUTHOR publish, so content is reviewed', () => {
      const author = ROLE_DEFINITIONS.AUTHOR.permissions;

      expect(author).toContain(Permissions.BLOG_CREATE);
      expect(author).not.toContain(Permissions.BLOG_PUBLISH);
      expect(author).not.toContain(Permissions.BLOG_SCHEDULE);
    });

    it('does not let AUTHOR touch other people’s work', () => {
      const author = ROLE_DEFINITIONS.AUTHOR.permissions;

      expect(author).not.toContain(Permissions.BLOG_UPDATE_ANY);
      expect(author).not.toContain(Permissions.BLOG_DELETE_ANY);
      expect(author).not.toContain(Permissions.BLOG_READ_ALL);
      expect(author).not.toContain(Permissions.MEDIA_DELETE_ANY);
    });

    it('lets EDITOR publish but not administer users', () => {
      const editor = ROLE_DEFINITIONS.EDITOR.permissions;

      expect(editor).toContain(Permissions.BLOG_PUBLISH);
      expect(editor).toContain(Permissions.BLOG_UPDATE_ANY);
      expect(editor).not.toContain(Permissions.USER_CREATE);
      expect(editor).not.toContain(Permissions.USER_ASSIGN_ROLE);
      expect(editor).not.toContain(Permissions.SETTINGS_UPDATE);
    });

    it('keeps VIEWER read-only', () => {
      for (const permission of ROLE_DEFINITIONS.VIEWER.permissions) {
        expect(permission).toMatch(/:read$/);
      }
    });
  });
});
