import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

import { ARGON2_OPTIONS } from '@common/constants/argon2.constant';

/**
 * Password hashing and verification.
 *
 * Isolated behind a service so the algorithm and its parameters can be changed in one
 * place, and so `AuthService` never touches a raw digest.
 */
@Injectable()
export class PasswordService {
  /**
   * A digest of a throwaway value, used to spend the same CPU time when no user
   * exists as when one does. Computed once at construction rather than per request.
   */
  private readonly decoyHash: Promise<string>;

  constructor() {
    this.decoyHash = hash('not-a-real-password', ARGON2_OPTIONS);
  }

  hash(plaintext: string): Promise<string> {
    return hash(plaintext, ARGON2_OPTIONS);
  }

  /**
   * Verifies a password against a stored digest.
   *
   * Returns false rather than throwing on a malformed digest: a corrupted row should
   * fail that one login, not surface a 500 that tells an attacker the account exists.
   */
  async verify(digest: string, plaintext: string): Promise<boolean> {
    try {
      return await verify(digest, plaintext, ARGON2_OPTIONS);
    } catch {
      return false;
    }
  }

  /**
   * Burns the same time a real verification would, for the "user not found" path.
   *
   * Without this, an unknown email returns in ~1 ms while a known email takes ~50 ms
   * to hash — a timing gap large enough to enumerate valid accounts over the network,
   * which is exactly what the generic "invalid credentials" message exists to prevent.
   */
  async burnTime(): Promise<void> {
    await this.verify(await this.decoyHash, 'not-a-real-password');
  }
}
