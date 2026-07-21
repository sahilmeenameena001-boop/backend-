import { randomBytes } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { ErrorCode } from '@common/constants/error-code.constant';
import { SystemRoles } from '@common/constants/permission.constant';
import { type Paginated } from '@common/interfaces/api-response.interface';
import {
  AppException,
  ResourceAlreadyExistsException,
  ResourceNotFoundException,
} from '@common/exceptions/app.exception';
import { paginate } from '@common/utils/pagination.util';
import { UserStatus } from '@infrastructure/prisma/generated/client';
import { PrismaService } from '@infrastructure/prisma/prisma.service';
import { PasswordService } from '@modules/auth/services/password.service';
import { TokenService } from '@modules/auth/services/token.service';

import {
  type AssignRolesDto,
  type CreateUserDto,
  type ListUsersQueryDto,
  type UpdateProfileDto,
  type UpdateUserDto,
  type UserResponse,
  UserStatusDto,
} from './dto/user.dto';

const WITH_ROLES = { roles: { include: { role: true } } } as const;

type UserRecord = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  bio: string | null;
  status: string;
  emailVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  deletedAt: Date | null;
  roles: { role: { name: string } }[];
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  async list(query: ListUsersQueryDto): Promise<Paginated<UserResponse>> {
    const where = this.buildFilter(query);

    // Count and page are issued together: two sequential round trips to a pooled
    // remote database is a measurable cost on a list endpoint this heavily used.
    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        include: WITH_ROLES,
        orderBy: { [query.sortBy]: query.sortOrder },
        skip: query.skip,
        take: query.limit,
      }),
    ]);

    return paginate(
      users.map((user) => this.toResponse(user)),
      total,
      query.page,
      query.limit,
    );
  }

  /**
   * Builds the filter.
   *
   * Uses the raw client rather than `prisma.db`, because listing deleted users is a
   * supported admin feature; the `deletedAt` predicate is therefore set explicitly on
   * every branch rather than left to the soft-delete extension.
   */
  private buildFilter(query: ListUsersQueryDto): Record<string, unknown> {
    const where: Record<string, unknown> = {
      deletedAt: query.includeDeleted ? undefined : null,
    };

    if (query.status) {
      where.status = query.status;
    }

    if (query.role) {
      where.roles = { some: { role: { name: query.role } } };
    }

    if (query.search) {
      // `mode: 'insensitive'` maps to ILIKE. Prisma parameterises the value, so the
      // search term cannot inject SQL.
      const term = query.search;

      where.OR = [
        { email: { contains: term, mode: 'insensitive' } },
        { firstName: { contains: term, mode: 'insensitive' } },
        { lastName: { contains: term, mode: 'insensitive' } },
      ];
    }

    return where;
  }

  async findById(id: string): Promise<UserResponse> {
    const user = await this.prisma.db.user.findUnique({ where: { id }, include: WITH_ROLES });

    if (!user) {
      throw new ResourceNotFoundException('User', id);
    }

    return this.toResponse(user);
  }

  async create(
    dto: CreateUserDto,
    actorId: string,
  ): Promise<UserResponse & { tempPassword: string }> {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });

    if (existing) {
      throw new ResourceAlreadyExistsException('user', 'email', dto.email);
    }

    const roleNames = dto.roles?.length ? dto.roles : [SystemRoles.VIEWER];
    const roles = await this.resolveRoles(roleNames);

    // An admin-created account gets a generated password rather than one chosen by the
    // admin: it is returned once, and the admin never knows a password the user keeps.
    const tempPassword = randomBytes(15).toString('base64url');

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        password: await this.passwords.hash(tempPassword),
        firstName: dto.firstName,
        lastName: dto.lastName,
        status: dto.status ?? UserStatusDto.ACTIVE,
        roles: {
          create: roles.map((role) => ({ roleId: role.id, assignedById: actorId })),
        },
      },
      include: WITH_ROLES,
    });

    this.logger.info('User created by administrator', {
      context: 'UsersService',
      userId: user.id,
      actorId,
    });

    return { ...this.toResponse(user), tempPassword };
  }

  async update(id: string, dto: UpdateUserDto, actorId: string): Promise<UserResponse> {
    const existing = await this.prisma.db.user.findUnique({ where: { id } });

    if (!existing) {
      throw new ResourceNotFoundException('User', id);
    }

    const user = await this.prisma.db.user.update({
      where: { id },
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        avatarUrl: dto.avatarUrl,
        bio: dto.bio,
        status: dto.status as UserStatus | undefined,
      },
      include: WITH_ROLES,
    });

    // Deactivating an account must end its sessions immediately; otherwise the user
    // keeps working until their refresh token expires, up to a week later.
    if (
      dto.status &&
      dto.status !== UserStatusDto.ACTIVE &&
      existing.status === UserStatus.ACTIVE
    ) {
      await this.tokens.revokeAllForUser(id, `status changed to ${dto.status}`);
    }

    this.logger.info('User updated', { context: 'UsersService', userId: id, actorId });

    return this.toResponse(user);
  }

  async updateProfile(id: string, dto: UpdateProfileDto): Promise<UserResponse> {
    const user = await this.prisma.db.user.update({
      where: { id },
      data: dto,
      include: WITH_ROLES,
    });

    return this.toResponse(user);
  }

  async assignRoles(id: string, dto: AssignRolesDto, actorId: string): Promise<UserResponse> {
    const target = await this.prisma.db.user.findUnique({ where: { id }, include: WITH_ROLES });

    if (!target) {
      throw new ResourceNotFoundException('User', id);
    }

    const roles = await this.resolveRoles(dto.roles);

    await this.guardLastSuperAdmin(id, target, dto.roles);

    // Replace rather than merge, so revoking a role is expressible.
    await this.prisma.$transaction([
      this.prisma.userRole.deleteMany({ where: { userId: id } }),
      this.prisma.userRole.createMany({
        data: roles.map((role) => ({ userId: id, roleId: role.id, assignedById: actorId })),
      }),
    ]);

    // Permissions live in the access token, so a revoked role would otherwise stay
    // effective until it expired. Ending the sessions makes the change immediate.
    await this.tokens.revokeAllForUser(id, 'roles changed');

    this.logger.info('Roles reassigned', {
      context: 'UsersService',
      userId: id,
      actorId,
      roles: dto.roles,
    });

    return this.findById(id);
  }

  async remove(id: string, actorId: string): Promise<void> {
    const user = await this.prisma.db.user.findUnique({ where: { id }, include: WITH_ROLES });

    if (!user) {
      throw new ResourceNotFoundException('User', id);
    }

    if (id === actorId) {
      throw new AppException(
        ErrorCode.UNPROCESSABLE,
        'You cannot delete your own account',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    await this.guardLastSuperAdmin(id, user, []);

    await this.prisma.db.user.delete({ where: { id } });
    await this.tokens.revokeAllForUser(id, 'account deleted');

    this.logger.info('User soft-deleted', { context: 'UsersService', userId: id, actorId });
  }

  async restore(id: string, actorId: string): Promise<UserResponse> {
    // Raw client: the extension hides exactly the rows this operates on.
    const user = await this.prisma.user.findFirst({ where: { id, deletedAt: { not: null } } });

    if (!user) {
      throw new ResourceNotFoundException('Deleted user', id);
    }

    const restored = await this.prisma.user.update({
      where: { id },
      data: { deletedAt: null },
      include: WITH_ROLES,
    });

    this.logger.info('User restored', { context: 'UsersService', userId: id, actorId });

    return this.toResponse(restored);
  }

  // =========================================================================
  // Internals
  // =========================================================================

  private async resolveRoles(names: string[]): Promise<{ id: string; name: string }[]> {
    const unique = [...new Set(names)];
    const roles = await this.prisma.db.role.findMany({ where: { name: { in: unique } } });

    if (roles.length !== unique.length) {
      const found = new Set(roles.map((role) => role.name));
      const missing = unique.filter((name) => !found.has(name));

      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Unknown role(s): ${missing.join(', ')}`,
        HttpStatus.BAD_REQUEST,
        missing.map((name) => ({ field: 'roles', message: `'${name}' does not exist` })),
      );
    }

    return roles;
  }

  /**
   * Prevents removing SUPER_ADMIN from the last account that holds it.
   *
   * Without this check, one API call can leave the installation with nobody able to
   * manage roles — unrecoverable through the product, requiring direct database access
   * to fix.
   */
  private async guardLastSuperAdmin(
    userId: string,
    user: UserRecord,
    nextRoles: string[],
  ): Promise<void> {
    const isSuperAdmin = user.roles.some(
      (assignment) => assignment.role.name === SystemRoles.SUPER_ADMIN,
    );

    if (!isSuperAdmin || nextRoles.includes(SystemRoles.SUPER_ADMIN)) {
      return;
    }

    const remaining = await this.prisma.db.user.count({
      where: {
        id: { not: userId },
        status: UserStatus.ACTIVE,
        roles: { some: { role: { name: SystemRoles.SUPER_ADMIN } } },
      },
    });

    if (remaining === 0) {
      throw new AppException(
        ErrorCode.UNPROCESSABLE,
        'This is the only super administrator. Grant the role to another account first.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  private toResponse(user: UserRecord): UserResponse {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      avatarUrl: user.avatarUrl,
      bio: user.bio,
      status: user.status,
      roles: user.roles.map((assignment) => assignment.role.name),
      emailVerifiedAt: user.emailVerifiedAt,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      deletedAt: user.deletedAt,
    };
  }
}
