import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  callerHandlesDeletedAt,
  SOFT_DELETABLE_MODELS,
  SOFT_DELETE_INTERNALS,
  withNotDeleted,
} from './soft-delete.extension';

/**
 * Guards against drift between the schema and the extension's model list.
 *
 * The list has to be a runtime constant, but a model that gains `deletedAt` without
 * being added here would appear to work while silently returning deleted rows from
 * every read — a data-leak bug with no visible symptom. Parsing the schema makes that
 * mismatch a failing test instead.
 */
describe('SOFT_DELETABLE_MODELS', () => {
  const schema = readFileSync(join(__dirname, '../../../prisma/schema.prisma'), 'utf8');

  /** Extracts model names whose body declares a `deletedAt` field. */
  function modelsWithDeletedAt(source: string): Set<string> {
    const found = new Set<string>();
    const modelPattern = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;

    for (const match of source.matchAll(modelPattern)) {
      const [, name, body] = match;

      if (name && body && /^\s*deletedAt\s+DateTime\?/m.test(body)) {
        found.add(name);
      }
    }

    return found;
  }

  it('parses the schema successfully', () => {
    // Sanity check on the regex itself: if the schema format changes and nothing
    // matches, the comparison below would pass vacuously.
    expect(schema).toContain('model Blog {');
    expect(modelsWithDeletedAt(schema).size).toBeGreaterThan(0);
  });

  it('matches every model declaring deletedAt in schema.prisma', () => {
    const fromSchema = [...modelsWithDeletedAt(schema)].sort();
    const fromCode = [...SOFT_DELETABLE_MODELS].sort();

    expect(fromCode).toEqual(fromSchema);
  });

  it('excludes the audit trail, which must not be erasable', () => {
    expect(SOFT_DELETABLE_MODELS.has('ActivityLog')).toBe(false);
    expect(schema).toMatch(/model ActivityLog \{[\s\S]*?^\}/m);
  });

  it('excludes join tables, which are removed with their parents', () => {
    expect(SOFT_DELETABLE_MODELS.has('BlogTag')).toBe(false);
    expect(SOFT_DELETABLE_MODELS.has('UserRole')).toBe(false);
    expect(SOFT_DELETABLE_MODELS.has('RolePermission')).toBe(false);
  });
});

describe('withNotDeleted', () => {
  it('adds the filter when there is no where clause at all', () => {
    expect(withNotDeleted({})).toEqual({ where: { deletedAt: null } });
  });

  it('preserves existing conditions', () => {
    expect(withNotDeleted({ where: { status: 'PUBLISHED' } })).toEqual({
      where: { status: 'PUBLISHED', deletedAt: null },
    });
  });

  it('preserves sibling arguments such as select and orderBy', () => {
    const args = { where: { id: 'x' }, select: { id: true }, orderBy: { createdAt: 'desc' } };

    expect(withNotDeleted(args)).toEqual({
      where: { id: 'x', deletedAt: null },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
    });
  });

  it('does not mutate the caller’s arguments', () => {
    const args = { where: { id: 'x' } };

    withNotDeleted(args);

    expect(args).toEqual({ where: { id: 'x' } });
  });

  describe('explicit opt-out', () => {
    it('leaves an explicit deletedAt filter untouched', () => {
      const args = { where: { deletedAt: { not: null } } };

      expect(withNotDeleted(args)).toEqual(args);
    });

    it('treats deletedAt: undefined as "include everything"', () => {
      // The key is present, so the caller has taken responsibility. Merging
      // `deletedAt: null` here would make the trash view silently return nothing.
      const args = { where: { deletedAt: undefined, status: 'DRAFT' } };

      expect(withNotDeleted(args)).toEqual(args);
    });

    it('does not opt out for an unrelated field', () => {
      expect(withNotDeleted({ where: { archivedAt: null } })).toEqual({
        where: { archivedAt: null, deletedAt: null },
      });
    });
  });
});

describe('callerHandlesDeletedAt', () => {
  it('is false when there is no where clause', () => {
    expect(callerHandlesDeletedAt(undefined)).toBe(false);
  });

  it('is false for an empty where clause', () => {
    expect(callerHandlesDeletedAt({})).toBe(false);
  });

  it('is true whenever the key is present, even if undefined', () => {
    expect(callerHandlesDeletedAt({ deletedAt: undefined })).toBe(true);
    expect(callerHandlesDeletedAt({ deletedAt: null })).toBe(true);
  });
});

describe('operation classification', () => {
  const { FILTERED_READ_OPERATIONS, UNIQUE_TO_FIRST } = SOFT_DELETE_INTERNALS;

  it('filters every read that can return many or aggregate rows', () => {
    for (const operation of ['findFirst', 'findMany', 'count', 'aggregate', 'groupBy']) {
      expect(FILTERED_READ_OPERATIONS.has(operation)).toBe(true);
    }
  });

  it('rewrites unique lookups to their findFirst equivalents', () => {
    // findUnique accepts only unique fields in `where`, so a deletedAt predicate
    // cannot be attached to it directly.
    expect(UNIQUE_TO_FIRST.findUnique).toBe('findFirst');
    expect(UNIQUE_TO_FIRST.findUniqueOrThrow).toBe('findFirstOrThrow');
  });

  it('does not classify writes as filtered reads', () => {
    for (const operation of ['create', 'createMany', 'upsert']) {
      expect(FILTERED_READ_OPERATIONS.has(operation)).toBe(false);
    }
  });
});
