import { PasswordService } from './password.service';

describe('PasswordService', () => {
  const service = new PasswordService();

  it('produces an argon2id digest', async () => {
    const digest = await service.hash('Correct-Horse-9');

    expect(digest.startsWith('$argon2id$')).toBe(true);
  });

  it('never stores the plaintext', async () => {
    const digest = await service.hash('Correct-Horse-9');

    expect(digest).not.toContain('Correct-Horse-9');
  });

  it('salts each hash, so identical passwords differ on disk', async () => {
    const [a, b] = await Promise.all([
      service.hash('same-password'),
      service.hash('same-password'),
    ]);

    // Without a per-hash salt, a leaked table would reveal which accounts share a
    // password and would be vulnerable to precomputed tables.
    expect(a).not.toBe(b);
  });

  it('verifies a correct password', async () => {
    const digest = await service.hash('Correct-Horse-9');

    await expect(service.verify(digest, 'Correct-Horse-9')).resolves.toBe(true);
  });

  it('rejects an incorrect password', async () => {
    const digest = await service.hash('Correct-Horse-9');

    await expect(service.verify(digest, 'Wrong-Horse-9')).resolves.toBe(false);
  });

  it('is case and whitespace sensitive', async () => {
    const digest = await service.hash('Correct-Horse-9');

    await expect(service.verify(digest, 'correct-horse-9')).resolves.toBe(false);
    await expect(service.verify(digest, ' Correct-Horse-9')).resolves.toBe(false);
  });

  it('returns false rather than throwing on a corrupted digest', async () => {
    // A damaged row should fail that one login, not surface a 500 that confirms the
    // account exists.
    await expect(service.verify('not-a-valid-digest', 'anything')).resolves.toBe(false);
    await expect(service.verify('', 'anything')).resolves.toBe(false);
  });

  it('handles unicode and long passwords', async () => {
    const password = '🔐 påsswörd with spaces and 日本語';
    const digest = await service.hash(password);

    await expect(service.verify(digest, password)).resolves.toBe(true);
  });

  it('burnTime resolves without throwing', async () => {
    // Used on the unknown-email path so response latency does not reveal whether an
    // address is registered.
    await expect(service.burnTime()).resolves.toBeUndefined();
  });

  it('burnTime costs time comparable to a real verification', async () => {
    const digest = await service.hash('Correct-Horse-9');

    const realStart = process.hrtime.bigint();
    await service.verify(digest, 'Wrong-Horse-9');
    const realMs = Number(process.hrtime.bigint() - realStart) / 1_000_000;

    const decoyStart = process.hrtime.bigint();
    await service.burnTime();
    const decoyMs = Number(process.hrtime.bigint() - decoyStart) / 1_000_000;

    // Deliberately loose: this asserts the same order of magnitude, not a precise
    // match, so it does not turn into a flaky test on a noisy CI machine.
    expect(decoyMs).toBeGreaterThan(realMs / 10);
    expect(decoyMs).toBeLessThan(realMs * 10 + 50);
  });
});
