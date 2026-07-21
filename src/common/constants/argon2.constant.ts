import { Algorithm } from '@node-rs/argon2';

/**
 * Password hashing parameters, shared by the seed script and the auth service so the
 * two can never drift into producing incompatible hashes.
 *
 * Argon2id is used in preference to bcrypt: it is memory-hard, so an attacker with
 * GPUs or ASICs gains far less advantage per pound spent than against bcrypt, which is
 * only CPU-hard. The parameters below follow the OWASP Password Storage Cheat Sheet
 * recommendation of 19 MiB memory, 2 iterations and 1 degree of parallelism, which
 * costs roughly 50 ms per hash on typical server hardware — slow enough to make
 * offline cracking expensive, fast enough not to become a login bottleneck.
 */
export const ARGON2_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;
