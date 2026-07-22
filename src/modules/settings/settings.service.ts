import { HttpStatus, Injectable } from '@nestjs/common';

import { ErrorCode } from '@common/constants/error-code.constant';
import { AppException, ResourceNotFoundException } from '@common/exceptions/app.exception';
import { CacheKeys, CacheService } from '@infrastructure/cache/cache.service';
import { SettingType } from '@infrastructure/prisma/generated/client';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

import { type SettingResponse, type UpdateSettingsDto } from './dto/setting.dto';

type SettingRecord = {
  id: string;
  key: string;
  value: unknown;
  type: SettingType;
  group: string;
  label: string;
  description: string | null;
  isPublic: boolean;
  updatedAt: Date;
};

/** Settings change rarely and are read on nearly every request, so the TTL is generous. */
const CACHE_TTL_SECONDS = 600;

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async findAll(): Promise<SettingResponse[]> {
    return this.cache.wrap(CacheKeys.settingsAll(), CACHE_TTL_SECONDS, async () => {
      const settings = await this.prisma.settings.findMany({
        orderBy: [{ group: 'asc' }, { key: 'asc' }],
      });

      return settings.map((setting) => this.toResponse(setting));
    });
  }

  /**
   * Settings the public website may read.
   *
   * Filtered in the query rather than after loading everything: a bug in a later
   * `.filter()` would leak SMTP credentials to an unauthenticated endpoint, and the
   * database is the safer place to enforce it.
   */
  async findPublic(): Promise<Record<string, unknown>> {
    return this.cache.wrap(CacheKeys.settingsPublic(), CACHE_TTL_SECONDS, async () => {
      const settings = await this.prisma.settings.findMany({
        where: { isPublic: true },
        select: { key: true, value: true },
      });

      return Object.fromEntries(settings.map((setting) => [setting.key, setting.value]));
    });
  }

  async findByGroup(group: string): Promise<SettingResponse[]> {
    const settings = await this.prisma.settings.findMany({
      where: { group },
      orderBy: { key: 'asc' },
    });

    return settings.map((setting) => this.toResponse(setting));
  }

  /** Typed read for internal callers. Falls back when the key is absent. */
  async get<T>(key: string, fallback: T): Promise<T> {
    const cached = await this.cache.get<T>(`${CacheKeys.settings()}${key}`);

    if (cached !== undefined) {
      return cached;
    }

    const setting = await this.prisma.settings.findUnique({ where: { key } });

    if (!setting) {
      return fallback;
    }

    await this.cache.set(`${CacheKeys.settings()}${key}`, setting.value, CACHE_TTL_SECONDS);

    return setting.value as T;
  }

  /**
   * Updates settings in bulk.
   *
   * Only keys that already exist may be written: settings are seeded from code, and
   * accepting arbitrary keys would turn this into an untyped key-value store that
   * nothing validates.
   */
  async update(dto: UpdateSettingsDto, actorId: string): Promise<SettingResponse[]> {
    const keys = Object.keys(dto.settings);

    if (keys.length === 0) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'No settings were supplied',
        HttpStatus.BAD_REQUEST,
      );
    }

    const existing = await this.prisma.settings.findMany({ where: { key: { in: keys } } });
    const known = new Map(existing.map((setting) => [setting.key, setting]));
    const unknown = keys.filter((key) => !known.has(key));

    if (unknown.length > 0) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Unknown setting(s): ${unknown.join(', ')}`,
        HttpStatus.BAD_REQUEST,
        unknown.map((key) => ({ field: key, message: 'is not a known setting' })),
      );
    }

    for (const [key, value] of Object.entries(dto.settings)) {
      const setting = known.get(key);

      if (setting) {
        this.assertTypeMatches(key, setting.type, value);
      }
    }

    await this.prisma.$transaction(
      Object.entries(dto.settings).map(([key, value]) =>
        this.prisma.settings.update({
          where: { key },
          data: { value: value as never, updatedById: actorId },
        }),
      ),
    );

    // Invalidate the whole namespace rather than individual keys: the aggregate
    // entries (`all`, `public`) would otherwise serve stale values.
    await this.cache.delByPrefix(CacheKeys.settings());

    return this.findByGroup(known.get(keys[0] ?? '')?.group ?? 'general');
  }

  async findByKey(key: string): Promise<SettingResponse> {
    const setting = await this.prisma.settings.findUnique({ where: { key } });

    if (!setting) {
      throw new ResourceNotFoundException('Setting', key);
    }

    return this.toResponse(setting);
  }

  /**
   * Rejects a value whose shape does not match the setting's declared type.
   *
   * Without this a number setting can be written as a string, and the consumer that
   * does arithmetic on it fails somewhere far from the change that caused it.
   */
  private assertTypeMatches(key: string, type: SettingType, value: unknown): void {
    const fail = (expected: string): never => {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Setting '${key}' expects ${expected}`,
        HttpStatus.BAD_REQUEST,
        [{ field: key, message: `must be ${expected}` }],
      );
    };

    switch (type) {
      case SettingType.NUMBER:
        if (typeof value !== 'number' || Number.isNaN(value)) {
          fail('a number');
        }
        break;

      case SettingType.BOOLEAN:
        if (typeof value !== 'boolean') {
          fail('true or false');
        }
        break;

      case SettingType.STRING:
        if (typeof value !== 'string') {
          fail('a string');
        }
        break;

      case SettingType.URL:
        if (typeof value !== 'string' || (value !== '' && !/^https?:\/\/.+/.test(value))) {
          fail('an http or https URL');
        }
        break;

      case SettingType.EMAIL:
        if (typeof value !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
          fail('an email address');
        }
        break;

      case SettingType.JSON:
        if (typeof value !== 'object' || value === null) {
          fail('a JSON object');
        }
        break;

      default:
        break;
    }
  }

  private toResponse(setting: SettingRecord): SettingResponse {
    return {
      key: setting.key,
      value: setting.value,
      type: setting.type,
      group: setting.group,
      label: setting.label,
      description: setting.description,
      isPublic: setting.isPublic,
      updatedAt: setting.updatedAt,
    };
  }
}
