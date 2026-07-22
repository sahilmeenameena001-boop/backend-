import { BlogStatus } from '@infrastructure/prisma/generated/client';

/**
 * Legal status transitions.
 *
 * An explicit machine rather than free-form status writes. Statuses carry side effects
 * — publishing stamps `publishedAt`, scheduling enqueues a job, archiving removes a
 * post from listings — and letting a PATCH set any value directly means those effects
 * either get skipped or applied in the wrong order. Encoding the graph here makes the
 * illegal moves (an archived post springing back to draft, a published post pretending
 * it was never published) unrepresentable rather than merely discouraged.
 */
const TRANSITIONS: Readonly<Record<BlogStatus, readonly BlogStatus[]>> = {
  [BlogStatus.DRAFT]: [BlogStatus.SCHEDULED, BlogStatus.PUBLISHED, BlogStatus.ARCHIVED],
  // A scheduled post may be pulled back to draft (cancelling the schedule), published
  // immediately, rescheduled, or archived outright.
  [BlogStatus.SCHEDULED]: [
    BlogStatus.DRAFT,
    BlogStatus.PUBLISHED,
    BlogStatus.SCHEDULED,
    BlogStatus.ARCHIVED,
  ],
  // Unpublishing back to DRAFT is permitted — it is the correct response to publishing
  // something wrong. `publishedAt` is deliberately not cleared, so the original
  // publication date survives a republish and public ordering stays stable.
  [BlogStatus.PUBLISHED]: [BlogStatus.DRAFT, BlogStatus.ARCHIVED],
  // Archive is not a dead end: content is often revived. It cannot go straight back to
  // PUBLISHED, though — it returns to DRAFT for review first.
  [BlogStatus.ARCHIVED]: [BlogStatus.DRAFT],
};

export function canTransition(from: BlogStatus, to: BlogStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function allowedTransitions(from: BlogStatus): readonly BlogStatus[] {
  return TRANSITIONS[from];
}

/** Statuses visible to anonymous readers on the public site. */
export function isPubliclyVisible(status: BlogStatus): boolean {
  return status === BlogStatus.PUBLISHED;
}

/**
 * Field changes implied by a transition.
 *
 * Returned as data rather than applied inline so the service performs exactly one
 * write, and so the effects of a transition are testable without a database.
 */
export function transitionEffects(
  from: BlogStatus,
  to: BlogStatus,
  options: { scheduledFor?: Date; now?: Date } = {},
): { publishedAt?: Date; scheduledFor?: Date | null; archivedAt?: Date | null } {
  const now = options.now ?? new Date();

  switch (to) {
    case BlogStatus.PUBLISHED:
      return {
        // Stamped only on first publication. A republished post keeps its original
        // date, so it does not jump to the top of the feed months later.
        ...(from === BlogStatus.PUBLISHED ? {} : { publishedAt: now }),
        scheduledFor: null,
        archivedAt: null,
      };

    case BlogStatus.SCHEDULED:
      return { scheduledFor: options.scheduledFor, archivedAt: null };

    case BlogStatus.ARCHIVED:
      return { archivedAt: now, scheduledFor: null };

    case BlogStatus.DRAFT:
      return { scheduledFor: null, archivedAt: null };

    default:
      return {};
  }
}
