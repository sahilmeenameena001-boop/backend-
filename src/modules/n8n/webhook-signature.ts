import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-cms-signature';
export const TIMESTAMP_HEADER = 'x-cms-timestamp';

/**
 * Computes the signature for a payload.
 *
 * The timestamp is part of the signed material, not merely sent alongside it. Signing
 * the body alone would let an attacker replay a captured request forever with a fresh
 * timestamp; binding the two means a replay fails verification once the timestamp
 * falls outside the tolerance window.
 */
export function computeSignature(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

export interface VerificationResult {
  valid: boolean;
  reason?: 'missing' | 'malformed' | 'stale' | 'mismatch';
}

/**
 * Verifies an inbound signature.
 *
 * Comparison is constant-time. A plain `===` on an HMAC leaks, through response
 * timing, how many leading bytes matched, which is enough to forge a signature byte by
 * byte over enough requests.
 */
export function verifySignature(params: {
  secret: string;
  signature: string | undefined;
  timestamp: string | undefined;
  body: string;
  toleranceSeconds: number;
  now?: number;
}): VerificationResult {
  const { secret, signature, timestamp, body, toleranceSeconds } = params;

  if (!signature || !timestamp) {
    return { valid: false, reason: 'missing' };
  }

  const sent = Number(timestamp);

  if (!Number.isFinite(sent)) {
    return { valid: false, reason: 'malformed' };
  }

  const now = params.now ?? Date.now();
  const ageSeconds = Math.abs(now / 1000 - sent);

  // Bounds replay. The window is symmetric so a caller whose clock runs slightly fast
  // is not rejected outright.
  if (ageSeconds > toleranceSeconds) {
    return { valid: false, reason: 'stale' };
  }

  const expected = computeSignature(secret, timestamp, body);
  const expectedBuffer = Buffer.from(expected, 'hex');
  const receivedBuffer = Buffer.from(signature, 'hex');

  // `timingSafeEqual` throws on a length mismatch, so the lengths are compared first —
  // the length of an HMAC is not secret.
  if (expectedBuffer.length !== receivedBuffer.length) {
    return { valid: false, reason: 'mismatch' };
  }

  return timingSafeEqual(expectedBuffer, receivedBuffer)
    ? { valid: true }
    : { valid: false, reason: 'mismatch' };
}
