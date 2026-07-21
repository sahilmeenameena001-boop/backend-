import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '@common/constants/permission.constant';
import {
  ApiFailureResponse,
  ApiPaginatedResponse,
  ApiStandardResponse,
} from '@common/decorators/api-standard-responses.decorator';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { RequirePermissions } from '@common/decorators/permissions.decorator';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

import {
  AssignRolesDto,
  CreateUserDto,
  ListUsersQueryDto,
  UpdateProfileDto,
  UpdateUserDto,
  UserIdParamDto,
  UserResponse,
} from './dto/user.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth('access-token')
@Controller({ path: 'users', version: '1' })
export class UsersController {
  constructor(private readonly users: UsersService) {}

  // Declared before `:id`, or Express would match "me" as a user id and the UUID pipe
  // would reject it.
  @Get('me')
  @ApiOperation({ summary: 'Own profile' })
  @ApiStandardResponse(UserResponse)
  findMe(@CurrentUser() user: AuthenticatedUser): Promise<UserResponse> {
    return this.users.findById(user.id);
  }

  @Patch('me')
  @ApiOperation({
    summary: 'Update own profile',
    description: 'Cannot change status or roles — those require administrative permissions.',
  })
  @ApiStandardResponse(UserResponse)
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<UserResponse> {
    return this.users.updateProfile(user.id, dto);
  }

  @Get()
  @RequirePermissions(Permissions.USER_READ)
  @ApiOperation({ summary: 'List users', description: 'Paginated, searchable and filterable.' })
  @ApiPaginatedResponse(UserResponse)
  list(@Query() query: ListUsersQueryDto): Promise<Paginated<UserResponse>> {
    return this.users.list(query);
  }

  @Get(':id')
  @RequirePermissions(Permissions.USER_READ)
  @ApiOperation({ summary: 'Get a user' })
  @ApiStandardResponse(UserResponse)
  @ApiFailureResponse(404, 'NOT_FOUND', 'No such user')
  findOne(@Param() params: UserIdParamDto): Promise<UserResponse> {
    return this.users.findById(params.id);
  }

  @Post()
  @RequirePermissions(Permissions.USER_CREATE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a user',
    description:
      'Returns a generated temporary password once, in the response. It is never ' +
      'retrievable again and the user should change it on first sign-in.',
  })
  @ApiStandardResponse(UserResponse)
  @ApiFailureResponse(409, 'RESOURCE_ALREADY_EXISTS', 'The email is already registered')
  create(
    @Body() dto: CreateUserDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<UserResponse & { tempPassword: string }> {
    return this.users.create(dto, actor.id);
  }

  @Patch(':id')
  @RequirePermissions(Permissions.USER_UPDATE)
  @ApiOperation({
    summary: 'Update a user',
    description: 'Deactivating an account immediately ends all of its sessions.',
  })
  @ApiStandardResponse(UserResponse)
  update(
    @Param() params: UserIdParamDto,
    @Body() dto: UpdateUserDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<UserResponse> {
    return this.users.update(params.id, dto, actor.id);
  }

  @Patch(':id/roles')
  @RequirePermissions(Permissions.USER_ASSIGN_ROLE)
  @ApiOperation({
    summary: 'Replace a user’s roles',
    description:
      'Replaces the full set, so omitting a role revokes it. All of the user’s sessions ' +
      'are ended so the change takes effect at once. The last super administrator ' +
      'cannot be demoted.',
  })
  @ApiStandardResponse(UserResponse)
  @ApiFailureResponse(422, 'UNPROCESSABLE_ENTITY', 'Would leave no super administrator')
  assignRoles(
    @Param() params: UserIdParamDto,
    @Body() dto: AssignRolesDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<UserResponse> {
    return this.users.assignRoles(params.id, dto, actor.id);
  }

  @Delete(':id')
  @RequirePermissions(Permissions.USER_DELETE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Soft-delete a user',
    description: 'Recoverable via restore. You cannot delete your own account.',
  })
  @ApiFailureResponse(422, 'UNPROCESSABLE_ENTITY', 'Self-deletion, or the last super administrator')
  remove(@Param() params: UserIdParamDto, @CurrentUser() actor: AuthenticatedUser): Promise<void> {
    return this.users.remove(params.id, actor.id);
  }

  @Post(':id/restore')
  @RequirePermissions(Permissions.USER_RESTORE)
  @ApiOperation({ summary: 'Restore a soft-deleted user' })
  @ApiStandardResponse(UserResponse)
  restore(
    @Param() params: UserIdParamDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<UserResponse> {
    return this.users.restore(params.id, actor.id);
  }
}
