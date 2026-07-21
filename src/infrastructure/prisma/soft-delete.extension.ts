import { Prisma } from './generated/client';

/**
 * Models carrying a `deletedAt` column.
 *
 * Hardcoding this list would rot the moment a model gains or loses soft-delete
 * support, so `soft-delete.extension.spec.ts` parses `schema.prisma` and fails if
 * this set and the schema disagree.
 */
export const SOFT_DELETABLE_MODELS = new Set([
  'User',
  'Role',
  'Category',
  'Tag',
  'Blog',
  'Media',
  'Notification',
]);

/** Read operations that must exclude soft-deleted rows by default. */
const FILTERED_READ_OPERATIONS = new Set([
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

/**
 * `findUnique` accepts only unique fields in its `where`, so a `deletedAt` filter
 * cannot be added to it. Rewriting to the `findFirst` equivalent keeps the unique
 * lookup while allowing the extra predicate.
 */
const UNIQUE_TO_FIRST: Record<string, string> = {
  findUnique: 'findFirst',
  findUniqueOrThrow: 'findFirstOrThrow',
};

export interface QueryArgs {
  where?: Record<string, unknown>;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Escape hatch. Passing `{ deletedAt: ... }` explicitly — including
 * `{ deletedAt: { not: null } }` to list the trash, or `{ deletedAt: undefined }` to
 * ignore the filter entirely — suppresses the automatic predicate, so an admin
 * "restore" screen can still reach deleted rows.
 *
 * Exported for testing: this predicate decides whether deleted rows become visible,
 * so it is worth verifying directly rather than only through a live database.
 */
export function callerHandlesDeletedAt(where: Record<string, unknown> | undefined): boolean {
  return where !== undefined && 'deletedAt' in where;
}

export function withNotDeleted(args: QueryArgs): QueryArgs {
  if (callerHandlesDeletedAt(args.where)) {
    return args;
  }

  return { ...args, where: { ...args.where, deletedAt: null } };
}

/** Exported so tests can assert the operation classification without a database. */
export const SOFT_DELETE_INTERNALS = {
  FILTERED_READ_OPERATIONS,
  UNIQUE_TO_FIRST,
} as const;

/**
 * Enforces soft deletes across every model that supports them.
 *
 * This lives in one extension rather than in each repository because the failure mode
 * of the alternative is silent and severe: a single forgotten `where: { deletedAt:
 * null }` leaks deleted records into a public listing, and nothing in the type system
 * or the tests for that endpoint would flag it. Here it cannot be forgotten — a query
 * has to opt out deliberately, which is visible in review.
 *
 * `delete` and `deleteMany` are rewritten to `update`/`updateMany` setting `deletedAt`,
 * so `prisma.blog.delete(...)` is soft by default and hard deletes require the explicit
 * `$hardDelete` helpers on `PrismaService`.
 */
export const softDeleteExtension = Prisma.defineExtension({
  name: 'softDelete',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!SOFT_DELETABLE_MODELS.has(model)) {
          return query(args);
        }

        const typedArgs = (args ?? {}) as QueryArgs;

        if (FILTERED_READ_OPERATIONS.has(operation)) {
          return query(withNotDeleted(typedArgs));
        }

        const asFirst = UNIQUE_TO_FIRST[operation];

        if (asFirst) {
          // `query` is bound to the original operation, so the rewrite has to go back
          // through the model delegate rather than being forwarded.
          const delegate = (this as Record<string, unknown>)[
            model.charAt(0).toLowerCase() + model.slice(1)
          ] as Record<string, (a: unknown) => Promise<unknown>> | undefined;

          if (delegate?.[asFirst]) {
            return delegate[asFirst](withNotDeleted(typedArgs));
          }
        }

        // Updates must not resurrect or modify rows that are already deleted.
        if (operation === 'update' || operation === 'updateMany') {
          return query(withNotDeleted(typedArgs));
        }

        if (operation === 'delete' || operation === 'deleteMany') {
          const delegate = (this as Record<string, unknown>)[
            model.charAt(0).toLowerCase() + model.slice(1)
          ] as Record<string, (a: unknown) => Promise<unknown>> | undefined;

          const target = operation === 'delete' ? 'update' : 'updateMany';

          if (delegate?.[target]) {
            return delegate[target]({
              ...withNotDeleted(typedArgs),
              data: { deletedAt: new Date() },
            });
          }
        }

        return query(args);
      },
    },
  },
});
