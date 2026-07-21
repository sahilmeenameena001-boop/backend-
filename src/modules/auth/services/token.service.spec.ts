import { createHash } from 'node:crypto';

import { JwtService } from '@nestjs/jwt';

import { AppException } from '@common/exceptions/app.exception';

import { TokenService } from './token.service';

interface StoredToken {
  id: string;
  userId: string;
  tokenHash: string;
  family: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedByTokenId: string | null;
}

/**
 * In-memory stand-in for the `refresh_tokens` table.
 *
 * Rotation and reuse detection are the security core of the session model, and their
 * correctness is a property of the sequence of database writes — not of any single
 * call. A fake table lets the whole sequence be asserted without a live database.
 */
class FakeTokenTable {
  rows: StoredToken[] = [];

  create({ data }: { data: Omit<StoredToken, 'revokedAt' | 'replacedByTokenId'> }) {
    const row: StoredToken = { ...data, revokedAt: null, replacedByTokenId: null };
    this.rows.push(row);

    return Promise.resolve(row);
  }

  findUnique({ where }: { where: { tokenHash: string } }) {
    return Promise.resolve(this.rows.find((row) => row.tokenHash === where.tokenHash) ?? null);
  }

  update({ where, data }: { where: { id: string }; data: Partial<StoredToken> }) {
    const row = this.rows.find((candidate) => candidate.id === where.id);

    if (row) {
      Object.assign(row, data);
    }

    return Promise.resolve(row);
  }

  updateMany({
    where,
    data,
  }: {
    where: { family?: string; userId?: string; tokenHash?: string; revokedAt?: null };
    data: Partial<StoredToken>;
  }) {
    const matches = this.rows.filter(
      (row) =>
        (where.family === undefined || row.family === where.family) &&
        (where.userId === undefined || row.userId === where.userId) &&
        (where.tokenHash === undefined || row.tokenHash === where.tokenHash) &&
        (where.revokedAt === undefined || row.revokedAt === null),
    );

    for (const row of matches) {
      Object.assign(row, data);
    }

    return Promise.resolve({ count: matches.length });
  }

  deleteMany() {
    return Promise.resolve({ count: 0 });
  }
}

const ACCESS_SECRET = 'access-secret-value-of-at-least-32-characters';
const REFRESH_SECRET = 'refresh-secret-value-of-at-least-32-chars';

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

