import { BlogStatus } from '@infrastructure/prisma/generated/client';

import {
  allowedTransitions,
  canTransition,
  isPubliclyVisible,
  transitionEffects,
} from './blog-status.machine';

describe('canTransition', () => {
  describe('from DRAFT', () => {
    it.each([BlogStatus.SCHEDULED, BlogStatus.PUBLISHED, BlogStatus.ARCHIVED])(
      'allows %s',
      (to) => {
        expect(canTransition(BlogStatus.DRAFT, to)).toBe(true);
      },
    );

    it('rejects staying in DRAFT as a transition', () => {
      expect(canTransition(BlogStatus.DRAFT, BlogStatus.DRAFT)).toBe(false);
    });
  });

  describe('from SCHEDULED', () => {
    it('allows cancelling back to draft', () => {
      expect(canTransition(BlogStatus.SCHEDULED, BlogStatus.DRAFT)).toBe(true);
    });

    it('allows publishing immediately', () => {
      expect(canTransition(BlogStatus.SCHEDULED, BlogStatus.PUBLISHED)).toBe(true);
    });

    it('allows rescheduling', () => {
      expect(canTransition(BlogStatus.SCHEDULED, BlogStatus.SCHEDULED)).toBe(true);
    });
  });

  describe('from PUBLISHED', () => {
    it('allows unpublishing to draft, the fix for publishing something wrong', () => {
      expect(canTransition(BlogStatus.PUBLISHED, BlogStatus.DRAFT)).toBe(true);
    });

    it('allows archiving', () => {
      expect(canTransition(BlogStatus.PUBLISHED, BlogStatus.ARCHIVED)).toBe(true);
    });

    it('rejects scheduling something already published', () => {
      // Scheduling a live post is meaningless and would hide it until the date.
      expect(canTransition(BlogStatus.PUBLISHED, BlogStatus.SCHEDULED)).toBe(false);
    });
  });

  describe('from ARCHIVED', () => {
    it('allows returning to draft for review', () => {
      expect(canTransition(BlogStatus.ARCHIVED, BlogStatus.DRAFT)).toBe(true);
    });

    it('rejects going straight back to published', () => {
      // Archived content returns through review, not directly to the live site.
      expect(canTransition(BlogStatus.ARCHIVED, BlogStatus.PUBLISHED)).toBe(false);
    });

    it('rejects scheduling from archived', () => {
      expect(canTransition(BlogStatus.ARCHIVED, BlogStatus.SCHEDULED)).toBe(false);
    });
  });

  it('every status has at least one way out, so nothing is a dead end', () => {
    for (const status of Object.values(BlogStatus)) {
      expect(allowedTransitions(status).length).toBeGreaterThan(0);
    }
  });
});

describe('transitionEffects', () => {
  const now = new Date('2026-03-01T12:00:00Z');

  describe('publishing', () => {
    it('stamps publishedAt on first publication', () => {
      const effects = transitionEffects(BlogStatus.DRAFT, BlogStatus.PUBLISHED, { now });

      expect(effects.publishedAt).toEqual(now);
    });

    it('clears any pending schedule', () => {
      const effects = transitionEffects(BlogStatus.SCHEDULED, BlogStatus.PUBLISHED, { now });

      expect(effects.scheduledFor).toBeNull();
    });

    it('clears the archive stamp', () => {
      expect(
        transitionEffects(BlogStatus.DRAFT, BlogStatus.PUBLISHED, { now }).archivedAt,
      ).toBeNull();
    });

    it('does not rewrite publishedAt when already published', () => {
      // Otherwise an edit months later would move the post back to the top of the feed.
      const effects = transitionEffects(BlogStatus.PUBLISHED, BlogStatus.PUBLISHED, { now });

      expect(effects.publishedAt).toBeUndefined();
    });
  });

  describe('unpublishing', () => {
    it('leaves publishedAt intact, so a republish keeps its original date', () => {
      const effects = transitionEffects(BlogStatus.PUBLISHED, BlogStatus.DRAFT, { now });

      expect(effects.publishedAt).toBeUndefined();
      expect(effects.scheduledFor).toBeNull();
      expect(effects.archivedAt).toBeNull();
    });
  });

  describe('scheduling', () => {
    it('records the requested date', () => {
      const when = new Date('2026-04-01T09:00:00Z');
      const effects = transitionEffects(BlogStatus.DRAFT, BlogStatus.SCHEDULED, {
        scheduledFor: when,
        now,
      });

      expect(effects.scheduledFor).toEqual(when);
    });

    it('does not stamp publishedAt', () => {
      const effects = transitionEffects(BlogStatus.DRAFT, BlogStatus.SCHEDULED, { now });

      expect(effects.publishedAt).toBeUndefined();
    });
  });

  describe('archiving', () => {
    it('stamps archivedAt and clears any schedule', () => {
      const effects = transitionEffects(BlogStatus.PUBLISHED, BlogStatus.ARCHIVED, { now });

      expect(effects.archivedAt).toEqual(now);
      expect(effects.scheduledFor).toBeNull();
    });
  });
});

describe('isPubliclyVisible', () => {
  it('shows only published posts', () => {
    expect(isPubliclyVisible(BlogStatus.PUBLISHED)).toBe(true);
  });

  it.each([BlogStatus.DRAFT, BlogStatus.SCHEDULED, BlogStatus.ARCHIVED])('hides %s', (status) => {
    expect(isPubliclyVisible(status)).toBe(false);
  });
});
