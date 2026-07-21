import 'dotenv/config';

import { randomBytes } from 'node:crypto';

import { hash } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  ALL_PERMISSIONS,
  PERMISSION_DESCRIPTIONS,
  ROLE_DEFINITIONS,
  SystemRoles,
} from '../src/common/constants/permission.constant';
import { ARGON2_OPTIONS } from '../src/common/constants/argon2.constant';
import { PrismaClient } from '../src/infrastructure/prisma/generated/client';

/**
 * Idempotent database seed.
 *
 * Every write is an upsert keyed on a natural unique column, so this can run against a
 * fresh database or an existing one — including in a deployment pipeline on every
 * release — without duplicating rows or clobbering operator changes.
 */

/** Seeds run against the direct connection for the same reason migrations do. */
const connectionString = process.env['DIRECT_URL'] ?? process.env['DATABASE_URL'];

if (!connectionString) {
  throw new Error('Neither DIRECT_URL nor DATABASE_URL is set — cannot seed.');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function seedPermissions(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();

  for (const name of ALL_PERMISSIONS) {
    const [resource, action] = name.split(':');

    if (!resource || !action) {
      throw new Error(`Malformed permission name '${name}' — expected 'resource:action'.`);
    }

    const permission = await prisma.permission.upsert({
      where: { name },
      // Descriptions are code-owned, so re-seeding corrects drift.
      update: { description: PERMISSION_DESCRIPTIONS[name], resource, action },
      create: { name, resource, action, description: PERMISSION_DESCRIPTIONS[name] },
    });

    ids.set(name, permission.id);
  }

  console.info(`  permissions: ${ids.size}`);

  return ids;
}

async function seedRoles(permissionIds: Map<string, string>): Promise<Map<string, string>> {
  const ids = new Map<string, string>();

  for (const [roleName, definition] of Object.entries(ROLE_DEFINITIONS)) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      update: { displayName: definition.displayName, description: definition.description },
      create: {
        name: roleName,
        displayName: definition.displayName,
        description: definition.description,
        isSystem: true,
      },
    });

    ids.set(roleName, role.id);

    const desired = definition.permissions
      .map((permission) => permissionIds.get(permission))
      .filter((id): id is string => id !== undefined);

    // Replace the grant set rather than adding to it: a permission removed from a
    // role in code must actually be revoked in the database, or tightening a role
    // would have no effect on an existing installation.
    await prisma.rolePermission.deleteMany({
      where: { roleId: role.id, permissionId: { notIn: desired } },
    });

    await prisma.rolePermission.createMany({
      data: desired.map((permissionId) => ({ roleId: role.id, permissionId })),
      skipDuplicates: true,
    });

    console.info(`  role ${roleName}: ${desired.length} permissions`);
  }

  return ids;
}

async function seedSuperAdmin(roleIds: Map<string, string>): Promise<void> {
  const email = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@example.com';
  const roleId = roleIds.get(SystemRoles.SUPER_ADMIN);

  if (!roleId) {
    throw new Error('SUPER_ADMIN role was not seeded.');
  }

  const existing = await prisma.user.findUnique({ where: { email } });

  if (existing) {
    // Never rewrite the password of an account that already exists — re-running the
    // seed in production must not reset a live administrator's credentials.
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: existing.id, roleId } },
      update: {},
      create: { userId: existing.id, roleId },
    });

    console.info(`  super admin: ${email} (existing, untouched)`);
    return;
  }

  const configured = process.env['SEED_ADMIN_PASSWORD'];
  // A generated password is printed once and never stored in plaintext. This beats a
  // hardcoded default, which is the single most common way a seeded admin account
  // becomes an open door in production.
  const password = configured ?? randomBytes(18).toString('base64url');

  const user = await prisma.user.create({
    data: {
      email,
      password: await hash(password, ARGON2_OPTIONS),
      firstName: 'Super',
      lastName: 'Admin',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      roles: { create: { roleId } },
    },
  });

  console.info(`  super admin: ${user.email} (created)`);

  if (!configured) {
    console.info('');
    console.info('  ┌──────────────────────────────────────────────────────────────┐');
    console.info('  │ Generated super-admin password — shown once, store it now:    │');
    console.info(`  │ ${password.padEnd(60)} │`);
    console.info('  └──────────────────────────────────────────────────────────────┘');
    console.info('');
  }
}

const DEFAULT_SETTINGS: {
  key: string;
  value: unknown;
  type: 'STRING' | 'NUMBER' | 'BOOLEAN' | 'JSON' | 'URL' | 'EMAIL';
  group: string;
  label: string;
  description: string;
  isPublic: boolean;
}[] = [
  {
    key: 'site.title',
    value: 'My CMS',
    type: 'STRING',
    group: 'general',
    label: 'Site title',
    description: 'Shown in the browser tab and as the default SEO title.',
    isPublic: true,
  },
  {
    key: 'site.description',
    value: 'A publication powered by an enterprise CMS.',
    type: 'STRING',
    group: 'general',
    label: 'Site description',
    description: 'Default meta description for pages without their own.',
    isPublic: true,
  },
  {
    key: 'site.url',
    value: 'http://localhost:3000',
    type: 'URL',
    group: 'general',
    label: 'Public site URL',
    description: 'Base URL used to build canonical links and sitemaps.',
    isPublic: true,
  },
  {
    key: 'blog.postsPerPage',
    value: 12,
    type: 'NUMBER',
    group: 'blog',
    label: 'Posts per page',
    description: 'Default page size for public blog listings.',
    isPublic: true,
  },
  {
    key: 'blog.requireApproval',
    value: true,
    type: 'BOOLEAN',
    group: 'blog',
    label: 'Require approval before publishing',
    description: 'When enabled, authors cannot publish their own posts without review.',
    isPublic: false,
  },
  {
    key: 'blog.autoPublishAiContent',
    value: false,
    type: 'BOOLEAN',
    group: 'integration',
    label: 'Auto-publish AI-generated content',
    description:
      'Off by default. AI output lands as a draft so a malfunctioning workflow cannot ' +
      'publish directly to the live site.',
    isPublic: false,
  },
  {
    key: 'seo.defaultOgImage',
    value: '',
    type: 'URL',
    group: 'seo',
    label: 'Default social share image',
    description: 'Used when a post has no featured image.',
    isPublic: true,
  },
  {
    key: 'mail.fromAddress',
    value: 'no-reply@example.com',
    type: 'EMAIL',
    group: 'mail',
    label: 'Sender address',
    description: 'From address for transactional email.',
    isPublic: false,
  },
];

async function seedSettings(): Promise<void> {
  for (const setting of DEFAULT_SETTINGS) {
    await prisma.settings.upsert({
      where: { key: setting.key },
      // Only metadata is refreshed. `value` is intentionally left alone so that
      // re-seeding never reverts a configuration change made by an operator.
      update: {
        type: setting.type,
        group: setting.group,
        label: setting.label,
        description: setting.description,
        isPublic: setting.isPublic,
      },
      create: { ...setting, value: setting.value as never },
    });
  }

  console.info(`  settings: ${DEFAULT_SETTINGS.length}`);
}

async function main(): Promise<void> {
  console.info('Seeding database...');

  const permissionIds = await seedPermissions();
  const roleIds = await seedRoles(permissionIds);
  await seedSuperAdmin(roleIds);
  await seedSettings();

  console.info('Seed complete.');
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
