import { computeSignature, verifySignature } from './webhook-signature';

const SECRET = 'a-shared-secret-of-at-least-32-characters';
const NOW = 1_800_000_000_000;

function sign(body: string, timestamp = String(Math.floor(NOW / 1000))) {
  return { signature: computeSignature(SECRET, timestamp, body), timestamp };
}

describe('computeSignature', () => {
  it('is deterministic', () => {
    expect(computeSignature(SECRET, '123', 'body')).toBe(computeSignature(SECRET, '123', 'body'));
  });

  it('changes with the body', () => {
    expect(computeSignature(SECRET, '123', 'a')).not.toBe(computeSignature(SECRET, '123', 'b'));
  });

  it('changes with the timestamp, which is what defeats replay', () => {
    expect(computeSignature(SECRET, '123', 'x')).not.toBe(computeSignature(SECRET, '124', 'x'));
  });

  it('changes with the secret', () => {
    expect(computeSignature(SECRET, '123', 'x')).not.toBe(
      computeSignature('a-different-secret-of-at-least-32-chars', '123', 'x'),
    );
  });
});

describe('verifySignature', () => {
  const body = JSON.stringify({ topic: 'Testing', workflowId: 'wf_1' });

  it('accepts a correctly signed request', () => {
    const { signature, timestamp } = sign(body);

    expect(
      verifySignature({
        secret: SECRET,
        signature,
        timestamp,
        body,
        toleranceSeconds: 300,
        now: NOW,
      }),
    ).toEqual({ valid: true });
  });

  describe('rejects', () => {
    it('a missing signature', () => {
      expect(
        verifySignature({
          secret: SECRET,
          signature: undefined,
          timestamp: '123',
          body,
          toleranceSeconds: 300,
          now: NOW,
        }).reason,
      ).toBe('missing');
    });

    it('a missing timestamp', () => {
      const { signature } = sign(body);

      expect(
        verifySignature({
          secret: SECRET,
          signature,
          timestamp: undefined,
          body,
          toleranceSeconds: 300,
          now: NOW,
        }).reason,
      ).toBe('missing');
    });

    it('a non-numeric timestamp', () => {
      const { signature } = sign(body);

      expect(
        verifySignature({
          secret: SECRET,
          signature,
          timestamp: 'not-a-number',
          body,
          toleranceSeconds: 300,
          now: NOW,
        }).reason,
      ).toBe('malformed');
    });

    it('a tampered body', () => {
      const { signature, timestamp } = sign(body);

      expect(
        verifySignature({
          secret: SECRET,
          signature,
          timestamp,
          body: JSON.stringify({ topic: 'Something else' }),
          toleranceSeconds: 300,
          now: NOW,
        }).reason,
      ).toBe('mismatch');
    });

    it('a signature made with the wrong secret', () => {
      const timestamp = String(Math.floor(NOW / 1000));
      const signature = computeSignature(
        'wrong-secret-of-at-least-32-characters!',
        timestamp,
        body,
      );

      expect(
        verifySignature({
          secret: SECRET,
          signature,
          timestamp,
          body,
          toleranceSeconds: 300,
          now: NOW,
        }).reason,
      ).toBe('mismatch');
    });

    it('a replayed request from outside the tolerance window', () => {
      // Captured ten minutes ago and resent — valid HMAC, but stale.
      const timestamp = String(Math.floor(NOW / 1000) - 600);
      const signature = computeSignature(SECRET, timestamp, body);

      expect(
        verifySignature({
          secret: SECRET,
          signature,
          timestamp,
          body,
          toleranceSeconds: 300,
          now: NOW,
        }).reason,
      ).toBe('stale');
    });

    it('a timestamp too far in the future', () => {
      const timestamp = String(Math.floor(NOW / 1000) + 600);
      const signature = computeSignature(SECRET, timestamp, body);

      expect(
        verifySignature({
          secret: SECRET,
          signature,
          timestamp,
          body,
          toleranceSeconds: 300,
          now: NOW,
        }).reason,
      ).toBe('stale');
    });

    it('a signature of the wrong length without throwing', () => {
      // timingSafeEqual throws on unequal lengths; the guard must catch that first.
      expect(() =>
        verifySignature({
          secret: SECRET,
          signature: 'abcd',
          timestamp: String(Math.floor(NOW / 1000)),
          body,
          toleranceSeconds: 300,
          now: NOW,
        }),
      ).not.toThrow();
    });

    it('a non-hex signature without throwing', () => {
      expect(() =>
        verifySignature({
          secret: SECRET,
          signature: 'zzzz-not-hex-at-all',
          timestamp: String(Math.floor(NOW / 1000)),
          body,
          toleranceSeconds: 300,
          now: NOW,
        }),
      ).not.toThrow();
    });
  });

  it('accepts a request at the edge of the window', () => {
    const timestamp = String(Math.floor(NOW / 1000) - 299);
    const signature = computeSignature(SECRET, timestamp, body);

    expect(
      verifySignature({
        secret: SECRET,
        signature,
        timestamp,
        body,
        toleranceSeconds: 300,
        now: NOW,
      }).valid,
    ).toBe(true);
  });
});