describe('TokenService', () => {
  let table: FakeTokenTable;
  let service: TokenService;
  let logger: { warn: jest.Mock; info: jest.Mock; error: jest.Mock };

  const payload = {
    sub: 'user-1',
    email: 'ada@example.com',
    roles: ['EDITOR'],
    permissions: ['blog:read'],
  };

  const buildPayload = jest.fn().mockResolvedValue(payload);

  beforeEach(() => {
    table = new FakeTokenTable();
    logger = { warn: jest.fn(), info: jest.fn(), error: jest.fn() };
    buildPayload.mockClear();

    const config = {
      jwtAccess: { secret: ACCESS_SECRET, expiresIn: 900 },
      jwtRefresh: { secret: REFRESH_SECRET, expiresIn: 604_800 },
    };

    service = new TokenService(
      new JwtService({}),
      config as never,
      { refreshToken: table } as never,
      logger as never,
    );
  });

  describe('issue', () => {
    it('returns a usable pair and stores the refresh token', async () => {
      const pair = await service.issue(payload);

      expect(pair.accessToken).toEqual(expect.any(String));
      expect(pair.refreshToken).toEqual(expect.any(String));
      expect(pair.expiresIn).toBeGreaterThan(0);
      expect(table.rows).toHaveLength(1);
    });

    it('stores only a hash, never the token itself', async () => {
      const pair = await service.issue(payload);

      // A database leak must not yield working tokens.
      expect(table.rows[0]?.tokenHash).not.toBe(pair.refreshToken);
      expect(table.rows[0]?.tokenHash).toBe(digest(pair.refreshToken));
    });

    it('opens a distinct family per sign-in, so one device’s logout does not affect another', async () => {
      const first = await service.issue(payload);
      const second = await service.issue(payload);

      expect(first.refreshToken).not.toBe(second.refreshToken);
      expect(table.rows[0]?.family).not.toBe(table.rows[1]?.family);
    });

    it('keeps roles and permissions out of the refresh token', async () => {
      const pair = await service.issue(payload);
      const decoded = new JwtService({}).decode<Record<string, unknown>>(pair.refreshToken);

      expect(decoded.permissions).toBeUndefined();
      expect(decoded.roles).toBeUndefined();
      expect(decoded.sub).toBe('user-1');
    });
  });

  describe('rotate', () => {
    it('issues a new pair and consumes the old token', async () => {
      const original = await service.issue(payload);

      const rotated = await service.rotate(original.refreshToken, buildPayload);

      expect(rotated.refreshToken).not.toBe(original.refreshToken);
      expect(table.rows[0]?.revokedAt).toBeInstanceOf(Date);
      expect(table.rows[1]?.revokedAt).toBeNull();
    });

    it('keeps the rotated token in the same family', async () => {
      const original = await service.issue(payload);

      await service.rotate(original.refreshToken, buildPayload);

      expect(table.rows[1]?.family).toBe(table.rows[0]?.family);
    });

    it('links the consumed token to its replacement for forensics', async () => {
      const original = await service.issue(payload);

      await service.rotate(original.refreshToken, buildPayload);

      expect(table.rows[0]?.replacedByTokenId).toBe(table.rows[1]?.id);
    });

    it('rebuilds claims from the database rather than copying the old token', async () => {
      const original = await service.issue(payload);

      await service.rotate(original.refreshToken, buildPayload);

      // This is what makes a revoked role take effect within one access-token lifetime.
      expect(buildPayload).toHaveBeenCalledWith('user-1');
    });

    it('rejects a token with an invalid signature', async () => {
      const forged = await new JwtService({}).signAsync(
        { sub: 'user-1', family: 'f', jti: 'j' },
        { secret: 'a-completely-different-secret-value-32ch' },
      );

      await expect(service.rotate(forged, buildPayload)).rejects.toBeInstanceOf(AppException);
    });

    it('rejects an expired refresh token', async () => {
      const original = await service.issue(payload);
      const row = table.rows[0];

      if (row) {
        row.expiresAt = new Date(Date.now() - 1000);
      }

      await expect(service.rotate(original.refreshToken, buildPayload)).rejects.toMatchObject({
        code: 'TOKEN_EXPIRED',
      });
    });
  });

  describe('reuse detection', () => {
    it('revokes the whole family when a consumed token is replayed', async () => {
      const first = await service.issue(payload);
      const second = await service.rotate(first.refreshToken, buildPayload);
      const third = await service.rotate(second.refreshToken, buildPayload);

      // An attacker replays the token they stole earlier in the chain.
      await expect(service.rotate(first.refreshToken, buildPayload)).rejects.toMatchObject({
        code: 'TOKEN_REUSE_DETECTED',
      });

      // Every token in the family dies, including the one the legitimate user holds.
      expect(table.rows.every((row) => row.revokedAt !== null)).toBe(true);

      await expect(service.rotate(third.refreshToken, buildPayload)).rejects.toBeInstanceOf(
        AppException,
      );
    });

    it('logs the reuse so it can be alerted on', async () => {
      const first = await service.issue(payload);
      await service.rotate(first.refreshToken, buildPayload);

      await expect(service.rotate(first.refreshToken, buildPayload)).rejects.toBeDefined();

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('reuse detected'),
        expect.objectContaining({ userId: 'user-1' }),
      );
    });

    it('does not touch other families when one is compromised', async () => {
      const deviceA = await service.issue(payload);
      const deviceB = await service.issue(payload);

      await service.rotate(deviceA.refreshToken, buildPayload);
      await expect(service.rotate(deviceA.refreshToken, buildPayload)).rejects.toBeDefined();

      const deviceBRow = table.rows.find((row) => row.tokenHash === digest(deviceB.refreshToken));

      expect(deviceBRow?.revokedAt).toBeNull();
    });

    it('treats a validly signed token with no stored row as replay', async () => {
      const orphan = await new JwtService({}).signAsync(
        { sub: 'user-1', family: 'ghost-family', jti: 'ghost' },
        { secret: REFRESH_SECRET },
      );

      await expect(service.rotate(orphan, buildPayload)).rejects.toMatchObject({
        code: 'TOKEN_INVALID',
      });
    });
  });

  describe('revocation', () => {
    it('revokes a single session on logout', async () => {
      const a = await service.issue(payload);
      await service.issue(payload);

      await service.revoke(a.refreshToken);

      expect(table.rows[0]?.revokedAt).toBeInstanceOf(Date);
      expect(table.rows[1]?.revokedAt).toBeNull();
    });

    it('revokes every session for a user', async () => {
      await service.issue(payload);
      await service.issue(payload);

      const count = await service.revokeAllForUser('user-1', 'test');

      expect(count).toBe(2);
      expect(table.rows.every((row) => row.revokedAt !== null)).toBe(true);
    });

    it('a revoked token cannot be rotated', async () => {
      const pair = await service.issue(payload);
      await service.revokeAllForUser('user-1', 'test');

      await expect(service.rotate(pair.refreshToken, buildPayload)).rejects.toBeDefined();
    });
  });
});
